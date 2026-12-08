import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  getLeaveCheckers,
  logLeaveAudit,
  notifyCheckerOfApprovedCancellation,
  notifyEmployeeOfCancellation,
} from "@/lib/leaveService";
import { getApprovalAccess } from "@/lib/approvals";
import { CANCELLABLE_STATUSES, canCancelLeave, isPastLeave, leaveToday } from "@/lib/leaveRules";
import { LeaveStatus } from "@/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/leave/[id]/cancel { comment }
 * An approver (the employee's CURRENT supervisor, or any admin) cancels a
 * request whose leave balance is checked (awaiting supervisor approval, or
 * fully approved) when plans change. A reason is required (any
 * length). The record and its audit history are preserved (status -> cancelled),
 * and the employee is emailed. Unlike approve/reject, this is allowed on the
 * approver's own request (cancelling one's own leave is not self-dealing).
 * Approved leave that has already ended (Eastern date) may be cancelled by an
 * admin only, with no time limit. When APPROVED leave is
 * cancelled, the leave balance checkers are also emailed to restore the hours.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { comment } = await req.json();

    const { data: request, error: loadErr } = await supabaseAdmin()
      .from("leave_requests")
      .select("*, time_categories(name), users!user_id(full_name, email)")
      .eq("id", params.id)
      .maybeSingle();
    if (loadErr) throw new Error(loadErr.message);
    if (!request) return jsonError(404, "Leave request not found.");

    const access = await getApprovalAccess(user, request.user_id);
    const isAdmin = user.role === "admin";
    const isApprover = access.isAssignedApprover || isAdmin;
    if (!isApprover) return jsonError(403, "You are not an approver for this request.");

    const fromStatus = request.status as LeaveStatus;
    if (!CANCELLABLE_STATUSES.includes(fromStatus)) {
      return jsonError(409, "Only an approved request, or one awaiting supervisor approval, can be cancelled.");
    }
    const today = leaveToday();
    if (!canCancelLeave({ isAdmin, isAssignedApprover: access.isAssignedApprover }, request, today)) {
      return jsonError(403, "Only an admin can cancel leave that has already ended.");
    }
    if (!comment || !comment.trim()) {
      return jsonError(400, "A cancellation reason is required.");
    }

    const now = new Date().toISOString();
    const { data: updated, error } = await supabaseAdmin()
      .from("leave_requests")
      .update({
        status: "cancelled",
        reviewed_at: now,
        reviewed_by: user.id,
        reviewer_comment: comment.trim(),
      })
      .eq("id", params.id)
      .eq("status", fromStatus)
      .select("id");
    if (error) throw new Error(error.message);
    if (!updated?.length) {
      return jsonError(409, "This request has changed since you loaded it (approved, rejected, cancelled or withdrawn). Refresh to see its current status.");
    }

    await logLeaveAudit(params.id, user.id, "cancelled", fromStatus, "cancelled", comment.trim());

    const employee = request.users as { full_name: string; email: string } | null;
    const details = {
      employeeName: employee?.full_name ?? "An employee",
      category: request.time_categories?.name ?? "Leave",
      startDate: request.start_date,
      endDate: request.end_date,
      businessDays: request.business_days,
      hoursPerDay: Number(request.hours_per_day),
      totalHours: Number(request.total_hours),
      note: request.note,
    };
    if (employee?.email) {
      await notifyEmployeeOfCancellation(employee.email, params.id, details, comment.trim());
    }

    // Approved leave only: the checkers restore the hours in HR's records.
    // Deduped; the canceller and the employee (emailed above) are left out.
    if (fromStatus === "approved") {
      const skip = new Set([user.email?.toLowerCase(), employee?.email?.toLowerCase()]);
      const recipients = new Set<string>();
      for (const checker of await getLeaveCheckers(request.user_id)) {
        const to = checker.email?.toLowerCase();
        if (to && !skip.has(to)) recipients.add(to);
      }
      for (const to of recipients) {
        await notifyCheckerOfApprovedCancellation(to, details, comment.trim(), user.full_name);
      }
    }

    return NextResponse.json({ status: "cancelled", past: isPastLeave(request, today) });
  } catch (err) {
    return handleError(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { logLeaveAudit, notifyEmployeeOfDecision } from "@/lib/leaveService";
import { getApprovalAccess } from "@/lib/approvals";

export const dynamic = "force-dynamic";

/**
 * POST /api/leave/[id]/review { action: "approve"|"reject", comment? }
 * The SUPERVISOR step, the SECOND and final one: only for a request whose leave
 * balance check is confirmed (status pending). Approver = the employee's
 * CURRENT supervisor (as for timesheets), or any admin (backup/override).
 * Approve -> approved, and the employee is emailed (with the checker's leave
 * balance note). Reject requires a comment (any length) and emails the employee.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { action, comment } = await req.json();

    const { data: request, error: loadErr } = await supabaseAdmin()
      .from("leave_requests")
      .select("*, time_categories(name), users!user_id(full_name, email)")
      .eq("id", params.id)
      .maybeSingle();
    if (loadErr) throw new Error(loadErr.message);
    if (!request) return jsonError(404, "Leave request not found.");

    // Segregation of duties: no one may approve/reject their own request, even an
    // admin. The requester's own leave must be reviewed by a different approver.
    const access = await getApprovalAccess(user, request.user_id);
    if (access.isOwner) {
      return jsonError(403, "You cannot review your own leave request — it must be approved by someone else.");
    }
    if (!access.canReview) return jsonError(403, "You are not the approver for this request.");

    if (request.status !== "pending") {
      return jsonError(409, "Only a request awaiting supervisor approval can be reviewed.");
    }
    if (action !== "approve" && action !== "reject") {
      return jsonError(400, "action must be 'approve' or 'reject'.");
    }
    if (action === "reject" && (!comment || !comment.trim())) {
      return jsonError(400, "A rejection comment is required.");
    }

    const newStatus = action === "approve" ? "approved" : "rejected";
    const now = new Date().toISOString();

    const { data: updated, error } = await supabaseAdmin()
      .from("leave_requests")
      .update({
        status: newStatus,
        reviewed_at: now,
        reviewed_by: user.id,
        reviewer_comment: comment?.trim() || null,
      })
      .eq("id", params.id)
      .eq("status", "pending")
      .select("id");
    if (error) throw new Error(error.message);
    // Supervisor and admin backup can both act; only the first decision lands.
    if (!updated?.length) {
      return jsonError(409, "This request has already been reviewed, withdrawn or cancelled. Refresh to see its current status.");
    }

    await logLeaveAudit(
      params.id,
      user.id,
      action === "approve" ? "approved" : "rejected",
      "pending",
      newStatus,
      comment?.trim() || null
    );

    // Best-effort email to the employee with the final outcome. An approval
    // carries the checker's leave balance note; a rejection, the reason.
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
      await notifyEmployeeOfDecision(
        employee.email,
        params.id,
        newStatus,
        details,
        action === "approve" ? request.balance_check_comment : comment?.trim() || null
      );
    }

    return NextResponse.json({ status: newStatus });
  } catch (err) {
    return handleError(err);
  }
}

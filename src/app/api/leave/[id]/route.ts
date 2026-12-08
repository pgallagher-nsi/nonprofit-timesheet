import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  computeLeave,
  getSupervisorId,
  hasOverlap,
  getLeaveCheckers,
  logLeaveAudit,
  notifyCheckersOfRequest,
  notifyOfApprovedWithdrawal,
  LEAVE_CATEGORY_NAMES,
} from "@/lib/leaveService";
import { getApprovalAccess, getCurrentSupervisor } from "@/lib/approvals";
import {
  canBalanceCheck,
  canWithdrawApproved,
  FIRST_LEAVE_STATUS,
  leaveToday,
  WITHDRAWABLE_STATUSES,
  WITHDRAWAL_REASON_MAX,
} from "@/lib/leaveRules";
import { LeaveStatus } from "@/types";

export const dynamic = "force-dynamic";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

async function loadRequest(id: string) {
  const { data, error } = await supabaseAdmin()
    .from("leave_requests")
    .select("*, time_categories(name), users!user_id(full_name, email)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return data;
}

/**
 * GET /api/leave/[id] — owner, the employee's current supervisor, the supervisor
 * it was routed to at submit, a leave balance checker, or an admin.
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const request = await loadRequest(params.id);
    if (!request) return jsonError(404, "Leave request not found.");
    const access = await getApprovalAccess(user, request.user_id);
    const canView =
      access.canView || request.supervisor_id === user.id || canBalanceCheck(user, request.user_id);
    if (!canView) return jsonError(403, "You cannot view this leave request.");
    return NextResponse.json({ request });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * PATCH /api/leave/[id]
 *  - { action: "withdraw" }: owner withdraws a request awaiting the leave
 *    balance check or awaiting supervisor approval.
 *  - { action: "withdraw", reason }: owner withdraws APPROVED leave before its
 *    first day (US Eastern date). Reason required; immediate, no approval; the
 *    supervisor and the leave balance checkers are emailed.
 *  - { action: "resubmit", time_category_id, start_date, end_date, hours_per_day, note? }:
 *    owner edits a rejected request and resubmits it (recomputes, re-snapshots
 *    the supervisor, clears both prior decisions, restarts at the leave balance
 *    check and emails the checkers).
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const request = await loadRequest(params.id);
    if (!request) return jsonError(404, "Leave request not found.");
    if (request.user_id !== user.id) return jsonError(403, "You can only change your own leave requests.");

    const body = await req.json();
    const action = body.action;

    if (action === "withdraw" && request.status === "approved") {
      if (!canWithdrawApproved(request, leaveToday())) {
        return jsonError(409, "Leave that has started can't be withdrawn. Ask your supervisor to cancel it.");
      }
      const reason = typeof body.reason === "string" ? body.reason.trim() : "";
      if (!reason) return jsonError(400, "A reason is required to withdraw approved leave.");
      if (reason.length > WITHDRAWAL_REASON_MAX) {
        return jsonError(400, `The reason must be ${WITHDRAWAL_REASON_MAX} characters or fewer.`);
      }
      const { data: updated, error } = await supabaseAdmin()
        .from("leave_requests")
        .update({ status: "withdrawn", withdrawn_at: new Date().toISOString(), withdrawal_reason: reason })
        .eq("id", params.id)
        .eq("status", "approved")
        .select("id");
      if (error) throw new Error(error.message);
      // A supervisor or admin may have cancelled it meanwhile; only the first action lands.
      if (!updated?.length) {
        return jsonError(409, "This request has changed since you loaded it. Refresh to see its current status.");
      }
      await logLeaveAudit(params.id, user.id, "withdrawn", "approved", "withdrawn", reason);

      // Best-effort emails: the current supervisor and the leave balance checkers
      // (who restore the hours in HR's records).
      const details = {
        employeeName: user.full_name,
        category: request.time_categories?.name ?? "Leave",
        startDate: request.start_date,
        endDate: request.end_date,
        businessDays: request.business_days,
        hoursPerDay: Number(request.hours_per_day),
        totalHours: Number(request.total_hours),
        note: request.note,
      };
      const recipients = new Set<string>();
      const supervisor = await getCurrentSupervisor(user.id);
      if (supervisor?.is_active && supervisor.email) recipients.add(supervisor.email.toLowerCase());
      for (const checker of await getLeaveCheckers(user.id)) {
        if (checker.email) recipients.add(checker.email.toLowerCase());
      }
      for (const to of recipients) await notifyOfApprovedWithdrawal(to, details, reason);

      return NextResponse.json({ status: "withdrawn" });
    }

    if (action === "withdraw") {
      const fromStatus = request.status as LeaveStatus;
      if (!WITHDRAWABLE_STATUSES.includes(fromStatus)) {
        return jsonError(409, "Only a request that is not yet approved can be withdrawn.");
      }
      const { data: updated, error } = await supabaseAdmin()
        .from("leave_requests")
        .update({ status: "withdrawn" })
        .eq("id", params.id)
        .eq("status", fromStatus)
        .select("id");
      if (error) throw new Error(error.message);
      if (!updated?.length) {
        return jsonError(409, "This request has changed since you loaded it. Refresh to see its current status.");
      }
      await logLeaveAudit(params.id, user.id, "withdrawn", fromStatus, "withdrawn", null);
      return NextResponse.json({ status: "withdrawn" });
    }

    if (action === "resubmit") {
      if (request.status !== "rejected") {
        return jsonError(409, "Only a rejected request can be edited and resubmitted.");
      }
      const { time_category_id, start_date, end_date, note } = body;
      const hoursPerDay = Number(body.hours_per_day);

      if (!time_category_id) return jsonError(400, "A leave category is required.");
      if (!ISO_DATE.test(start_date ?? "") || !ISO_DATE.test(end_date ?? "")) {
        return jsonError(400, "Valid start and end dates are required.");
      }
      if (end_date < start_date) return jsonError(400, "End date must be on or after the start date.");
      if (!isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 8) {
        return jsonError(400, "Hours per day must be greater than 0 and at most 8.");
      }
      if (note && String(note).length > 500) return jsonError(400, "Note must be 500 characters or fewer.");

      const { data: cat, error: catErr } = await supabaseAdmin()
        .from("time_categories")
        .select("name, status")
        .eq("id", time_category_id)
        .maybeSingle();
      if (catErr) throw new Error(catErr.message);
      if (!cat || cat.status !== "active" || !LEAVE_CATEGORY_NAMES.includes(cat.name)) {
        return jsonError(400, "That leave category is not available.");
      }

      const supervisorId = await getSupervisorId(user.id);
      if (!supervisorId) {
        return jsonError(400, "You have no supervisor assigned — ask an admin to set one before requesting leave.");
      }
      if (await hasOverlap(user.id, start_date, end_date, params.id)) {
        return jsonError(409, "You already have a leave request (awaiting the leave balance check, awaiting supervisor approval, or approved) that overlaps these dates.");
      }

      const { businessDays, totalHours } = await computeLeave(start_date, end_date, hoursPerDay);
      if (businessDays === 0) {
        return jsonError(400, "The selected range has no eligible business days (weekdays excluding federal holidays).");
      }

      const { data: updated, error } = await supabaseAdmin()
        .from("leave_requests")
        .update({
          time_category_id,
          start_date,
          end_date,
          hours_per_day: hoursPerDay,
          business_days: businessDays,
          total_hours: totalHours,
          note: note?.trim() || null,
          status: FIRST_LEAVE_STATUS,
          supervisor_id: supervisorId,
          reviewed_by: null,
          reviewed_at: null,
          reviewer_comment: null,
          // A resubmission goes through both steps again.
          balance_checked_by: null,
          balance_checked_at: null,
          balance_check_comment: null,
        })
        .eq("id", params.id)
        .eq("status", "rejected")
        .select("*, time_categories(name)")
        .single();
      if (error) throw new Error(error.message);

      await logLeaveAudit(params.id, user.id, "resubmitted", "rejected", FIRST_LEAVE_STATUS, null);

      await notifyCheckersOfRequest(user.id, {
        employeeName: user.full_name,
        category: cat.name,
        startDate: start_date,
        endDate: end_date,
        businessDays,
        hoursPerDay,
        totalHours,
        note: note?.trim() || null,
      });

      return NextResponse.json({ request: updated });
    }

    return jsonError(400, "action must be 'withdraw' or 'resubmit'.");
  } catch (err) {
    return handleError(err);
  }
}

// Server-side helpers for the leave module (Phase 1). Kept separate from the
// timesheet service so nothing here can affect timesheet logic.

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { businessDays, formatLong } from "@/lib/dates";
import { appLink, escapeHtml, sendMail } from "@/lib/email";
import { ACTIVE_LEAVE_STATUSES } from "@/lib/leaveRules";
import { LeaveStatus } from "@/types";

// Only these categories may be used for a leave request. They are ordinary
// time_categories reused from the timesheet; the UI shows only these too.
export const LEAVE_CATEGORY_NAMES = ["Vacation", "Sick", "Personal Days", "Other Leave"];

/**
 * Eligible leave days over a range = weekdays minus federal holidays.
 * Total hours = eligible days x hours/day. Computed server-side and stored on
 * the request; never trusted from the client.
 */
export async function computeLeave(
  startIso: string,
  endIso: string,
  hoursPerDay: number
): Promise<{ businessDays: number; totalHours: number; eligibleDates: string[] }> {
  const weekdays = businessDays(startIso, endIso);
  const { data, error } = await supabaseAdmin()
    .from("federal_holidays")
    .select("date")
    .gte("date", startIso)
    .lte("date", endIso);
  if (error) throw new Error(error.message);
  const holidaySet = new Set((data ?? []).map((h: { date: string }) => h.date));
  const eligibleDates = weekdays.filter((d) => !holidaySet.has(d));
  const totalHours = Math.round(eligibleDates.length * hoursPerDay * 100) / 100;
  return { businessDays: eligibleDates.length, totalHours, eligibleDates };
}

/** The employee's assigned supervisor id, or null if none is set. */
export async function getSupervisorId(userId: string): Promise<string | null> {
  const { data, error } = await supabaseAdmin()
    .from("employee_supervisors")
    .select("supervisor_id")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.supervisor_id as string) ?? null;
}

/**
 * True if the user has an existing pending, awaiting-check or approved request
 * whose date range overlaps [startIso, endIso]. Used to block double-booking
 * the same days. `excludeId` skips a request being edited in place.
 */
export async function hasOverlap(
  userId: string,
  startIso: string,
  endIso: string,
  excludeId?: string
): Promise<boolean> {
  let q = supabaseAdmin()
    .from("leave_requests")
    .select("id")
    .eq("user_id", userId)
    .in("status", ACTIVE_LEAVE_STATUSES)
    .lte("start_date", endIso)
    .gte("end_date", startIso);
  if (excludeId) q = q.neq("id", excludeId);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return (data ?? []).length > 0;
}

/** Permanent leave audit trail, mirroring logAudit for timesheets. */
export async function logLeaveAudit(
  leaveRequestId: string,
  actorId: string,
  action: string,
  fromStatus: LeaveStatus | null,
  toStatus: LeaveStatus | null,
  comment?: string | null
): Promise<void> {
  const { error } = await supabaseAdmin().from("leave_request_audit").insert({
    leave_request_id: leaveRequestId,
    actor_id: actorId,
    action,
    from_status: fromStatus,
    to_status: toStatus,
    comment: comment ?? null,
  });
  if (error) console.error("Leave audit log insert failed:", error.message);
}

/** Link to the employee's Leave page, scrolled to and highlighting one request. */
function leaveLink(requestId: string): string {
  return appLink(`/leave?request=${encodeURIComponent(requestId)}`);
}

interface LeaveEmailDetails {
  employeeName: string;
  category: string;
  startDate: string;
  endDate: string;
  businessDays: number;
  hoursPerDay: number;
  totalHours: number;
  note?: string | null;
}

function detailTable(d: LeaveEmailDetails): string {
  const rows: [string, string][] = [
    ["Category", d.category],
    ["Dates", `${formatLong(d.startDate)} – ${formatLong(d.endDate)}`],
    ["Business days", String(d.businessDays)],
    ["Hours/day", d.hoursPerDay.toFixed(2)],
    ["Total hours", d.totalHours.toFixed(2)],
  ];
  if (d.note) rows.push(["Note", d.note]);
  const cells = rows
    .map(
      ([k, v]) =>
        `<tr><td style="padding:4px 12px 4px 0;color:#64748b">${k}</td><td style="padding:4px 0"><strong>${escapeHtml(
          v
        )}</strong></td></tr>`
    )
    .join("");
  return `<table style="border-collapse:collapse;margin:12px 0">${cells}</table>`;
}

/**
 * Notify the supervisor that a request passed the leave balance check and now
 * awaits their (final) approval. Includes who checked and the checker's note.
 */
export async function notifySupervisorOfCheckedRequest(
  to: string,
  checkerName: string,
  d: LeaveEmailDetails,
  balanceNote?: string | null
): Promise<void> {
  const noteBlock = balanceNote
    ? `<p><strong>Leave balance note:</strong> ${escapeHtml(balanceNote)}</p>`
    : "";
  await sendMail({
    to,
    subject: `Leave request from ${d.employeeName} awaiting your approval`,
    html: `<p>${escapeHtml(d.employeeName)} submitted a leave request. ${escapeHtml(
      checkerName
    )} has confirmed the leave balance, and it now needs your approval.</p>
${detailTable(d)}
${noteBlock}
<p><a href="${appLink("/approvals")}">Review it in the timesheet app</a>.</p>`,
  });
}

/** Active leave balance checkers, excluding the requester (no self-check). */
export async function getLeaveCheckers(excludeUserId: string): Promise<{ id: string; email: string }[]> {
  const { data, error } = await supabaseAdmin()
    .from("users")
    .select("id, email")
    .eq("is_leave_checker", true)
    .eq("is_active", true)
    .neq("id", excludeUserId);
  if (error) throw new Error(error.message);
  return (data ?? []) as { id: string; email: string }[];
}

/** Email every active checker except the requester (best-effort; see sendMail). */
export async function notifyCheckersOfRequest(requesterId: string, d: LeaveEmailDetails): Promise<void> {
  for (const checker of await getLeaveCheckers(requesterId)) {
    if (checker.email) await notifyCheckerOfRequest(checker.email, d);
  }
}

/** Notify a leave balance checker that a new (or resubmitted) request awaits the check. */
export async function notifyCheckerOfRequest(to: string, d: LeaveEmailDetails): Promise<void> {
  await sendMail({
    to,
    subject: `Leave from ${d.employeeName} awaiting your leave balance check`,
    html: `<p>${escapeHtml(d.employeeName)} submitted a leave request. Please confirm ${escapeHtml(
      d.employeeName
    )} has enough leave; it then goes to their supervisor for approval.</p>
${detailTable(d)}
<p><a href="${appLink("/approvals")}">Do the leave balance check in the timesheet app</a>.</p>`,
  });
}

/**
 * Notify the employee of the final outcome: approved (by the supervisor, after
 * the leave balance check) or rejected (at either step). For an approval,
 * `comment` is the checker's optional leave balance note; for a rejection, the reason.
 */
export async function notifyEmployeeOfDecision(
  to: string,
  requestId: string,
  decision: "approved" | "rejected",
  d: LeaveEmailDetails,
  comment?: string | null
): Promise<void> {
  const verb = decision === "approved" ? "approved" : "rejected";
  const commentBlock = !comment
    ? ""
    : decision === "rejected"
      ? `<p><strong>Reason:</strong> ${escapeHtml(comment)}</p>`
      : `<p><strong>Leave balance note:</strong> ${escapeHtml(comment)}</p>`;
  const linkText = decision === "rejected" ? "Edit and resubmit this request" : "View this request";
  await sendMail({
    to,
    subject: `Your leave request was ${verb}`,
    html: `<p>Your leave request was <strong>${verb}</strong>.</p>
${detailTable(d)}
${commentBlock}
<p><a href="${leaveLink(requestId)}">${linkText}</a> in the timesheet app.</p>`,
  });
}

/**
 * Tell the supervisor or a leave balance checker that an employee withdrew their
 * own APPROVED leave before it started, so the checker can restore the hours.
 */
export async function notifyOfApprovedWithdrawal(
  to: string,
  d: LeaveEmailDetails,
  reason: string
): Promise<void> {
  await sendMail({
    to,
    subject: `Approved leave withdrawn: ${d.employeeName}`,
    html: `<p>${escapeHtml(d.employeeName)} withdrew a leave request that had been <strong>approved</strong>. The leave will not be taken.</p>
${detailTable(d)}
<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>
<p>Leave balance checkers: please restore these hours in HR's records.</p>`,
  });
}

/**
 * Tell a leave balance checker that a supervisor or admin cancelled APPROVED
 * leave (upcoming or already past), so the checker can restore the hours.
 */
export async function notifyCheckerOfApprovedCancellation(
  to: string,
  d: LeaveEmailDetails,
  reason: string,
  cancelledBy: string
): Promise<void> {
  await sendMail({
    to,
    subject: `Approved leave cancelled: ${d.employeeName}`,
    html: `<p>${escapeHtml(cancelledBy)} cancelled ${escapeHtml(d.employeeName)}'s leave request, which had been <strong>approved</strong>.</p>
${detailTable(d)}
<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>
<p>Leave balance checkers: please restore these hours in HR's records.</p>`,
  });
}

/**
 * Notify the employee that a request was cancelled by an approver, either after
 * full approval or while awaiting supervisor approval.
 */
export async function notifyEmployeeOfCancellation(
  to: string,
  requestId: string,
  d: LeaveEmailDetails,
  comment: string
): Promise<void> {
  await sendMail({
    to,
    subject: `Your leave request was cancelled`,
    html: `<p>Your leave request was <strong>cancelled</strong> by an approver.</p>
${detailTable(d)}
<p><strong>Reason:</strong> ${escapeHtml(comment)}</p>
<p>If this is unexpected, contact your supervisor. You can submit a new request from the app.</p>
<p><a href="${leaveLink(requestId)}">View this request</a> in the timesheet app.</p>`,
  });
}

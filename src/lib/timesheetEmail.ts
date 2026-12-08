// Timesheet approval emails. Best-effort like every sendMail call: a failure is
// logged and never fails the submit/review/request-edit action.

import { appLink, escapeHtml, sendMail } from "@/lib/email";
import { formatLong } from "@/lib/dates";
import { PayPeriod } from "@/types";

function periodText(p: PayPeriod): string {
  return `Period ${p.period_label}: ${formatLong(p.start_date)} – ${formatLong(p.end_date)} ${p.year}`;
}

/** Tell the supervisor a timesheet awaits their approval. */
export async function notifySupervisorOfTimesheetSubmit(
  to: string,
  employeeName: string,
  period: PayPeriod,
  timesheetId: string
): Promise<void> {
  await sendMail({
    to,
    subject: `Timesheet from ${employeeName} awaiting your approval`,
    html: `<p>${escapeHtml(employeeName)} submitted their timesheet for <strong>${escapeHtml(
      periodText(period)
    )}</strong> for your approval.</p>
<p><a href="${appLink(`/approvals/timesheets/${timesheetId}`)}">Review it in the timesheet app</a>.</p>`,
  });
}

/** Tell the employee their timesheet was approved or rejected. */
export async function notifyEmployeeOfTimesheetDecision(
  to: string,
  decision: "approved" | "rejected",
  period: PayPeriod,
  timesheetId: string,
  reviewerName: string,
  comment?: string | null
): Promise<void> {
  const commentBlock = comment
    ? `<p><strong>${decision === "rejected" ? "Reason" : "Comment"}:</strong> ${escapeHtml(comment)}</p>`
    : "";
  const followUp =
    decision === "rejected"
      ? `<p>It has been returned to draft. Please correct it and submit it again.</p>`
      : "";
  await sendMail({
    to,
    subject: `Your timesheet was ${decision}`,
    html: `<p>Your timesheet for <strong>${escapeHtml(periodText(period))}</strong> was <strong>${decision}</strong> by ${escapeHtml(
      reviewerName
    )}.</p>
${commentBlock}
${followUp}
<p><a href="${appLink(`/timesheets/${timesheetId}`)}">Open your timesheet</a>.</p>`,
  });
}

/**
 * An admin reopened an APPROVED timesheet for correction. The
 * employee is asked to correct and resubmit it; the supervisor and payroll
 * reviewers are told it will come back for approval.
 */
export async function notifyOfTimesheetReopen(
  to: string,
  audience: "employee" | "other",
  employeeName: string,
  period: PayPeriod,
  timesheetId: string,
  adminName: string,
  reason: string
): Promise<void> {
  const p = escapeHtml(periodText(period));
  const html =
    audience === "employee"
      ? `<p>Your <strong>approved</strong> timesheet for <strong>${p}</strong> was reopened for correction by ${escapeHtml(
          adminName
        )}.</p>
<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>
<p>It has been returned to draft. Please correct it and submit it again; your supervisor will approve it as usual.</p>
<p><a href="${appLink(`/timesheets/${timesheetId}`)}">Open your timesheet</a>.</p>`
      : `<p>${escapeHtml(adminName)} reopened ${escapeHtml(employeeName)}'s <strong>approved</strong> timesheet for <strong>${p}</strong> for correction.</p>
<p><strong>Reason:</strong> ${escapeHtml(reason)}</p>
<p>${escapeHtml(employeeName)} will correct and resubmit it, and it will need approval again. The approved version is kept in the timesheet's history.</p>
<p><a href="${appLink(`/approvals/timesheets/${timesheetId}`)}">View the timesheet</a>.</p>`;
  await sendMail({
    to,
    subject:
      audience === "employee"
        ? "Your approved timesheet was reopened for correction"
        : `Approved timesheet reopened: ${employeeName}`,
    html,
  });
}

/** Tell the supervisor a submitted timesheet was pulled back to draft. */
export async function notifySupervisorOfEditRequest(
  to: string,
  employeeName: string,
  period: PayPeriod
): Promise<void> {
  await sendMail({
    to,
    subject: `${employeeName} withdrew their timesheet to edit it`,
    html: `<p>${escapeHtml(employeeName)} returned their submitted timesheet for <strong>${escapeHtml(
      periodText(period)
    )}</strong> to draft to make changes. It is no longer awaiting your approval; you will be emailed again when it is resubmitted.</p>`,
  });
}

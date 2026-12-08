// Payroll review sign-off rules (pure functions, no database), shared by the
// payroll API routes and the export. One final sign-off per pay period; it records
// a management review and never changes a timesheet's status.

import { formatLong } from "@/lib/dates";
import { AppUser, PayrollPeriodState, TimesheetStatus } from "@/types";

type Viewer = Pick<AppUser, "id" | "role"> & { is_payroll_reviewer?: boolean | null };

/** Ticked as a payroll reviewer in Settings > Users. */
export function isPayrollReviewer(viewer: Viewer): boolean {
  return viewer.is_payroll_reviewer === true;
}

/** Reviewers, plus admins read-only (so payroll staff can see queries). */
export function canViewPayroll(viewer: Viewer): boolean {
  return isPayrollReviewer(viewer) || viewer.role === "admin";
}

/**
 * Why the period cannot be signed off yet (empty = it can). The period must
 * have ended (same rule as submission: on or after its last day) and no
 * timesheet may still await supervisor approval. Missing timesheets do not block.
 */
export function signoffBlockers(
  period: { end_date: string },
  statuses: (TimesheetStatus | null)[],
  today: string
): string[] {
  const out: string[] = [];
  if (today < period.end_date) out.push(`The period ends ${formatLong(period.end_date)}.`);
  const awaiting = statuses.filter((s) => s === "submitted").length;
  if (awaiting > 0) {
    out.push(`${awaiting} timesheet${awaiting === 1 ? " is" : "s are"} still awaiting supervisor approval.`);
  }
  return out;
}

export function periodState(
  period: { end_date: string },
  statuses: (TimesheetStatus | null)[],
  signedOff: boolean,
  today: string
): PayrollPeriodState {
  if (signedOff) return "signed_off";
  if (today < period.end_date) return "not_ended";
  return statuses.some((s) => s === "submitted") ? "waiting" : "ready";
}

/**
 * Not submitted = no timesheet, or one still in draft (a rejected timesheet
 * returns to draft until it is resubmitted).
 */
export function isNotSubmitted(status: TimesheetStatus | null): boolean {
  return status === null || status === "draft" || status === "rejected";
}

/** A timesheet approved after the period was signed off (shown, never blocked). */
export function approvedAfterSignoff(
  ts: { status: TimesheetStatus | null; reviewed_at: string | null },
  signoff: { signed_at: string } | null
): boolean {
  return (
    !!signoff &&
    ts.status === "approved" &&
    !!ts.reviewed_at &&
    Date.parse(ts.reviewed_at) > Date.parse(signoff.signed_at)
  );
}

/** Query note length rule (mirrors the CHECK in migration 009): not empty, no other minimum. */
export const QUERY_MIN = 1;
export const QUERY_MAX = 1000;

// Leave workflow rules (pure functions, no database), shared by the leave API
// routes. Two approval steps, balance check
// FIRST:
//   submit -> awaiting_balance_check --checker confirms--> pending --supervisor approves--> approved
// A rejection at either step returns the request to the employee (rejected),
// and Edit & resubmit restarts at the leave balance check.

import { AppUser, LeaveStatus } from "@/types";

type Viewer = Pick<AppUser, "id" | "role"> & { is_leave_checker?: boolean | null };

/** Status a new or resubmitted request starts in: the leave balance check. */
export const FIRST_LEAVE_STATUS: LeaveStatus = "awaiting_balance_check";

/** Statuses that hold the dates (block overlapping requests). */
export const ACTIVE_LEAVE_STATUSES: LeaveStatus[] = ["awaiting_balance_check", "pending", "approved"];

/** The employee may withdraw before the request is fully approved. */
export const WITHDRAWABLE_STATUSES: LeaveStatus[] = ["awaiting_balance_check", "pending"];

/** A supervisor or admin may cancel once the balance is checked: awaiting supervisor, or approved. */
export const CANCELLABLE_STATUSES: LeaveStatus[] = ["pending", "approved"];

/** Longest reason an employee may give for withdrawing approved leave. */
export const WITHDRAWAL_REASON_MAX = 500;

/**
 * Today's date (YYYY-MM-DD) in US Eastern time (change timeZone below
 * for another home time zone). Used for the
 * approved-leave withdrawal cut-off, so the evening before leave starts still
 * counts as "before" (the app's todayISO() elsewhere is UTC).
 */
export function leaveToday(now: Date = new Date()): string {
  // en-CA formats as YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/New_York",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/**
 * The employee may withdraw their own APPROVED leave only before its first day
 * Once it has started, the supervisor or an admin cancels it.
 */
export function canWithdrawApproved(
  request: { status: LeaveStatus; start_date: string },
  todayIso: string
): boolean {
  return request.status === "approved" && todayIso < request.start_date;
}

/**
 * Leave whose last day is before today (US Eastern, via leaveToday()). Leave in
 * progress (started, not ended) is NOT past: it stays in "Approved & upcoming".
 */
export function isPastLeave(request: { end_date: string }, todayIso: string): boolean {
  return request.end_date < todayIso;
}

/**
 * Who may cancel a request (status must also be in CANCELLABLE_STATUSES): the
 * employee's current supervisor or any admin, except that APPROVED leave which
 * has already ended may be cancelled by an admin only.
 * An admin may cancel their own (self-cancel is not self-dealing).
 */
export function canCancelLeave(
  who: { isAdmin: boolean; isAssignedApprover: boolean },
  request: { status: LeaveStatus; end_date: string },
  todayIso: string
): boolean {
  if (request.status === "approved" && isPastLeave(request, todayIso)) return who.isAdmin;
  return who.isAdmin || who.isAssignedApprover;
}

/** Ticked as a leave balance checker in Settings > Users. */
export function isLeaveChecker(viewer: Viewer): boolean {
  return viewer.is_leave_checker === true;
}

/**
 * Who may do the leave balance check: a checker, or any admin as backup, but
 * never on their own request. The same person may also do the supervisor step.
 */
export function canBalanceCheck(viewer: Viewer, requesterId: string): boolean {
  if (viewer.id === requesterId) return false;
  return isLeaveChecker(viewer) || viewer.role === "admin";
}

/**
 * Status after the checker confirms the balance: on to the supervisor, unless
 * the supervisor already approved it under an earlier order in which the
 * supervisor came first (reviewed_by set), in which case the confirmation is the final step.
 */
export function statusAfterBalanceConfirmed(request: { reviewed_by: string | null }): LeaveStatus {
  return request.reviewed_by ? "approved" : "pending";
}

/**
 * Whether a rejected request was rejected AT the leave balance check (rather
 * than by the supervisor): whichever step acted last made the decision. Works
 * for requests from either step order.
 */
export function rejectedAtBalanceCheck(r: {
  balance_checked_at: string | null;
  reviewed_at: string | null;
}): boolean {
  if (!r.balance_checked_at) return false;
  if (!r.reviewed_at) return true;
  return Date.parse(r.balance_checked_at) > Date.parse(r.reviewed_at);
}

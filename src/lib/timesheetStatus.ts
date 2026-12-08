import { TimesheetStatus } from "@/types";

/**
 * Status as shown to admins. Rejection returns a timesheet to `draft` (so the
 * employee can fix and resubmit) and keeps the reason in `reviewer_comment`,
 * which submit clears. So a draft that still carries a reviewer comment is
 * "rejected, awaiting resubmission". The stored status is never `rejected`.
 */
export function displayStatus(t: { status: TimesheetStatus; reviewer_comment: string | null }): TimesheetStatus {
  return t.status === "draft" && t.reviewer_comment ? "rejected" : t.status;
}

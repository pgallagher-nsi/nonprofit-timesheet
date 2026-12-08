import { LeaveStatus } from "@/types";

// Separate from the timesheet StatusBadge because leave has its own statuses
// (pending / withdrawn) and the timesheet badge is deliberately left untouched.
// Order: awaiting_balance_check (first), then pending (awaiting
// supervisor approval), then approved.
const styles: Record<LeaveStatus, string> = {
  pending: "bg-amber-100 text-amber-800",
  awaiting_balance_check: "bg-sky-100 text-sky-800",
  approved: "bg-green-100 text-green-800",
  rejected: "bg-red-100 text-red-800",
  withdrawn: "bg-slate-100 text-slate-600",
  cancelled: "bg-slate-200 text-slate-700",
};

const labels: Record<LeaveStatus, string> = {
  pending: "AWAITING SUPERVISOR APPROVAL",
  awaiting_balance_check: "AWAITING LEAVE BALANCE CHECK",
  approved: "APPROVED",
  rejected: "REJECTED",
  withdrawn: "WITHDRAWN",
  cancelled: "CANCELLED",
};

export default function LeaveStatusBadge({ status }: { status: LeaveStatus }) {
  return <span className={`badge ${styles[status]}`}>{labels[status]}</span>;
}

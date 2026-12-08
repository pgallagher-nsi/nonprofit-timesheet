import { TimesheetStatus } from "@/types";

const styles: Record<TimesheetStatus, string> = {
  draft: "bg-slate-100 text-slate-700",
  submitted: "bg-amber-100 text-amber-800",
  approved: "bg-green-100 text-green-800",
  rejected: "bg-red-100 text-red-800",
};

export default function StatusBadge({ status }: { status: TimesheetStatus }) {
  return <span className={`badge ${styles[status]}`}>{status.toUpperCase()}</span>;
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import StatusBadge from "@/components/StatusBadge";
import { displayStatus } from "@/lib/timesheetStatus";
import { PayPeriod, Timesheet, TimesheetStatus } from "@/types";

type Row = Timesheet & {
  users: { full_name: string; email: string };
  pay_periods: PayPeriod;
};

interface Activity {
  action: string;
  timestamp: string;
  timesheets: {
    id: string;
    users: { full_name: string };
    pay_periods: { start_date: string; period_label: string };
  };
}

type SortKey = "employee" | "period" | "submitted";

export default function AdminQueuePage() {
  const { toast } = useToast();
  const [rows, setRows] = useState<Row[]>([]);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [statusFilter, setStatusFilter] = useState<TimesheetStatus | "all">("submitted");
  const [sort, setSort] = useState<SortKey>("submitted");
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await jfetch<{ timesheets: Row[]; activity: Activity[] }>(
        `/api/admin/timesheets?status=${statusFilter}`
      );
      setRows(data.timesheets);
      setActivity(data.activity);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [statusFilter, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const sorted = useMemo(() => {
    const copy = [...rows];
    copy.sort((a, b) => {
      if (sort === "employee") return a.users.full_name.localeCompare(b.users.full_name);
      if (sort === "period") return a.pay_periods.start_date.localeCompare(b.pay_periods.start_date);
      return (b.submitted_at ?? "").localeCompare(a.submitted_at ?? "");
    });
    return copy;
  }, [rows, sort]);

  const pendingCount = rows.filter((r) => r.status === "submitted").length;

  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-3">
      <div className="lg:col-span-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-xl font-semibold">
            All timesheets{" "}
            {statusFilter === "submitted" && pendingCount > 0 && (
              <span className="badge ml-1 bg-red-100 text-red-700">{pendingCount} pending</span>
            )}
          </h1>
          <div className="flex gap-2">
            <select className="input w-40" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as TimesheetStatus | "all")}>
              <option value="submitted">Submitted</option>
              <option value="approved">Approved</option>
              <option value="draft">Draft</option>
              <option value="rejected">Rejected (awaiting resubmission)</option>
              <option value="all">All</option>
            </select>
            <select className="input w-48" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="submitted">Sort: submission date</option>
              <option value="employee">Sort: employee name</option>
              <option value="period">Sort: pay period</option>
            </select>
          </div>
        </div>

        <div className="card mt-4 overflow-x-auto p-0">
          <table className="w-full">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                <th className="th">Employee</th>
                <th className="th">Pay period</th>
                <th className="th">Status</th>
                <th className="th">Submitted</th>
                <th className="th"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td className="td py-6 text-center text-slate-400" colSpan={5}>Loading…</td></tr>
              ) : sorted.length === 0 ? (
                <tr><td className="td py-6 text-center text-slate-400" colSpan={5}>No timesheets found.</td></tr>
              ) : (
                sorted.map((r) => (
                  <tr key={r.id} className="hover:bg-slate-50">
                    <td className="td font-medium">{r.users.full_name}</td>
                    <td className="td">
                      {r.pay_periods.start_date} – {r.pay_periods.end_date} ({r.pay_periods.period_label})
                    </td>
                    <td className="td"><StatusBadge status={displayStatus(r)} /></td>
                    <td className="td">{r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "—"}</td>
                    <td className="td">
                      <Link href={`/approvals/timesheets/${r.id}`} className="btn-secondary">
                        Review
                      </Link>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div>
        <h2 className="text-lg font-semibold">Recent activity</h2>
        <div className="card mt-4 space-y-3">
          {activity.length === 0 && <p className="text-sm text-slate-400">No recent activity.</p>}
          {activity.map((a, i) => (
            <div key={i} className="border-b border-slate-100 pb-2 text-sm last:border-0 last:pb-0">
              <span className="font-medium">{a.timesheets?.users?.full_name}</span>{" "}
              {a.action === "request_edit" ? (
                <span className="text-amber-700">requested an edit on</span>
              ) : (
                <span className="text-slate-600">submitted</span>
              )}{" "}
              period {a.timesheets?.pay_periods?.period_label} (
              {a.timesheets?.pay_periods?.start_date})
              <div className="text-xs text-slate-400">{new Date(a.timestamp).toLocaleString()}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

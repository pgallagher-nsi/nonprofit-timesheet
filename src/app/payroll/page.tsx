"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { formatLong } from "@/lib/dates";
import { PayrollPeriodState, PayrollPeriodSummary } from "@/types";

const stateStyle: Record<PayrollPeriodState, string> = {
  signed_off: "bg-green-100 text-green-800",
  ready: "bg-sky-100 text-sky-800",
  waiting: "bg-amber-100 text-amber-800",
  not_ended: "bg-slate-100 text-slate-600",
};

function stateLabel(p: PayrollPeriodSummary): string {
  if (p.state === "signed_off") return "REVIEWED FOR PAYROLL";
  if (p.state === "ready") return "READY FOR REVIEW";
  if (p.state === "waiting") return `${p.awaitingApproval} AWAITING APPROVAL`;
  return "PERIOD NOT ENDED";
}

/**
 * Payroll review: one sign-off per pay period by a payroll reviewer. Admins
 * see the same pages read-only. Lives outside /admin because a payroll reviewer need not be an admin.
 */
export default function PayrollPage() {
  const { toast } = useToast();
  const [year, setYear] = useState(new Date().getUTCFullYear());
  const [periods, setPeriods] = useState<PayrollPeriodSummary[]>([]);
  const [isReviewer, setIsReviewer] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const d = await jfetch<{ periods: PayrollPeriodSummary[]; isReviewer: boolean }>(
        `/api/payroll/periods?year=${year}`
      );
      setPeriods(d.periods);
      setIsReviewer(d.isReviewer);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [year, toast]);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Payroll review</h1>
          <p className="mt-1 text-sm text-slate-500">
            {isReviewer
              ? "Review each pay period's timesheets and sign it off as reviewed for payroll. Sign-off is final."
              : "Read-only: payroll reviewers sign off each pay period. Queries they raise are shown here."}
          </p>
        </div>
        <select className="input w-28" value={year} onChange={(e) => setYear(Number(e.target.value))}>
          {[0, 1].map((back) => {
            const y = new Date().getUTCFullYear() - back;
            return <option key={y} value={y}>{y}</option>;
          })}
        </select>
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Pay period</th>
              <th className="th">Status</th>
              <th className="th">Reviewed by</th>
              <th className="th"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={4}>Loading…</td></tr>
            ) : periods.length === 0 ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={4}>No pay periods yet.</td></tr>
            ) : (
              periods.map((p) => (
                <tr key={p.period.id}>
                  <td className="td whitespace-nowrap font-medium">
                    {formatLong(p.period.start_date)} – {formatLong(p.period.end_date)} ({p.period.period_label})
                  </td>
                  <td className="td">
                    <span className={`badge ${stateStyle[p.state]}`}>{stateLabel(p)}</span>
                  </td>
                  <td className="td text-sm text-slate-600">
                    {p.signoff
                      ? `${p.signoff.signed_by_name}, ${new Date(p.signoff.signed_at).toLocaleString()}`
                      : "—"}
                  </td>
                  <td className="td text-right">
                    <Link className="btn-secondary" href={`/payroll/${p.period.id}`}>
                      Open
                    </Link>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

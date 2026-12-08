"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import StatusBadge from "@/components/StatusBadge";
import { formatLong } from "@/lib/dates";
import { isNotSubmitted, QUERY_MAX, QUERY_MIN } from "@/lib/payrollRules";
import { PayrollPeriodDetail, PayrollRow } from "@/types";

type Detail = PayrollPeriodDetail & { isReviewer: boolean };

/**
 * One pay period's payroll review: every employee's timesheet (facts only, no
 * outlier flags), query notes, and the final "Reviewed for payroll" sign-off.
 */
export default function PayrollPeriodPage({ params }: { params: { id: string } }) {
  const { toast } = useToast();
  const [detail, setDetail] = useState<Detail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState(false);
  const [comment, setComment] = useState("");
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await jfetch<Detail>(`/api/payroll/periods/${params.id}`));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [params.id]);

  useEffect(() => {
    load();
  }, [load]);

  async function addQuery(r: PayrollRow) {
    if (!r.timesheet_id) return;
    const note = window.prompt(
      `Query on ${r.full_name}'s timesheet (up to ${QUERY_MAX} characters). Queries are permanent and do not block the sign-off.`
    );
    if (note === null) return;
    if (note.trim().length < QUERY_MIN) {
      toast("error", "A query cannot be empty.");
      return;
    }
    if (note.trim().length > QUERY_MAX) {
      toast("error", `A query must be ${QUERY_MAX} characters or fewer.`);
      return;
    }
    try {
      await jfetch(`/api/payroll/periods/${params.id}/queries`, {
        method: "POST",
        body: JSON.stringify({ timesheet_id: r.timesheet_id, note: note.trim() }),
      });
      toast("success", "Query added.");
      await load();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  }

  async function signOff() {
    setActing(true);
    try {
      await jfetch(`/api/payroll/periods/${params.id}/signoff`, {
        method: "POST",
        body: JSON.stringify({ comment: comment.trim() || undefined }),
      });
      toast("success", "Pay period signed off as reviewed for payroll.");
      setDialog(false);
      await load();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setActing(false);
    }
  }

  if (loadError) return <div className="mt-10 text-center text-sm text-red-700">{loadError}</div>;
  if (!detail) return <div className="mt-10 text-center text-sm text-slate-500">Loading…</div>;

  const { period, signoff, rows, blockers, isReviewer } = detail;
  const notSubmitted = rows.filter((r) => isNotSubmitted(r.status));

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <Link href="/payroll" className="text-sm text-brand-700 hover:underline">← Payroll review</Link>
            <h1 className="mt-1 text-lg font-semibold">
              Pay period {formatLong(period.start_date)} – {formatLong(period.end_date)} ({period.period_label})
            </h1>
            <p className="text-sm text-slate-600">
              Required: <strong>{Number(period.required_hours).toFixed(0)} hrs</strong> per employee
            </p>
          </div>
          {isReviewer && !signoff && (
            <button
              className="btn-primary"
              disabled={!detail.canSignOff}
              title={blockers.join(" ")}
              onClick={() => { setComment(""); setDialog(true); }}
            >
              Sign off as reviewed for payroll
            </button>
          )}
        </div>

        {signoff ? (
          <div className="mt-3 rounded-md border border-green-300 bg-green-50 px-3 py-2 text-sm text-green-800">
            <div>
              <strong>Reviewed for payroll</strong> by {signoff.signed_by_name} on{" "}
              {new Date(signoff.signed_at).toLocaleString()}. This sign-off is final.
            </div>
            {signoff.comment && <div className="mt-1">Comment: {signoff.comment}</div>}
            {signoff.not_submitted.length > 0 && (
              <div className="mt-1">Not submitted at sign-off: {signoff.not_submitted.join(", ")}</div>
            )}
          </div>
        ) : blockers.length > 0 ? (
          <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Not ready to sign off: {blockers.join(" ")}
          </div>
        ) : (
          notSubmitted.length > 0 && (
            <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
              Not submitted (does not block the sign-off): {notSubmitted.map((r) => r.full_name).join(", ")}
            </div>
          )
        )}
      </div>

      <div className="card overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Employee</th>
              <th className="th">Status</th>
              <th className="th text-right">Hours</th>
              <th className="th">LOE (hours / cap)</th>
              <th className="th">Notes</th>
              <th className="th">Approved by</th>
              <th className="th">Queries</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100 align-top">
            {rows.map((r) => (
              <tr key={r.user_id}>
                <td className="td whitespace-nowrap font-medium">
                  {r.full_name}
                  {!r.is_active && <span className="ml-1 text-xs text-slate-400">(deactivated)</span>}
                  {r.timesheet_id && (
                    <div>
                      <Link className="text-xs text-brand-700 hover:underline" href={`/approvals/timesheets/${r.timesheet_id}`}>
                        View timesheet
                      </Link>
                    </div>
                  )}
                </td>
                <td className="td">
                  {r.status ? <StatusBadge status={r.status} /> : <span className="text-sm text-slate-400">Not started</span>}
                  {r.approved_after_signoff && (
                    <div className="mt-1 text-xs text-slate-600">Approved after sign-off</div>
                  )}
                </td>
                <td className="td text-right tabular-nums">{r.total_hours.toFixed(2)}</td>
                <td className="td whitespace-nowrap text-sm tabular-nums">
                  {r.loe.length === 0
                    ? <span className="text-slate-400">—</span>
                    : r.loe.map((c) => (
                        <div key={c.short_code}>
                          {c.short_code}: {c.hours.toFixed(2)} / {c.cap_hours.toFixed(2)}
                        </div>
                      ))}
                </td>
                <td className="td max-w-sm text-sm text-slate-700">
                  {r.code_notes.map((n) => (
                    <div key={n.short_code} className="mb-1 whitespace-pre-wrap">
                      <span className="font-medium">{n.short_code}:</span> {n.note}
                    </div>
                  ))}
                  {r.employee_note?.trim() && (
                    <div className="whitespace-pre-wrap">
                      {r.code_notes.length > 0 && <span className="font-medium">Other: </span>}
                      {r.employee_note}
                    </div>
                  )}
                  {!r.employee_note?.trim() && r.code_notes.length === 0 && <span className="text-slate-400">—</span>}
                </td>
                <td className="td text-sm text-slate-600">
                  {r.approved_by_name ? (
                    <>
                      {r.is_viewer && <div className="font-medium text-slate-700">Your own:</div>}
                      {r.approved_by_name}
                      {r.approved_at && (
                        <div className="text-xs text-slate-400">{new Date(r.approved_at).toLocaleDateString()}</div>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-400">—</span>
                  )}
                </td>
                <td className="td max-w-xs text-sm">
                  {r.queries.map((q) => (
                    <div key={q.id} className="mb-1 rounded bg-amber-50 px-2 py-1 text-amber-900">
                      {q.note}
                      <div className="text-xs text-amber-700">
                        {q.created_by_name}, {new Date(q.created_at).toLocaleDateString()}
                      </div>
                    </div>
                  ))}
                  {isReviewer && r.timesheet_id && (
                    <button className="btn-secondary text-xs" onClick={() => addQuery(r)}>
                      Add query
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Sign-off dialog */}
      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <h3 className="text-lg font-semibold">Sign off as reviewed for payroll?</h3>
            <p className="mt-1 text-sm text-slate-600">
              This records your name and the time against this pay period. It is final and cannot be
              undone. It does not change any timesheet.
              {notSubmitted.length > 0 && ` Not submitted: ${notSubmitted.map((r) => r.full_name).join(", ")}.`}
            </p>
            <textarea
              className="input mt-3"
              rows={3}
              maxLength={QUERY_MAX}
              placeholder="Optional comment"
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setDialog(false)} disabled={acting}>
                Cancel
              </button>
              <button className="btn-primary" onClick={signOff} disabled={acting}>
                {acting ? "Signing off…" : "Sign off"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

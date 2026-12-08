"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import StatusBadge from "@/components/StatusBadge";
import { formatLong } from "@/lib/dates";
import { codeNoteTitle, noteHours, OTHER_NOTE_TITLE } from "@/lib/codeNotes";
import { leaveDayLabel } from "@/lib/leaveFlags";
import { LeaveDay, LineItem, TimesheetDetail, TimesheetReopening } from "@/types";

/**
 * Timesheet review page for the assigned supervisor, or an admin as backup.
 * Lives outside /admin because most supervisors are not admins.
 */
export default function ReviewTimesheetPage({ params }: { params: { id: string } }) {
  const router = useRouter();
  const { toast } = useToast();
  const [detail, setDetail] = useState<TimesheetDetail | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<"approve" | "reject" | "reopen" | null>(null);
  const [comment, setComment] = useState("");
  const [acting, setActing] = useState(false);

  const load = useCallback(async () => {
    try {
      setDetail(await jfetch<TimesheetDetail>(`/api/timesheets/${params.id}`));
    } catch (e) {
      setLoadError((e as Error).message);
    }
  }, [params.id]);

  useEffect(() => {
    load();
  }, [load]);

  // Code names come embedded in each line item (see loadEntries), so this page
  // needs no admin-only code lists and works for non-admin supervisors.
  const itemName = useCallback(
    (it: LineItem) =>
      it.code_name ?? (it.code_type === "project" ? "Unknown project" : "Unknown charge code"),
    []
  );

  // LOE caps for this period, keyed by project_code_id (only codes with a cap appear).
  const loeByCode = useMemo(
    () => new Map((detail?.loe ?? []).map((c) => [c.project_code_id, c])),
    [detail]
  );

  const totals = useMemo(() => {
    // Project hours are keyed by project_code_id so we can join LOE caps; category
    // hours have no id to join and stay keyed by name.
    const byProject = new Map<string, { name: string; hrs: number }>();
    const byCategory = new Map<string, number>();
    let total = 0;
    for (const e of detail?.entries ?? []) {
      for (const it of e.items) {
        total += it.hours;
        const name = itemName(it);
        if (it.code_type === "project") {
          const key = it.project_code_id ?? name;
          const cur = byProject.get(key);
          byProject.set(key, { name, hrs: (cur?.hrs ?? 0) + it.hours });
        } else {
          byCategory.set(name, (byCategory.get(name) ?? 0) + it.hours);
        }
      }
    }
    return {
      byProject: [...byProject.entries()].map(([id, v]) => ({ id, ...v })),
      byCategory: [...byCategory.entries()],
      total,
    };
  }, [detail, itemName]);

  /** Daily breakdown rows: every date with hours or approved leave, in order. */
  const breakdown = useMemo(() => {
    const byDate = new Map<string, { date: string; items: LineItem[]; leave: LeaveDay[] }>();
    const at = (date: string) => {
      if (!byDate.has(date)) byDate.set(date, { date, items: [], leave: [] });
      return byDate.get(date)!;
    };
    for (const e of detail?.entries ?? []) at(e.entry_date).items.push(...e.items);
    for (const l of detail?.approvedLeave ?? []) at(l.date).leave.push(l);
    return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  }, [detail]);

  const notes = useMemo(() => {
    if (!detail) return [];
    const codes = detail.noteCodes ?? [];
    const { byCode, other } = noteHours(detail.entries, new Set(codes.map((c) => c.id)));
    const codeNotes = detail.timesheet.code_notes ?? {};
    return [
      ...codes
        .filter((c) => (byCode.get(c.id) ?? 0) > 0)
        .map((c) => ({ key: c.id, title: codeNoteTitle(c.short_code), hours: byCode.get(c.id)!, text: codeNotes[c.id] })),
      { key: "other", title: OTHER_NOTE_TITLE, hours: other, text: detail.timesheet.employee_note ?? "" },
    ];
  }, [detail]);

  async function review(action: "approve" | "reject") {
    if (action === "reject" && !comment.trim()) {
      toast("error", "A rejection comment is required.");
      return;
    }
    setActing(true);
    try {
      await jfetch(`/api/timesheets/${params.id}/review`, {
        method: "POST",
        body: JSON.stringify({ action, comment: comment.trim() || undefined }),
      });
      toast("success", action === "approve" ? "Timesheet approved." : "Timesheet rejected and returned to draft.");
      router.push("/approvals");
    } catch (e) {
      toast("error", (e as Error).message);
      setActing(false);
    }
  }

  // Admin reopens an APPROVED timesheet: back to draft for the employee to
  // correct; the approved version is kept in the history below.
  async function reopen() {
    if (!comment.trim()) {
      toast("error", "A reason for reopening is required.");
      return;
    }
    setActing(true);
    try {
      await jfetch(`/api/timesheets/${params.id}/reopen`, {
        method: "POST",
        body: JSON.stringify({ reason: comment.trim() }),
      });
      toast("success", "Timesheet reopened and returned to the employee for correction.");
      setDialog(null);
      setActing(false);
      await load();
    } catch (e) {
      toast("error", (e as Error).message);
      setActing(false);
    }
  }

  if (loadError) return <div className="mt-10 text-center text-sm text-red-700">{loadError}</div>;
  if (!detail) return <div className="mt-10 text-center text-sm text-slate-500">Loading…</div>;

  const { timesheet, period, access } = detail;
  const supervisor = access?.supervisor ?? null;
  const approverText = !supervisor
    ? "No supervisor assigned (admin approval only)"
    : supervisor.is_active
    ? supervisor.full_name
    : `${supervisor.full_name} (deactivated; admin approval only)`;

  return (
    <div className="space-y-4">
      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">{timesheet.users?.full_name}</h1>
            <p className="text-sm text-slate-600">
              {timesheet.users?.email} · Period {period.period_label}: {period.start_date} – {period.end_date}
            </p>
            <p className="text-sm text-slate-600">
              Required: <strong>{Number(period.required_hours).toFixed(0)} hrs</strong> · Recorded:{" "}
              <strong>{totals.total.toFixed(2)} hrs</strong>
              {timesheet.submitted_at && (
                <> · Submitted {new Date(timesheet.submitted_at).toLocaleString()}</>
              )}
            </p>
            <p className="text-sm text-slate-600">
              Approver: <strong>{approverText}</strong>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <StatusBadge status={timesheet.status} />
            {timesheet.status === "submitted" && access?.canReview && (
              <>
                <button className="btn-danger" onClick={() => { setComment(""); setDialog("reject"); }}>
                  Reject
                </button>
                <button className="btn-primary" onClick={() => { setComment(""); setDialog("approve"); }}>
                  Approve
                </button>
              </>
            )}
            {timesheet.status === "approved" && access?.canReopen && (
              <button className="btn-secondary text-red-600" onClick={() => { setComment(""); setDialog("reopen"); }}>
                Reopen for correction
              </button>
            )}
          </div>
        </div>
        {timesheet.status === "submitted" && access?.isOwner && (
          <p className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
            This is your own timesheet. It must be approved by your supervisor or another admin.
          </p>
        )}
        {timesheet.status === "submitted" && access?.isBackup && (
          <p className="mt-3 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800">
            You are reviewing as admin backup.{" "}
            {supervisor?.is_active
              ? `The assigned approver is ${supervisor.full_name}.`
              : "This employee has no active supervisor, so only an admin can approve it."}
          </p>
        )}
        {timesheet.reviewer_comment && (
          <p className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-600">
            Last review comment: {timesheet.reviewer_comment}
          </p>
        )}
        {/* Non-blocking: shown only while the decision is open. */}
        {timesheet.status === "submitted" && detail.leaveMismatches.length > 0 && (
          <div className="mt-3 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
            <div className="font-semibold">Approved leave does not match this timesheet</div>
            <ul className="mt-1 list-inside list-disc">
              {detail.leaveMismatches.map((m) => (
                <li key={m.category_id}>
                  {m.category}: approved {m.approvedHours.toFixed(2)}h, timesheet shows{" "}
                  {m.recordedHours.toFixed(2)}h
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4">
        <div className="card">
          <h2 className="font-semibold">Hours by project code</h2>
          <table className="mt-2 w-full">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="th">Project code</th>
                <th className="th text-right">Actual hrs</th>
                <th className="th text-right">Max LOE %</th>
                <th className="th text-right">Max LOE hrs</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {totals.byProject.length === 0 && (
                <tr><td className="td text-slate-400" colSpan={4}>No project hours.</td></tr>
              )}
              {totals.byProject.map(({ id, name, hrs }) => {
                const cap = loeByCode.get(id);
                return (
                  <tr key={id}>
                    <td className="td">{name}</td>
                    <td className="td text-right font-medium">{hrs.toFixed(2)}</td>
                    <td className="td text-right text-slate-600">
                      {cap ? `${cap.max_percent}%` : "—"}
                    </td>
                    <td className="td text-right text-slate-600">
                      {cap ? cap.cap_hours.toFixed(2) : "—"}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="card">
          <h2 className="font-semibold">Hours by charge code</h2>
          <table className="mt-2 w-full">
            <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
              <tr>
                <th className="th">Charge code</th>
                <th className="th text-right">Hours</th>
                <th className="th text-right">% of total</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {totals.byCategory.length === 0 && (
                <tr><td className="td text-slate-400" colSpan={3}>No charge code hours.</td></tr>
              )}
              {totals.byCategory.map(([name, hrs]) => (
                <tr key={name}>
                  <td className="td">{name}</td>
                  <td className="td text-right font-medium">{hrs.toFixed(2)}</td>
                  <td className="td text-right text-slate-600">
                    {totals.total > 0 ? `${((hrs / totals.total) * 100).toFixed(1)}%` : "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="card flex items-center justify-between bg-slate-50">
          <span className="font-semibold uppercase tracking-wide text-slate-700">Total recorded</span>
          <span className="text-lg font-semibold tabular-nums">
            {totals.total.toFixed(2)}{" "}
            <span className="text-sm font-normal text-slate-500">
              / {Number(period.required_hours).toFixed(0)} required hrs
            </span>
          </span>
        </div>
      </div>

      <div className="card">
        <h2 className="font-semibold">Employee notes</h2>
        {/* One note per flagged code charged this period (with its hours, so the
            note can be checked against them), then the note for all other work. */}
        {notes.map((n) => (
          <div key={n.key} className="mt-3 border-t border-slate-100 pt-3 first-of-type:border-0 first-of-type:pt-0">
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-slate-800">{n.title}</span>
              <span className="whitespace-nowrap text-slate-500">{n.hours.toFixed(2)} hrs</span>
            </div>
            <p className="mt-1 whitespace-pre-wrap text-sm text-slate-700">
              {n.text?.trim() ? n.text : <span className="text-slate-400">—</span>}
            </p>
          </div>
        ))}
      </div>

      <div className="card p-0">
        <h2 className="px-5 pt-4 font-semibold">Daily breakdown</h2>
        <table className="mt-2 w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Date</th>
              <th className="th">Code / Charge Code</th>
              <th className="th text-right">Hours</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {breakdown.flatMap(({ date, items, leave }) => {
              const leaveTag = leave.length > 0 && (
                <div className="mt-0.5 text-xs text-amber-700">
                  Approved leave: {leave.map(leaveDayLabel).join(", ")}
                </div>
              );
              // A leave day with no hours recorded still gets a row.
              if (items.length === 0) {
                if (leave.length === 0) return [];
                return [
                  <tr key={date} className="bg-amber-50/40">
                    <td className="td whitespace-nowrap">{formatLong(date)}{leaveTag}</td>
                    <td className="td text-slate-400">No hours recorded</td>
                    <td className="td text-right">0.00</td>
                  </tr>,
                ];
              }
              return items.map((it, i) => (
                <tr key={`${date}-${i}`} className={leave.length > 0 ? "bg-amber-50/40" : undefined}>
                  <td className="td whitespace-nowrap">
                    {i === 0 && (
                      <>
                        {formatLong(date)}
                        {leaveTag}
                      </>
                    )}
                  </td>
                  <td className="td">{itemName(it)}</td>
                  <td className="td text-right">{it.hours.toFixed(2)}</td>
                </tr>
              ));
            })}
          </tbody>
        </table>
      </div>

      {(detail.reopenings ?? []).length > 0 && (
        <ReopenHistory reopenings={detail.reopenings ?? []} itemName={itemName} />
      )}

      {/* Approve / Reject / Reopen dialog */}
      {dialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <h3 className="text-lg font-semibold">
              {dialog === "approve"
                ? "Approve timesheet?"
                : dialog === "reject"
                ? "Reject timesheet"
                : "Reopen approved timesheet for correction"}
            </h3>
            <p className="mt-1 text-sm text-slate-600">
              {dialog === "approve"
                ? "Approval locks this record. Only an admin can reopen it later for correction."
                : dialog === "reject"
                ? "Rejection returns the timesheet to draft. The employee will see your comment prominently."
                : `This returns the timesheet to draft so ${timesheet.users?.full_name ?? "the employee"} can correct and resubmit it; it then needs approval again. The approved version is kept in this timesheet's history. The employee, their supervisor and the payroll reviewers are emailed.`}
            </p>
            {dialog === "reopen" && detail.payrollSignedOffAt && (
              <p className="mt-2 rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-sm text-amber-800">
                This pay period was signed off for payroll on{" "}
                {new Date(detail.payrollSignedOffAt).toLocaleDateString()}. Once corrected and approved again,
                it will show as &ldquo;approved after sign-off&rdquo; in Payroll review.
              </p>
            )}
            <textarea
              className="input mt-3"
              rows={3}
              placeholder={
                dialog === "approve"
                  ? "Optional comment"
                  : dialog === "reject"
                  ? "Reason for rejection (required)"
                  : "Reason for reopening (required), e.g. hours charged to the wrong code"
              }
              value={comment}
              onChange={(e) => setComment(e.target.value)}
            />
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setDialog(null)} disabled={acting}>
                Cancel
              </button>
              <button
                className={dialog === "approve" ? "btn-primary" : "btn-danger"}
                onClick={() => (dialog === "reopen" ? reopen() : review(dialog))}
                disabled={acting || (dialog !== "approve" && !comment.trim())}
              >
                {acting
                  ? "Working…"
                  : dialog === "approve"
                  ? "Confirm approval"
                  : dialog === "reject"
                  ? "Confirm rejection"
                  : "Reopen timesheet"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * Each time an admin reopened this timesheet: who, when, why, and the version
 * that had been approved (saved in the audit log, migration 012), because the
 * employee's corrections replace the entries.
 */
function ReopenHistory({
  reopenings,
  itemName,
}: {
  reopenings: TimesheetReopening[];
  itemName: (it: LineItem) => string;
}) {
  return (
    <div className="card">
      <h2 className="font-semibold">Previous approved versions</h2>
      <p className="mt-1 text-sm text-slate-500">
        This timesheet was reopened for correction after approval. The hours approved before each reopening are kept here.
      </p>
      {reopenings.map((r) => {
        const entries = r.snapshot?.entries ?? [];
        const byCode = new Map<string, number>();
        let total = 0;
        for (const e of entries) {
          for (const it of e.items) {
            const name = itemName(it);
            byCode.set(name, (byCode.get(name) ?? 0) + Number(it.hours));
            total += Number(it.hours);
          }
        }
        return (
          <div key={r.at} className="mt-4 border-t border-slate-100 pt-3 text-sm">
            <div className="text-slate-700">
              Reopened by <strong>{r.by_name}</strong> on {new Date(r.at).toLocaleString()}
              {r.snapshot?.approved_at && (
                <>
                  {" "}
                  · originally approved by {r.snapshot.approved_by_name ?? "unknown"} on{" "}
                  {new Date(r.snapshot.approved_at).toLocaleString()}
                </>
              )}
            </div>
            {r.reason && <div className="mt-1 rounded bg-slate-50 px-2 py-1 text-slate-700">Reason: {r.reason}</div>}
            {!r.snapshot ? (
              <div className="mt-2 text-slate-400">No saved copy for this reopening.</div>
            ) : (
              <>
                <table className="mt-2 w-full max-w-md">
                  <tbody className="divide-y divide-slate-100">
                    {[...byCode.entries()].map(([name, hrs]) => (
                      <tr key={name}>
                        <td className="py-1 pr-4">{name}</td>
                        <td className="py-1 text-right tabular-nums">{hrs.toFixed(2)}</td>
                      </tr>
                    ))}
                    <tr className="font-semibold">
                      <td className="py-1 pr-4">Total approved</td>
                      <td className="py-1 text-right tabular-nums">{total.toFixed(2)}</td>
                    </tr>
                  </tbody>
                </table>
                <details className="mt-2">
                  <summary className="cursor-pointer text-slate-600">Daily breakdown as approved</summary>
                  <table className="mt-1 w-full">
                    <tbody className="divide-y divide-slate-100">
                      {entries.flatMap((e) =>
                        e.items.map((it, i) => (
                          <tr key={`${e.entry_date}-${i}`}>
                            <td className="py-1 pr-4 whitespace-nowrap">{i === 0 ? formatLong(e.entry_date) : ""}</td>
                            <td className="py-1 pr-4">{itemName(it)}</td>
                            <td className="py-1 text-right tabular-nums">{Number(it.hours).toFixed(2)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                  {(r.snapshot.employee_note || Object.keys(r.snapshot.code_notes ?? {}).length > 0) && (
                    <div className="mt-2 text-slate-600">
                      <div className="font-medium">Notes as approved</div>
                      {Object.values(r.snapshot.code_notes ?? {})
                        .filter((t) => t?.trim())
                        .map((t, i) => (
                          <p key={i} className="mt-1 whitespace-pre-wrap">{t}</p>
                        ))}
                      {r.snapshot.employee_note && (
                        <p className="mt-1 whitespace-pre-wrap">{r.snapshot.employee_note}</p>
                      )}
                    </div>
                  )}
                </details>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

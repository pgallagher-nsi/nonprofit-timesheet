"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { formatLong } from "@/lib/dates";
import { LeaveRequest, LeaveStatus, PayPeriod, SupervisorInfo, Timesheet } from "@/types";

type TimesheetRow = Timesheet & {
  users: { full_name: string; email: string };
  pay_periods: PayPeriod;
  supervisor: SupervisorInfo | null;
};

interface OpenLeave {
  id: string;
  status: LeaveStatus;
  start_date: string;
  end_date: string;
  total_hours: number;
  category: string;
}

interface InboxRequest extends LeaveRequest {
  users?: { full_name: string; email: string };
  /** Who did the supervisor step (set once it is approved or rejected). */
  reviewer?: { full_name: string } | null;
  /** Who did the leave balance check (set once it is confirmed). */
  checker?: { full_name: string } | null;
  /** Check queue only: the employee's other open or upcoming approved requests. */
  otherOpen?: OpenLeave[];
  /** The employee's current supervisor (the assigned approver). */
  supervisor: SupervisorInfo | null;
  /** Past approved leave only: approved timesheets / payroll sign-offs in its pay periods. */
  warnings?: string[];
}

/**
 * Combined Approvals page for supervisors, leave balance checkers and admins:
 * timesheets and leave awaiting the viewer's decision, plus (admins only)
 * everyone else's pending items as backup. Leave goes to the balance check
 * first, then the supervisor. Outside /admin because most supervisors are not admins.
 */
export default function ApprovalsPage() {
  const { toast } = useToast();
  const { data: session } = useSession();
  const myId = session?.user?.id;
  const isAdmin = session?.user?.role === "admin";

  const [loading, setLoading] = useState(true);
  const [isApprover, setIsApprover] = useState(false);
  const [myTimesheets, setMyTimesheets] = useState<TimesheetRow[]>([]);
  const [backupTimesheets, setBackupTimesheets] = useState<TimesheetRow[]>([]);
  const [pendingLeave, setPendingLeave] = useState<InboxRequest[]>([]);
  const [approvedLeave, setApprovedLeave] = useState<InboxRequest[]>([]);
  const [awaitingCheck, setAwaitingCheck] = useState<InboxRequest[]>([]);
  const [isChecker, setIsChecker] = useState(false);
  // Leave balance check dialog: the request being checked and the note box.
  const [checking, setChecking] = useState<InboxRequest | null>(null);
  const [checkNote, setCheckNote] = useState("");
  const [checkActing, setCheckActing] = useState(false);
  // Admins only: approved leave that has already ended, still cancellable.
  const [pastLeave, setPastLeave] = useState<InboxRequest[]>([]);
  const [pastSince, setPastSince] = useState("");
  const [pastEmployee, setPastEmployee] = useState("");

  // `since` empty = the API's default (90 days back); it echoes the date used.
  const loadPast = useCallback(
    async (since: string) => {
      try {
        const qs = since ? `?since=${encodeURIComponent(since)}` : "";
        const res = await jfetch<{ requests: InboxRequest[]; since: string }>(`/api/leave/past-approved${qs}`);
        setPastLeave(res.requests);
        setPastSince(res.since);
      } catch (e) {
        toast("error", (e as Error).message);
      }
    },
    [toast]
  );

  useEffect(() => {
    if (myId && isAdmin) loadPast("");
  }, [loadPast, myId, isAdmin]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [ts, ibx] = await Promise.all([
        jfetch<{ mine: TimesheetRow[]; backup: TimesheetRow[]; isApprover: boolean }>("/api/approvals/timesheets"),
        jfetch<{
          requests: InboxRequest[];
          approved: InboxRequest[];
          awaitingCheck: InboxRequest[];
          isApprover: boolean;
          isChecker: boolean;
        }>("/api/leave/inbox"),
      ]);
      setMyTimesheets(ts.mine);
      setBackupTimesheets(ts.backup);
      setPendingLeave(ibx.requests);
      setApprovedLeave(ibx.approved);
      setAwaitingCheck(ibx.awaitingCheck);
      setIsChecker(ibx.isChecker);
      setIsApprover(ts.isApprover || ibx.isApprover);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    if (myId) load();
  }, [load, myId]);

  // Like timesheets, leave goes to the employee's current supervisor. The inbox
  // returns all pending leave to admins, so split it into "mine" and "backup"
  // here. An admin's own request can't be reviewed by them, so it is left out.
  const myLeave = pendingLeave.filter((r) => r.supervisor?.id === myId);
  const backupLeave = pendingLeave.filter((r) => r.supervisor?.id !== myId && r.user_id !== myId);

  async function reviewLeave(r: InboxRequest, action: "approve" | "reject") {
    let comment: string | null = null;
    if (action === "reject") {
      comment = window.prompt("Reason for rejection (required):");
      if (comment === null) return;
      if (!comment.trim()) {
        toast("error", "A rejection comment is required.");
        return;
      }
    } else if (
      !confirm(
        `Approve ${r.users?.full_name ?? "this"} request for ${Number(r.total_hours).toFixed(2)} hours?\n\n` +
          "The leave balance is already checked. This is the final approval, and the employee is emailed."
      )
    ) {
      return;
    }
    try {
      await jfetch(`/api/leave/${r.id}/review`, {
        method: "POST",
        body: JSON.stringify({ action, comment }),
      });
      toast("success", action === "approve" ? "Leave approved." : "Request rejected.");
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  // The leave balance check (first step), in a dialog: an optional note about
  // the balance available, then confirm, or reject with the note as the reason.
  // Balances are in HR's own records, not the app.
  function openCheck(r: InboxRequest) {
    setCheckNote("");
    setChecking(r);
  }

  async function submitCheck(action: "confirm" | "reject") {
    if (!checking) return;
    if (action === "reject" && !checkNote.trim()) {
      toast("error", "A rejection reason is required. Enter it in the note box.");
      return;
    }
    setCheckActing(true);
    try {
      await jfetch(`/api/leave/${checking.id}/balance-check`, {
        method: "POST",
        body: JSON.stringify({ action, comment: checkNote.trim() || null }),
      });
      toast(
        "success",
        action === "confirm" ? "Leave balance confirmed. Sent to the supervisor for approval." : "Request rejected."
      );
      setChecking(null);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setCheckActing(false);
    }
  }

  async function revokeLeave(r: InboxRequest) {
    const who = r.users?.full_name ?? "this employee";
    // Past approved leave: show the pay-period warnings. They never block.
    const warnings = r.warnings ?? [];
    const warningText = warnings.length
      ? `\n\nWarning:\n${warnings.map((w) => `- ${w}`).join("\n")}\n` +
        "Cancelling does not change the timesheet. Correct it separately (Request Edit, or a payroll query).\n"
      : "";
    const comment = window.prompt(
      `Cancel ${who}'s leave (${formatLong(r.start_date)} – ${formatLong(r.end_date)})?${warningText}\n` +
        (r.status === "approved"
          ? "The employee and the leave balance checkers are emailed."
          : "The employee is emailed.") +
        " Enter a reason (required):"
    );
    if (comment === null) return;
    if (!comment.trim()) {
      toast("error", "A cancellation reason is required.");
      return;
    }
    try {
      await jfetch(`/api/leave/${r.id}/cancel`, {
        method: "POST",
        body: JSON.stringify({ comment }),
      });
      toast("success", "Leave cancelled.");
      if (isAdmin) loadPast(pastSince);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  if (loading) return <div className="mt-10 text-center text-sm text-slate-500">Loading…</div>;

  if (!isApprover) {
    return (
      <div className="card mt-6 text-sm text-slate-600">
        You don&apos;t supervise anyone or do leave balance checks, so there is nothing for you to approve.
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold">Approvals</h1>
        <p className="mt-1 text-sm text-slate-500">
          Timesheets and leave from the people you supervise, awaiting your decision.
        </p>
      </div>

      <section>
        <h2 className="font-semibold">Timesheets awaiting your approval</h2>
        <TimesheetTable rows={myTimesheets} empty="No timesheets awaiting your approval." />
      </section>

      {isChecker && (
        <section>
          <h2 className="font-semibold">Leave awaiting leave balance check</h2>
          <p className="mt-1 text-sm text-slate-500">
            Confirm the employee has enough leave (from HR&apos;s records), with an optional note
            about the balance, or reject with a reason. Confirmed requests go to the supervisor.
          </p>
          <LeaveTable rows={awaitingCheck} empty="No leave awaiting a leave balance check." onCheck={openCheck} />
        </section>
      )}

      <section>
        <h2 className="font-semibold">Leave awaiting your approval</h2>
        <p className="mt-1 text-sm text-slate-500">
          The leave balance is already checked. Approving gives the final approval. Reject lets the
          employee edit and resubmit; Cancel ends the request.
        </p>
        <LeaveTable
          rows={myLeave}
          empty="No leave requests awaiting your approval."
          onReview={reviewLeave}
          onCancel={revokeLeave}
          showCheck
        />
      </section>

      {/* Fully approved & upcoming: still cancellable if plans change. */}
      {approvedLeave.length > 0 && (
        <section>
          <h2 className="font-semibold">Approved &amp; upcoming leave</h2>
          <p className="mt-1 text-sm text-slate-500">Cancel one here if an employee&apos;s plans change.</p>
          <LeaveTable rows={approvedLeave} empty="" onCancel={revokeLeave} showCheck />
        </section>
      )}

      {/* Admins only: approved leave that has ended. Warnings never block. */}
      {isAdmin && (
        <section>
          <h2 className="font-semibold">Past approved leave</h2>
          <p className="mt-1 text-sm text-slate-500">
            Approved leave whose last day has passed. Only an admin can cancel it. A warning shows when
            that pay period&apos;s timesheet is approved or signed off for payroll; correct the timesheet
            separately.
          </p>
          <div className="mt-3 flex flex-wrap items-end gap-4 text-sm">
            <label className="block">
              <span className="block text-xs font-medium text-slate-600">Ended since</span>
              <input
                type="date"
                className="input mt-1"
                value={pastSince}
                onChange={(e) => e.target.value && loadPast(e.target.value)}
              />
            </label>
            <label className="block">
              <span className="block text-xs font-medium text-slate-600">Employee</span>
              <select className="input mt-1" value={pastEmployee} onChange={(e) => setPastEmployee(e.target.value)}>
                <option value="">All employees</option>
                {Array.from(new Map(pastLeave.map((r) => [r.user_id, r.users?.full_name ?? "—"])))
                  .sort((a, b) => a[1].localeCompare(b[1]))
                  .map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
              </select>
            </label>
          </div>
          <LeaveTable
            rows={pastLeave.filter((r) => !pastEmployee || r.user_id === pastEmployee)}
            empty="No past approved leave in this range."
            onCancel={revokeLeave}
            showWarnings
          />
        </section>
      )}

      {isAdmin && (
        <section className="border-t border-slate-200 pt-6">
          <h2 className="font-semibold">Other pending items (admin backup)</h2>
          <p className="mt-1 text-sm text-slate-500">
            Assigned to someone else. Act on these only when the assigned approver can&apos;t, or
            when no active supervisor is assigned.
          </p>
          <h3 className="mt-4 text-sm font-medium text-slate-700">Timesheets</h3>
          <TimesheetTable rows={backupTimesheets} empty="No other pending timesheets." showApprover />
          {!isChecker && (
            <>
              <h3 className="mt-6 text-sm font-medium text-slate-700">Leave awaiting leave balance check</h3>
              <LeaveTable rows={awaitingCheck} empty="No leave awaiting a leave balance check." onCheck={openCheck} />
            </>
          )}
          <h3 className="mt-6 text-sm font-medium text-slate-700">Leave awaiting supervisor approval</h3>
          <LeaveTable
            rows={backupLeave}
            empty="No other leave awaiting supervisor approval."
            onReview={reviewLeave}
            onCancel={revokeLeave}
            showApprover
            showCheck
          />
        </section>
      )}

      {checking && (
        <CheckDialog
          r={checking}
          note={checkNote}
          setNote={setCheckNote}
          acting={checkActing}
          onClose={() => setChecking(null)}
          onSubmit={submitCheck}
        />
      )}
    </div>
  );
}

const OPEN_STATUS_LABEL: Partial<Record<LeaveStatus, string>> = {
  awaiting_balance_check: "awaiting leave balance check",
  pending: "awaiting supervisor approval",
  approved: "approved",
};

/**
 * The leave balance check dialog: the request, the employee's other open or
 * upcoming approved requests (so two are not checked against the same
 * balance), a note box about the balance available, and Confirm / Reject.
 */
function CheckDialog({
  r,
  note,
  setNote,
  acting,
  onClose,
  onSubmit,
}: {
  r: InboxRequest;
  note: string;
  setNote: (v: string) => void;
  acting: boolean;
  onClose: () => void;
  onSubmit: (action: "confirm" | "reject") => void;
}) {
  const who = r.users?.full_name ?? "this employee";
  const others = r.otherOpen ?? [];
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-lg rounded-lg bg-white p-5 shadow-xl">
        <h3 className="text-lg font-semibold">Leave balance check: {who}</h3>
        <p className="mt-1 text-sm text-slate-600">
          {r.time_categories?.name ?? "Leave"}, {formatLong(r.start_date)} – {formatLong(r.end_date)}:{" "}
          <strong>{Number(r.total_hours).toFixed(2)} hours</strong> ({r.business_days} day
          {r.business_days === 1 ? "" : "s"})
        </p>
        {r.note && <p className="mt-1 text-sm text-slate-500">Employee&apos;s note: {r.note}</p>}

        <div className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-sm">
          <div className="font-medium text-slate-700">Other open or upcoming leave for {who}</div>
          {others.length === 0 ? (
            <div className="text-slate-500">None.</div>
          ) : (
            <ul className="mt-1 list-disc pl-5 text-slate-600">
              {others.map((o) => (
                <li key={o.id}>
                  {o.category}, {formatLong(o.start_date)} – {formatLong(o.end_date)}:{" "}
                  {Number(o.total_hours).toFixed(2)} hrs ({OPEN_STATUS_LABEL[o.status] ?? o.status})
                </li>
              ))}
            </ul>
          )}
        </div>

        <label className="mt-3 block text-xs font-medium text-slate-600">
          Leave balance note (optional to confirm; required as the reason to reject)
        </label>
        <textarea
          className="input mt-1"
          rows={3}
          maxLength={500}
          placeholder="e.g. 40 hrs vacation available, 24 hrs left after this request"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
        <p className="mt-1 text-xs text-slate-500">
          The supervisor sees this note, and so does the employee once the request is decided.
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button className="btn-secondary" onClick={onClose} disabled={acting}>
            Close
          </button>
          <button className="btn-secondary text-red-600" onClick={() => onSubmit("reject")} disabled={acting}>
            Reject
          </button>
          <button className="btn-primary" onClick={() => onSubmit("confirm")} disabled={acting}>
            {acting ? "Saving…" : "Confirm balance"}
          </button>
        </div>
      </div>
    </div>
  );
}

function approverLabel(s: SupervisorInfo | null) {
  if (!s) return <span className="badge bg-red-100 text-red-700">No supervisor</span>;
  if (!s.is_active) return <span className="badge bg-red-100 text-red-700">{s.full_name} (inactive)</span>;
  return s.full_name;
}

function TimesheetTable({ rows, empty, showApprover }: { rows: TimesheetRow[]; empty: string; showApprover?: boolean }) {
  const cols = showApprover ? 5 : 4;
  return (
    <div className="card mt-3 overflow-x-auto p-0">
      <table className="w-full">
        <thead className="border-b border-slate-200 bg-slate-50">
          <tr>
            <th className="th">Employee</th>
            <th className="th">Pay period</th>
            <th className="th">Submitted</th>
            {showApprover && <th className="th">Assigned approver</th>}
            <th className="th"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr><td className="td py-6 text-center text-slate-400" colSpan={cols}>{empty}</td></tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id} className="hover:bg-slate-50">
                <td className="td font-medium">{r.users.full_name}</td>
                <td className="td">
                  {r.pay_periods.start_date} – {r.pay_periods.end_date} ({r.pay_periods.period_label})
                </td>
                <td className="td">{r.submitted_at ? new Date(r.submitted_at).toLocaleString() : "—"}</td>
                {showApprover && <td className="td">{approverLabel(r.supervisor)}</td>}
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
  );
}

function LeaveTable({
  rows,
  empty,
  onReview,
  onCheck,
  onCancel,
  showApprover,
  showCheck,
  showWarnings,
}: {
  rows: InboxRequest[];
  empty: string;
  onReview?: (r: InboxRequest, action: "approve" | "reject") => void;
  onCheck?: (r: InboxRequest) => void;
  onCancel?: (r: InboxRequest) => void;
  showApprover?: boolean;
  /** Show who did the leave balance check, when, and their note. */
  showCheck?: boolean;
  /** Past approved leave: approved timesheets / payroll sign-offs in its pay periods. */
  showWarnings?: boolean;
}) {
  const cols = 7 + [showApprover, showCheck, showWarnings].filter(Boolean).length;
  return (
    <div className="card mt-3 overflow-x-auto p-0">
      <table className="w-full">
        <thead className="border-b border-slate-200 bg-slate-50">
          <tr>
            <th className="th">Employee</th>
            <th className="th">Category</th>
            <th className="th">Dates</th>
            <th className="th">Days</th>
            <th className="th">Hours</th>
            <th className="th">Note</th>
            {showApprover && <th className="th">Assigned approver</th>}
            {showCheck && <th className="th">Leave balance check</th>}
            {showWarnings && <th className="th">Timesheet / payroll</th>}
            <th className="th"></th>
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {rows.length === 0 ? (
            <tr><td className="td py-6 text-center text-slate-400" colSpan={cols}>{empty}</td></tr>
          ) : (
            rows.map((r) => (
              <tr key={r.id}>
                <td className="td font-medium">{r.users?.full_name ?? "—"}</td>
                <td className="td">{r.time_categories?.name ?? "—"}</td>
                <td className="td whitespace-nowrap">{formatLong(r.start_date)} – {formatLong(r.end_date)}</td>
                <td className="td">{r.business_days}</td>
                <td className="td">{Number(r.total_hours).toFixed(2)}</td>
                <td className="td max-w-48 text-slate-500">{r.note || "—"}</td>
                {showApprover && <td className="td">{approverLabel(r.supervisor)}</td>}
                {showCheck && (
                  <td className="td max-w-56 text-sm text-slate-600">
                    {r.balance_checked_at ? (
                      <>
                        <div>
                          Checked by {r.checker?.full_name ?? "—"} on{" "}
                          {new Date(r.balance_checked_at).toLocaleDateString()}
                        </div>
                        {r.balance_check_comment && (
                          <div className="mt-1 rounded bg-sky-50 px-2 py-1 text-sky-900">{r.balance_check_comment}</div>
                        )}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                )}
                {showWarnings && (
                  <td className="td max-w-56 text-sm">
                    {r.warnings?.length ? (
                      r.warnings.map((w) => (
                        <div key={w} className="mb-1 rounded bg-amber-50 px-2 py-1 text-amber-900">
                          {w}
                        </div>
                      ))
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                )}
                <td className="td whitespace-nowrap">
                  {onReview && (
                    <>
                      <button className="btn-primary mr-2" onClick={() => onReview(r, "approve")}>Approve</button>
                      <button className="btn-secondary mr-2 text-red-600" onClick={() => onReview(r, "reject")}>Reject</button>
                    </>
                  )}
                  {onCheck && (
                    <button className="btn-primary" onClick={() => onCheck(r)}>
                      Check balance
                    </button>
                  )}
                  {onCancel && (
                    <button className="btn-secondary text-red-600" onClick={() => onCancel(r)}>
                      {onReview ? "Cancel" : "Cancel leave"}
                    </button>
                  )}
                </td>
              </tr>
            ))
          )}
        </tbody>
      </table>
    </div>
  );
}

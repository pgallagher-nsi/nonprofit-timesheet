"use client";

import { useCallback, useEffect, useRef, useState, FormEvent } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import LeaveStatusBadge from "@/components/LeaveStatusBadge";
import { formatLong } from "@/lib/dates";
import { canWithdrawApproved, leaveToday, rejectedAtBalanceCheck } from "@/lib/leaveRules";
import { LeaveRequest, TimeCategory } from "@/types";

// The leave categories reused from the timesheet (mirrors the server allowlist).
const LEAVE_CATEGORY_NAMES = ["Vacation", "Sick", "Personal Days", "Other Leave"];

const emptyForm = { time_category_id: "", start_date: "", end_date: "", hours_per_day: "8", note: "" };
type Form = typeof emptyForm;

export default function LeavePage() {
  const { toast } = useToast();
  const [requests, setRequests] = useState<LeaveRequest[]>([]);
  const [categories, setCategories] = useState<TimeCategory[]>([]);
  const [loading, setLoading] = useState(true);

  const [form, setForm] = useState<Form>(emptyForm);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [preview, setPreview] = useState<{ businessDays: number; totalHours: number } | null>(null);
  const previewSeq = useRef(0);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [mine, opts] = await Promise.all([
        jfetch<{ requests: LeaveRequest[] }>("/api/leave"),
        jfetch<{ timeCategories: TimeCategory[] }>("/api/options"),
      ]);
      setRequests(mine.requests);
      // Order the dropdown as Vacation, Sick, Personal Days, Other Leave
      // (LEAVE_CATEGORY_NAMES order), not the alphabetical order from the API.
      setCategories(
        opts.timeCategories
          .filter((c) => LEAVE_CATEGORY_NAMES.includes(c.name))
          .sort((a, b) => LEAVE_CATEGORY_NAMES.indexOf(a.name) - LEAVE_CATEGORY_NAMES.indexOf(b.name))
      );
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  // Emails link to /leave?request=<id>: highlight that request and scroll to it
  // once the list has loaded. Read from window to avoid a Suspense boundary.
  const [highlightId, setHighlightId] = useState<string | null>(null);
  useEffect(() => {
    setHighlightId(new URLSearchParams(window.location.search).get("request"));
  }, []);
  useEffect(() => {
    if (!highlightId || loading) return;
    document.getElementById(`leave-${highlightId}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
  }, [highlightId, loading]);

  // Live, holiday-aware preview of business days x hours (computed server-side).
  useEffect(() => {
    const hrs = Number(form.hours_per_day);
    if (!form.start_date || !form.end_date || form.end_date < form.start_date || !(hrs > 0 && hrs <= 8)) {
      setPreview(null);
      return;
    }
    const seq = ++previewSeq.current;
    const t = setTimeout(async () => {
      try {
        const p = await jfetch<{ businessDays: number; totalHours: number }>(
          `/api/leave/preview?start=${form.start_date}&end=${form.end_date}&hours=${hrs}`
        );
        if (seq === previewSeq.current) setPreview(p);
      } catch {
        if (seq === previewSeq.current) setPreview(null);
      }
    }, 350);
    return () => clearTimeout(t);
  }, [form.start_date, form.end_date, form.hours_per_day]);

  function resetForm() {
    setForm(emptyForm);
    setEditingId(null);
    setPreview(null);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      const payload = {
        time_category_id: form.time_category_id,
        start_date: form.start_date,
        end_date: form.end_date,
        hours_per_day: Number(form.hours_per_day),
        note: form.note,
      };
      if (editingId) {
        await jfetch(`/api/leave/${editingId}`, {
          method: "PATCH",
          body: JSON.stringify({ action: "resubmit", ...payload }),
        });
        toast("success", "Request updated and resubmitted.");
      } else {
        await jfetch("/api/leave", { method: "POST", body: JSON.stringify(payload) });
        toast("success", "Leave request submitted.");
      }
      resetForm();
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  function startEdit(r: LeaveRequest) {
    setEditingId(r.id);
    setForm({
      time_category_id: r.time_category_id,
      start_date: r.start_date,
      end_date: r.end_date,
      hours_per_day: String(Number(r.hours_per_day)),
      note: r.note ?? "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  // In progress: a simple confirm. Approved (before its first day): a reason is
  // required, and the supervisor and leave balance checkers are emailed.
  async function withdraw(r: LeaveRequest) {
    let reason: string | null = null;
    if (r.status === "approved") {
      reason = window.prompt(
        "Withdraw this APPROVED leave? Enter a reason (required).\n\n" +
          "Your supervisor and the leave balance checkers will be emailed."
      );
      if (reason === null) return;
      if (!reason.trim()) {
        toast("error", "A reason is required to withdraw approved leave.");
        return;
      }
    } else if (!confirm("Withdraw this leave request?")) {
      return;
    }
    try {
      await jfetch(`/api/leave/${r.id}`, {
        method: "PATCH",
        body: JSON.stringify({ action: "withdraw", reason: reason?.trim() }),
      });
      toast("success", "Request withdrawn.");
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  const catName = (r: LeaveRequest) => r.time_categories?.name ?? "—";
  // Approved leave can be withdrawn only before its first day (US Eastern date).
  const today = leaveToday();

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-xl font-semibold">Leave</h1>
        <p className="mt-1 text-sm text-slate-500">
          Request leave: it goes to a leave balance check first, then to your supervisor for approval.
          Requests are in hours (max 8/day) over a date range; weekends and federal holidays are
          excluded automatically.
        </p>
      </div>

      {/* New / edit request form */}
      <form onSubmit={submit} className="card">
        <h2 className="font-semibold text-brand-800">
          {editingId ? "Edit & resubmit request" : "New leave request"}
        </h2>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <div className="min-w-48 flex-1">
            <label className="text-xs font-medium text-slate-600">Category</label>
            <select
              className="input mt-1"
              required
              value={form.time_category_id}
              onChange={(e) => setForm({ ...form, time_category_id: e.target.value })}
            >
              <option value="">— select —</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Start date</label>
            <input
              className="input mt-1"
              type="date"
              required
              value={form.start_date}
              onChange={(e) => setForm({ ...form, start_date: e.target.value })}
            />
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">End date</label>
            <input
              className="input mt-1"
              type="date"
              required
              min={form.start_date || undefined}
              value={form.end_date}
              onChange={(e) => setForm({ ...form, end_date: e.target.value })}
            />
          </div>
          <div className="w-28">
            <label className="text-xs font-medium text-slate-600">Hours/day</label>
            <input
              className="input mt-1"
              type="number"
              min={0.25}
              max={8}
              step={0.25}
              required
              value={form.hours_per_day}
              onChange={(e) => setForm({ ...form, hours_per_day: e.target.value })}
            />
          </div>
        </div>
        <div className="mt-3">
          <label className="text-xs font-medium text-slate-600">Note (optional)</label>
          <textarea
            className="input mt-1"
            rows={2}
            maxLength={500}
            value={form.note}
            onChange={(e) => setForm({ ...form, note: e.target.value })}
          />
        </div>
        <div className="mt-3 flex items-center justify-between">
          <p className="text-sm text-slate-600">
            {preview ? (
              <>
                <strong>{preview.businessDays}</strong> business day{preview.businessDays === 1 ? "" : "s"} ×{" "}
                <strong>{Number(form.hours_per_day)}</strong> hrs ={" "}
                <strong>{preview.totalHours.toFixed(2)}</strong> hours
              </>
            ) : (
              <span className="text-slate-400">Choose dates and hours to see the total.</span>
            )}
          </p>
          <div className="flex gap-2">
            {editingId && (
              <button type="button" className="btn-secondary" onClick={resetForm}>
                Cancel
              </button>
            )}
            <button className="btn-primary" disabled={submitting}>
              {submitting ? "Saving…" : editingId ? "Resubmit" : "Submit request"}
            </button>
          </div>
        </div>
      </form>

      {/* My requests */}
      <div>
        <h2 className="font-semibold">My requests</h2>
        <div className="card mt-3 overflow-x-auto p-0">
          <table className="w-full">
            <thead className="border-b border-slate-200 bg-slate-50">
              <tr>
                <th className="th">Category</th>
                <th className="th">Dates</th>
                <th className="th">Days</th>
                <th className="th">Hours</th>
                <th className="th">Status</th>
                <th className="th"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td className="td py-6 text-center text-slate-400" colSpan={6}>Loading…</td></tr>
              ) : requests.length === 0 ? (
                <tr><td className="td py-6 text-center text-slate-400" colSpan={6}>No leave requests yet.</td></tr>
              ) : (
                requests.map((r) => (
                  <tr
                    key={r.id}
                    id={`leave-${r.id}`}
                    className={r.id === highlightId ? "bg-amber-50 ring-2 ring-inset ring-amber-300" : undefined}
                  >
                    <td className="td font-medium">{catName(r)}</td>
                    <td className="td whitespace-nowrap">{formatLong(r.start_date)} – {formatLong(r.end_date)}</td>
                    <td className="td">{r.business_days}</td>
                    <td className="td">{Number(r.total_hours).toFixed(2)}</td>
                    <td className="td">
                      <LeaveStatusBadge status={r.status} />
                      {/* Rejected at the leave balance check, or by the supervisor
                          (whichever step acted last). */}
                      {r.status === "rejected" && (r.balance_check_comment || r.reviewer_comment) && (
                        <div className="mt-1 rounded bg-red-50 px-2 py-1 text-xs text-red-700">
                          {rejectedAtBalanceCheck(r)
                            ? `Leave balance check: ${r.balance_check_comment}`
                            : r.reviewer_comment}
                        </div>
                      )}
                      {r.status === "approved" && r.balance_check_comment && (
                        <div className="mt-1 rounded bg-green-50 px-2 py-1 text-xs text-green-800">
                          Leave balance note: {r.balance_check_comment}
                        </div>
                      )}
                      {r.status === "withdrawn" && r.withdrawal_reason && (
                        <div className="mt-1 rounded bg-slate-100 px-2 py-1 text-xs text-slate-600">
                          Withdrawn: {r.withdrawal_reason}
                        </div>
                      )}
                      {r.status === "cancelled" && r.reviewer_comment && (
                        <div className="mt-1 rounded bg-slate-100 px-2 py-1 text-xs text-slate-600">
                          Cancelled: {r.reviewer_comment}
                        </div>
                      )}
                    </td>
                    <td className="td whitespace-nowrap">
                      {(r.status === "pending" ||
                        r.status === "awaiting_balance_check" ||
                        canWithdrawApproved(r, today)) && (
                        <button className="btn-secondary text-red-600" onClick={() => withdraw(r)}>
                          Withdraw
                        </button>
                      )}
                      {r.status === "rejected" && (
                        <button className="btn-secondary" onClick={() => startEdit(r)}>
                          Edit &amp; resubmit
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import StatusBadge from "@/components/StatusBadge";
import { todayISO } from "@/lib/dates";
import { PayPeriod, TimesheetStatus } from "@/types";

interface MyTimesheet {
  id: string;
  status: TimesheetStatus;
  reviewer_comment: string | null;
}
interface PeriodWithMine extends PayPeriod {
  my_timesheet: MyTimesheet | null;
}

const monthName = (p: PayPeriod) =>
  new Date(p.start_date + "T00:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });

export default function TimesheetsPage() {
  const router = useRouter();
  const { toast } = useToast();
  const today = todayISO();
  const thisYear = new Date().getFullYear();

  const [focus, setFocus] = useState<PeriodWithMine[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState<string | null>(null);

  // "Browse all pay periods" expander (full access / history)
  const [browseOpen, setBrowseOpen] = useState(false);
  const [browseYear, setBrowseYear] = useState(thisYear);
  const [browse, setBrowse] = useState<PeriodWithMine[]>([]);
  const [browseLoading, setBrowseLoading] = useState(false);

  const fetchYear = useCallback(async (y: number) => {
    const data = await jfetch<{ periods: PeriodWithMine[] }>(`/api/pay-periods?year=${y}`);
    return data.periods;
  }, []);

  // Focused view loads this year + next, so an upcoming period that spills
  // into early January is still reachable in late December.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      try {
        const [a, b] = await Promise.all([fetchYear(thisYear), fetchYear(thisYear + 1)]);
        if (!cancelled) setFocus([...a, ...b]);
      } catch (e) {
        if (!cancelled) toast("error", (e as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [fetchYear, thisYear, toast]);

  const loadBrowse = useCallback(
    async (y: number) => {
      setBrowseLoading(true);
      try {
        setBrowse(await fetchYear(y));
      } catch (e) {
        toast("error", (e as Error).message);
      } finally {
        setBrowseLoading(false);
      }
    },
    [fetchYear, toast]
  );

  useEffect(() => {
    if (browseOpen) loadBrowse(browseYear);
  }, [browseOpen, browseYear, loadBrowse]);

  async function openPeriod(p: PeriodWithMine) {
    if (p.my_timesheet) {
      router.push(`/timesheets/${p.my_timesheet.id}`);
      return;
    }
    setCreating(p.id);
    try {
      const res = await jfetch<{ id: string }>("/api/timesheets", {
        method: "POST",
        body: JSON.stringify({ pay_period_id: p.id }),
      });
      router.push(`/timesheets/${res.id}`);
    } catch (e) {
      toast("error", (e as Error).message);
      setCreating(null);
    }
  }

  const { attention, current, upcoming } = useMemo(() => {
    const isCurrent = (p: PeriodWithMine) => p.start_date <= today && today <= p.end_date;
    const ended = (p: PeriodWithMine) => p.end_date < today;
    const future = (p: PeriodWithMine) => p.start_date > today;
    const done = (p: PeriodWithMine) =>
      p.my_timesheet && (p.my_timesheet.status === "submitted" || p.my_timesheet.status === "approved");
    const rejected = (p: PeriodWithMine) =>
      !!p.my_timesheet && p.my_timesheet.status === "draft" && !!p.my_timesheet.reviewer_comment;

    const cur = focus.find(isCurrent) ?? null;

    const attn: PeriodWithMine[] = [];
    for (const p of focus) {
      if (cur && p.id === cur.id) continue; // current period has its own card
      // started-but-not-submitted past period, or a rejection anywhere
      if ((ended(p) && p.my_timesheet && !done(p)) || rejected(p)) attn.push(p);
    }
    // plus the single most-recent ended period never started (nudge to begin it)
    const endedUnstarted = focus
      .filter((p) => ended(p) && !p.my_timesheet)
      .sort((a, b) => b.end_date.localeCompare(a.end_date));
    if (endedUnstarted.length) attn.push(endedUnstarted[0]);
    attn.sort((a, b) => b.end_date.localeCompare(a.end_date));

    const up = focus.filter(future).sort((a, b) => a.start_date.localeCompare(b.start_date))[0] ?? null;

    return { attention: attn, current: cur, upcoming: up };
  }, [focus, today]);

  function badge(p: PeriodWithMine) {
    const t = p.my_timesheet;
    if (!t) return <span className="badge bg-slate-50 text-slate-400">NOT STARTED</span>;
    if (t.status === "draft" && t.reviewer_comment)
      return <span className="badge bg-red-100 text-red-700">REJECTED</span>;
    return <StatusBadge status={t.status} />;
  }

  const cta = (p: PeriodWithMine) =>
    creating === p.id ? "Opening…" : p.my_timesheet ? "Open" : "Start timesheet";

  if (loading) {
    return <div className="mt-8 text-sm text-slate-500">Loading your timesheets…</div>;
  }

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold">My Timesheets</h1>

      {/* Needs attention */}
      {attention.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-red-700">Needs your attention</h2>
          <div className="mt-2 space-y-2">
            {attention.map((p) => (
              <button
                key={p.id}
                onClick={() => openPeriod(p)}
                disabled={creating === p.id}
                className="flex w-full items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-left hover:bg-red-100 disabled:opacity-60"
              >
                <div>
                  <div className="font-medium">
                    {monthName(p)} — Period {p.period_label}
                  </div>
                  <div className="text-sm text-slate-600">
                    {p.start_date} to {p.end_date} · {Number(p.required_hours).toFixed(0)} hrs required
                  </div>
                  {p.my_timesheet?.status === "draft" && p.my_timesheet.reviewer_comment && (
                    <div className="mt-1 text-sm text-red-700">
                      Rejected: {p.my_timesheet.reviewer_comment}
                    </div>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-3">
                  {badge(p)}
                  <span className="btn-secondary">{cta(p)}</span>
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Current period */}
      <section>
        <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Current pay period</h2>
        {current ? (
          <div className="card mt-2 border-brand-200">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="text-lg font-semibold">
                  {monthName(current)} — Period {current.period_label}
                </div>
                <div className="text-sm text-slate-600">
                  {current.start_date} to {current.end_date}
                </div>
                <div className="mt-1 text-sm text-slate-600">
                  {current.business_days} business days ·{" "}
                  <strong>{Number(current.required_hours).toFixed(0)} hrs required</strong>
                </div>
                {today < current.end_date && (
                  <div className="mt-1 text-xs text-slate-500">
                    You can submit on or after {current.end_date}, once the period ends.
                  </div>
                )}
                {current.my_timesheet?.status === "draft" && current.my_timesheet.reviewer_comment && (
                  <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
                    Rejected: {current.my_timesheet.reviewer_comment}
                  </div>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-3">
                {badge(current)}
                <button
                  className="btn-primary"
                  disabled={creating === current.id}
                  onClick={() => openPeriod(current)}
                >
                  {creating === current.id ? "Opening…" : current.my_timesheet ? "Open timesheet" : "Start timesheet"}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-2 text-sm text-slate-500">No active pay period today.</p>
        )}
      </section>

      {/* Upcoming (next 1) */}
      {upcoming && (
        <section>
          <h2 className="text-sm font-semibold uppercase tracking-wide text-slate-500">Upcoming</h2>
          <div className="card mt-2 flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="font-medium">
                {monthName(upcoming)} — Period {upcoming.period_label}
              </div>
              <div className="text-sm text-slate-600">
                {upcoming.start_date} to {upcoming.end_date} · {Number(upcoming.required_hours).toFixed(0)} hrs required
              </div>
              <div className="mt-1 text-xs text-slate-500">
                Open in advance only to record known scheduled leave (vacation/holiday). Submission opens once the
                period ends.
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-3">
              {badge(upcoming)}
              <button className="btn-secondary" disabled={creating === upcoming.id} onClick={() => openPeriod(upcoming)}>
                {cta(upcoming)}
              </button>
            </div>
          </div>
        </section>
      )}

      {/* Browse all pay periods (full access / history) */}
      <section>
        <button
          className="text-sm font-medium text-brand-700 hover:underline"
          onClick={() => setBrowseOpen((o) => !o)}
        >
          {browseOpen ? "▾ Hide all pay periods" : "▸ Browse all pay periods"}
        </button>
        {browseOpen && (
          <div className="mt-3">
            <div className="flex items-center gap-2">
              <label className="text-sm text-slate-600">Year</label>
              <select
                className="input w-32"
                value={browseYear}
                onChange={(e) => setBrowseYear(parseInt(e.target.value))}
              >
                {[thisYear - 1, thisYear, thisYear + 1].map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
            <div className="card mt-3 overflow-x-auto p-0">
              <table className="w-full">
                <thead className="border-b border-slate-200 bg-slate-50">
                  <tr>
                    <th className="th">Period</th>
                    <th className="th">Dates</th>
                    <th className="th">Required</th>
                    <th className="th">Status</th>
                    <th className="th"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {browseLoading ? (
                    <tr>
                      <td className="td py-6 text-center text-slate-400" colSpan={5}>
                        Loading…
                      </td>
                    </tr>
                  ) : browse.length === 0 ? (
                    <tr>
                      <td className="td py-6 text-center text-slate-400" colSpan={5}>
                        No pay periods for {browseYear}.
                      </td>
                    </tr>
                  ) : (
                    browse.map((p) => (
                      <tr key={p.id} className="hover:bg-slate-50">
                        <td className="td font-medium">
                          {monthName(p)} — {p.period_label}
                        </td>
                        <td className="td whitespace-nowrap">
                          {p.start_date} → {p.end_date}
                        </td>
                        <td className="td">{Number(p.required_hours).toFixed(0)} hrs</td>
                        <td className="td">{badge(p)}</td>
                        <td className="td">
                          <button
                            className="btn-secondary"
                            disabled={creating === p.id}
                            onClick={() => openPeriod(p)}
                          >
                            {cta(p)}
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

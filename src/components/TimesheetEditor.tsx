"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import StatusBadge from "@/components/StatusBadge";
import { businessDays, periodHasEnded } from "@/lib/dates";
import { validateTimesheet } from "@/lib/validation";
import { codeNoteTitle, missingNotes, NOTE_MAX, OTHER_NOTE_TITLE } from "@/lib/codeNotes";
import { leaveDayLabel, leaveOnHolidays } from "@/lib/leaveFlags";
import { DayEntry, LeaveDay, LineItem, LoeCap, ProjectCode, TimeCategory, TimesheetDetail } from "@/types";

const EPS = 0.001;
const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const round2 = (n: number) => Math.round(n * 100) / 100;

/** One grid row: a project code or a charge code. */
type Row = {
  key: string; // "p:<uuid>" | "c:<uuid>"
  id: string;
  kind: "project" | "category";
  label: string;
  archived?: boolean;
  cap?: LoeCap;
};

/** Cells are keyed by "<date>|<rowKey>" and hold the RAW input string. */
const cellKey = (date: string, rowKey: string) => `${date}|${rowKey}`;
const rowKeyFor = (it: LineItem) =>
  it.code_type === "project" ? `p:${it.project_code_id}` : `c:${it.time_category_id}`;

/** UTC-safe short column label, e.g. "Mon 13". Dates are plain YYYY-MM-DD in UTC. */
function dayLabel(d: string) {
  const dt = new Date(`${d}T00:00:00Z`);
  return `${DOW[dt.getUTCDay()]} ${dt.getUTCDate()}`;
}
const dowOf = (d: string) => new Date(`${d}T00:00:00Z`).getUTCDay();

/**
 * Keep only digits and a single decimal point, and refuse anything over 24
 * (the per-line DB constraint). Returns null to reject the keystroke outright
 * rather than silently rewriting what the employee typed.
 */
function sanitiseHours(raw: string): string | null {
  let v = raw.replace(/[^0-9.]/g, "");
  const dot = v.indexOf(".");
  if (dot !== -1) v = v.slice(0, dot + 1) + v.slice(dot + 1).replace(/\./g, "");
  if (v === "") return "";
  const n = parseFloat(v);
  if (isFinite(n) && n > 24) return null;
  return v;
}

export default function TimesheetEditor({ timesheetId }: { timesheetId: string }) {
  const { toast } = useToast();
  const [detail, setDetail] = useState<TimesheetDetail | null>(null);
  const [codes, setCodes] = useState<ProjectCode[]>([]);
  const [cats, setCats] = useState<TimeCategory[]>([]);
  const [cells, setCells] = useState<Record<string, string>>({});
  const [employeeNote, setEmployeeNote] = useState("");
  const [codeNotes, setCodeNotes] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const dirty = useRef(false);

  const load = useCallback(async () => {
    try {
      const [d, o] = await Promise.all([
        jfetch<TimesheetDetail>(`/api/timesheets/${timesheetId}`),
        jfetch<{ projectCodes: ProjectCode[]; timeCategories: TimeCategory[] }>("/api/options"),
      ]);
      setDetail(d);
      setCodes(o.projectCodes);
      setCats(o.timeCategories);
      // Flatten entries into cells. Two line items sharing a code on the same
      // day are summed into one cell (the grid has a single cell per pairing).
      const map: Record<string, string> = {};
      for (const e of d.entries) {
        for (const it of e.items) {
          const k = cellKey(e.entry_date, rowKeyFor(it));
          const prev = parseFloat(map[k] ?? "") || 0;
          map[k] = String(round2(prev + Number(it.hours)));
        }
      }
      setCells(map);
      setEmployeeNote(d.timesheet.employee_note ?? "");
      setCodeNotes(d.timesheet.code_notes ?? {});
      dirty.current = false;
    } catch (e) {
      toast("error", (e as Error).message);
    }
  }, [timesheetId, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const period = detail?.period;
  const status = detail?.timesheet.status;
  const editable = status === "draft";

  const holidayNames = useMemo(
    () => new Map((detail?.holidays ?? []).map((h) => [h.date, h.name])),
    [detail]
  );
  // Fully approved leave, flagged like holidays but never autofilled.
  const leaveByDate = useMemo(() => {
    const m = new Map<string, LeaveDay[]>();
    for (const d of detail?.approvedLeave ?? []) m.set(d.date, [...(m.get(d.date) ?? []), d]);
    return m;
  }, [detail]);
  /** "date|rowKey" for the leave row's own cells, which get a stronger tint. */
  const leaveCells = useMemo(
    () => new Set((detail?.approvedLeave ?? []).map((d) => `${d.date}|c:${d.category_id}`)),
    [detail]
  );
  const bDays = useMemo(
    () => (period ? businessDays(period.start_date, period.end_date) : []),
    [period]
  );
  const requiredHours = Number(period?.required_hours ?? 0);
  const loeCaps = useMemo(() => detail?.loe ?? [], [detail]);

  /** Row keys already present on this timesheet, with a name resolved server-side. */
  const savedCodeMeta = useMemo(() => {
    const m = new Map<string, { name: string; short_code?: string }>();
    for (const e of detail?.entries ?? []) {
      for (const it of e.items) {
        const rk = rowKeyFor(it);
        if (!m.has(rk)) {
          m.set(rk, { name: it.code_name ?? "Archived code", short_code: it.short_code });
        }
      }
    }
    return m;
  }, [detail]);

  /**
   * Rows = every active project code, then every active charge code — the same
   * for every employee. Any code that is archived but still holds hours on this
   * timesheet is appended to its own section, so no hours are ever hidden.
   */
  const rows = useMemo(() => {
    const capByCode = new Map(loeCaps.map((c) => [c.project_code_id, c]));
    const projects: Row[] = codes.map((c) => ({
      key: `p:${c.id}`,
      id: c.id,
      kind: "project",
      label: `${c.short_code} — ${c.name}`,
      cap: capByCode.get(c.id),
    }));
    const categories: Row[] = cats.map((c) => ({
      key: `c:${c.id}`,
      id: c.id,
      kind: "category",
      label: c.name,
    }));

    const known = new Set([...projects, ...categories].map((r) => r.key));
    for (const [rk, meta] of savedCodeMeta) {
      if (known.has(rk)) continue;
      const isProject = rk.startsWith("p:");
      const id = rk.slice(2);
      const row: Row = {
        key: rk,
        id,
        kind: isProject ? "project" : "category",
        label: isProject && meta.short_code ? `${meta.short_code} — ${meta.name}` : meta.name,
        archived: true,
        cap: isProject ? capByCode.get(id) : undefined,
      };
      (isProject ? projects : categories).push(row);
    }
    return [...projects, ...categories];
  }, [codes, cats, loeCaps, savedCodeMeta]);

  /** Group weekdays into calendar weeks so the header can band them. */
  const weeks = useMemo(() => {
    const groups: { label: string; days: string[] }[] = [];
    let prevDow = 99;
    for (const d of bDays) {
      const dow = dowOf(d);
      if (dow <= prevDow) groups.push({ label: `Week ${groups.length + 1}`, days: [] });
      groups[groups.length - 1].days.push(d);
      prevDow = dow;
    }
    return groups;
  }, [bDays]);
  const weekStarts = useMemo(
    () => new Set(weeks.slice(1).map((g) => g.days[0])),
    [weeks]
  );

  /**
   * Hours saved against a date that is NOT a business day of this period.
   * replaceEntries drops these on save, so they are shown read-only rather than
   * hidden — a compliance record must never silently conceal hours.
   */
  const strayDates = useMemo(() => {
    const valid = new Set(bDays);
    return (detail?.entries ?? [])
      .filter((e) => !valid.has(e.entry_date) && e.items.some((i) => Number(i.hours) > 0))
      .map((e) => ({
        date: e.entry_date,
        hours: round2(e.items.reduce((s, i) => s + Number(i.hours), 0)),
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
  }, [detail, bDays]);

  const cellValue = useCallback((d: string, rowKey: string) => cells[cellKey(d, rowKey)] ?? "", [cells]);
  const dayTotal = useCallback(
    (d: string) => round2(rows.reduce((s, r) => s + (parseFloat(cellValue(d, r.key)) || 0), 0)),
    [rows, cellValue]
  );
  const rowTotal = useCallback(
    (rowKey: string) => round2(bDays.reduce((s, d) => s + (parseFloat(cellValue(d, rowKey)) || 0), 0)),
    [bDays, cellValue]
  );
  const workTotal = useMemo(
    () => round2(bDays.reduce((s, d) => s + dayTotal(d), 0)),
    [bDays, dayTotal]
  );

  function setCell(d: string, rowKey: string, raw: string) {
    const v = sanitiseHours(raw);
    if (v === null) return; // rejected (over 24)
    const k = cellKey(d, rowKey);
    setCells((prev) => {
      const next = { ...prev };
      if (v === "") delete next[k];
      else next[k] = v;
      return next;
    });
    dirty.current = true;
  }

  /**
   * One LineItem per non-empty cell, grouped by date.
   *
   * Dates outside the period's business days are deliberately omitted: they can
   * never be saved (replaceEntries filters them), validateTimesheet rejects them
   * outright, and they would inflate LOE totals. Since replaceEntries deletes all
   * entries before reinserting, omitting them here is what actually clears them.
   */
  const buildEntries = useCallback((): DayEntry[] => {
    const valid = new Set(bDays);
    const byDate = new Map<string, LineItem[]>();
    for (const [k, raw] of Object.entries(cells)) {
      const hours = parseFloat(raw);
      if (!isFinite(hours) || hours <= 0) continue;
      const [date, rowKey] = k.split("|");
      if (!valid.has(date)) continue;
      const isProject = rowKey.startsWith("p:");
      const id = rowKey.slice(2);
      const arr = byDate.get(date) ?? [];
      arr.push({
        code_type: isProject ? "project" : "category",
        project_code_id: isProject ? id : null,
        time_category_id: isProject ? null : id,
        hours,
      });
      byDate.set(date, arr);
    }
    return [...byDate.entries()].map(([entry_date, items]) => ({ entry_date, items }));
  }, [cells, bDays]);

  const buildPayload = useCallback(
    () => ({ entries: buildEntries(), employee_note: employeeNote, code_notes: codeNotes }),
    [buildEntries, employeeNote, codeNotes]
  );

  /**
   * One note box per flagged project code that is a row in the grid (every
   * active code is), marked required once that row has hours. Read-only views
   * show only boxes with hours or text.
   */
  const noteBoxes = useMemo(() => {
    const flagged = new Map((detail?.noteCodes ?? []).map((c) => [c.id, c]));
    return rows
      .filter((r) => r.kind === "project" && flagged.has(r.id))
      .map((r) => ({ code: flagged.get(r.id)!, hours: rowTotal(r.key) }))
      .filter((b) => editable || b.hours > 0 || !!codeNotes[b.code.id]?.trim());
  }, [detail, rows, rowTotal, editable, codeNotes]);
  const otherHours = round2(
    workTotal - noteBoxes.reduce((s, b) => s + b.hours, 0)
  );

  const save = useCallback(
    async (silent = false) => {
      if (!editable || saving) return false;
      setSaving(true);
      try {
        const res = await jfetch<{ saved_at: string }>(`/api/timesheets/${timesheetId}`, {
          method: "PUT",
          body: JSON.stringify(buildPayload()),
        });
        dirty.current = false;
        setLastSaved(res.saved_at);
        if (!silent) toast("success", "Timesheet saved.");
        return true;
      } catch (e) {
        toast("error", `Save failed: ${(e as Error).message}`);
        return false;
      } finally {
        setSaving(false);
      }
    },
    [editable, saving, timesheetId, buildPayload, toast]
  );

  // Auto-save every 60 seconds while editing a draft.
  useEffect(() => {
    if (!editable) return;
    const t = setInterval(() => {
      if (dirty.current) save(true);
    }, 60_000);
    return () => clearInterval(t);
  }, [editable, save]);

  // ---- Keyboard navigation (arrows + Enter); Tab already moves across days. ----
  const inputId = (ri: number, ci: number) => `ts-cell-${ri}-${ci}`;
  function focusCell(ri: number, ci: number) {
    const el = document.getElementById(inputId(ri, ci)) as HTMLInputElement | null;
    if (!el) return;
    el.focus();
    el.select();
  }
  function onCellKeyDown(e: React.KeyboardEvent<HTMLInputElement>, ri: number, ci: number) {
    const el = e.currentTarget;
    let tr = ri;
    let tc = ci;
    switch (e.key) {
      case "ArrowUp":
        tr -= 1;
        break;
      case "ArrowDown":
      case "Enter":
        tr += 1;
        break;
      case "ArrowLeft":
        if ((el.selectionStart ?? 0) !== 0) return; // let the caret move first
        tc -= 1;
        break;
      case "ArrowRight":
        if ((el.selectionStart ?? 0) !== el.value.length) return;
        tc += 1;
        break;
      default:
        return;
    }
    if (tr < 0 || tr >= rows.length || tc < 0 || tc >= bDays.length) return;
    e.preventDefault();
    focusCell(tr, tc);
  }

  async function submit() {
    if (!period) return;
    if (!periodHasEnded(period.end_date)) {
      toast("error", `You can submit on or after ${period.end_date}, once the pay period has ended.`);
      return;
    }
    const missing = missingNotes(buildEntries(), detail?.noteCodes ?? [], employeeNote, codeNotes);
    if (missing.length) {
      setErrors(missing);
      toast("error", "Add the required notes before submitting.");
      return;
    }
    const result = validateTimesheet(
      buildEntries(),
      bDays,
      requiredHours,
      loeCaps.map((c) => ({
        projectCodeId: c.project_code_id,
        codeName: c.code_name,
        capHours: c.cap_hours,
        percent: c.max_percent,
      }))
    );
    if (!result.ok) {
      setErrors(result.errors);
      toast("error", "Cannot submit — fix the validation errors first.");
      return;
    }
    setErrors([]);

    // Non-blocking: leave (Vacation, Sick, ...) logged on a federal holiday is
    // usually meant to be Holiday. Ask once; the employee may submit anyway.
    const onHolidays = leaveOnHolidays(
      rows
        .filter((r) => r.kind === "category")
        .flatMap((r) => bDays.map((d) => ({ date: d, codeName: r.label, hours: parseFloat(cellValue(d, r.key)) || 0 }))),
      holidayNames
    );
    if (
      onHolidays.length &&
      !confirm(
        "Did you mean Holiday?\n\n" +
          onHolidays.map((h) => `${dayLabel(h.date)} (${h.holiday}): ${h.codeName} ${h.hours}h`).join("\n") +
          "\n\nThese are federal holidays, usually logged as Holiday rather than leave.\n" +
          "Click Cancel to go back and change them, or OK to submit as entered."
      )
    ) {
      return;
    }

    setSubmitting(true);
    try {
      const ok = await save(true);
      if (!ok) return;
      await jfetch(`/api/timesheets/${timesheetId}/submit`, { method: "POST" });
      toast("success", "Timesheet submitted for approval.");
      await load();
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function requestEdit() {
    if (!confirm("Return this timesheet to draft? Your supervisor will be notified.")) return;
    try {
      await jfetch(`/api/timesheets/${timesheetId}/request-edit`, { method: "POST" });
      toast("success", "Timesheet returned to draft for editing.");
      await load();
    } catch (e) {
      toast("error", (e as Error).message);
    }
  }

  if (!detail || !period) {
    return <div className="mt-10 text-center text-sm text-slate-500">Loading timesheet…</div>;
  }

  const progress = requiredHours > 0 ? Math.min(100, (workTotal / requiredHours) * 100) : 0;
  const complete = Math.abs(workTotal - requiredHours) < EPS;
  const periodEnded = periodHasEnded(period.end_date);

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className="card">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-lg font-semibold">
              Pay Period {period.period_label}: {period.start_date} – {period.end_date}
            </h1>
            <p className="text-sm text-slate-600">
              {period.business_days} business days ·{" "}
              <strong className="text-brand-800">{requiredHours.toFixed(0)} hours required</strong>
            </p>
          </div>
          <div className="flex items-center gap-3">
            <StatusBadge status={detail.timesheet.status} />
            {editable && (
              <>
                <span className="text-xs text-slate-400">
                  {saving ? "Saving…" : lastSaved ? `Saved ${new Date(lastSaved).toLocaleTimeString()}` : "Auto-saves every 60s"}
                </span>
                <button className="btn-secondary" onClick={() => save()} disabled={saving}>
                  Save
                </button>
                <button
                  className="btn-primary"
                  onClick={submit}
                  disabled={submitting || saving || !periodEnded}
                  title={periodEnded ? "" : `Submission opens ${period.end_date}, after the period ends`}
                >
                  {submitting ? "Submitting…" : "Submit for approval"}
                </button>
              </>
            )}
            {status === "submitted" && (
              <button className="btn-secondary" onClick={requestEdit}>
                Request edit
              </button>
            )}
          </div>
        </div>

        {/* Progress bar */}
        <div className="mt-4">
          <div className="flex justify-between text-sm">
            <span className={complete ? "font-medium text-green-700" : "text-slate-600"}>
              {workTotal.toFixed(2)} / {requiredHours.toFixed(2)} hours
            </span>
            <span className="text-slate-400">{progress.toFixed(0)}%</span>
          </div>
          <div className="mt-1 h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
            <div
              className={`h-full transition-all ${complete ? "bg-green-600" : "bg-amber-500"}`}
              style={{ width: `${progress}%` }}
            />
          </div>
        </div>

        <p className="mt-3 rounded-md bg-slate-50 px-3 py-2 text-xs text-slate-500">
          Per 2 CFR 200.430, hours entered must reflect actual time worked, not estimates.
          Each business day must total exactly 8.00 hours.
          {editable && !periodEnded && (
            <span className="font-medium text-slate-600">
              {" "}This period ends {period.end_date}; you can submit on or after that date. You may
              pre-enter known scheduled leave (vacation/holiday) now.
            </span>
          )}
        </p>
      </div>

      {/* Rejection banner */}
      {status === "draft" && detail.timesheet.reviewer_comment && (
        <div className="rounded-md border-2 border-red-300 bg-red-50 p-4">
          <div className="font-semibold text-red-800">
            {/* Reopened by an admin after approval (latest reopening's reason is the current comment). */}
            {detail.reopenings?.[0] && detail.reopenings[0].reason === detail.timesheet.reviewer_comment
              ? `This approved timesheet was reopened for correction by ${detail.reopenings[0].by_name}`
              : "This timesheet was rejected"}
          </div>
          <p className="mt-1 text-sm text-red-700">{detail.timesheet.reviewer_comment}</p>
          <p className="mt-1 text-xs text-red-500">Correct the issues and resubmit.</p>
        </div>
      )}

      {status === "approved" && (
        <div className="rounded-md border border-green-300 bg-green-50 p-4 text-sm text-green-800">
          Approved{detail.timesheet.reviewed_at ? ` on ${new Date(detail.timesheet.reviewed_at).toLocaleDateString()}` : ""}.
          This record is locked. Only an admin can reopen it for correction.
          {detail.timesheet.reviewer_comment && (
            <p className="mt-1 text-green-700">Comment: {detail.timesheet.reviewer_comment}</p>
          )}
        </div>
      )}

      {/* Validation errors */}
      {errors.length > 0 && (
        <div className="rounded-md border border-red-200 bg-red-50 p-4">
          <div className="text-sm font-semibold text-red-800">Cannot submit:</div>
          <ul className="mt-1 list-inside list-disc text-sm text-red-700">
            {errors.map((e, i) => (
              <li key={i}>{e}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Approved leave legend (the days themselves are flagged in the grid) */}
      {leaveByDate.size > 0 && (
        <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          Amber days have approved leave. Enter the hours yourself; nothing is filled in.
        </p>
      )}

      {/* Hours grid: codes down, weekdays across */}
      <div className="card p-0">
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-sm">
            <thead>
              {/* Week band */}
              <tr className="bg-slate-50">
                <th className="sticky left-0 z-20 min-w-[16rem] border-b border-r border-slate-200 bg-slate-50 px-3 py-1.5 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Code
                </th>
                {weeks.map((w) => (
                  <th
                    key={w.label}
                    colSpan={w.days.length}
                    className="border-b border-l-2 border-slate-200 px-2 py-1.5 text-center text-xs font-semibold uppercase tracking-wide text-slate-400"
                  >
                    {w.label}
                  </th>
                ))}
              </tr>
              {/* Dates */}
              <tr className="bg-slate-50">
                <th className="sticky left-0 z-20 border-b border-r border-slate-200 bg-slate-50 px-3 py-2 text-left text-xs font-medium text-slate-400">
                  Hours / cap
                </th>
                {bDays.map((d) => {
                  const holiday = holidayNames.get(d);
                  const leave = leaveByDate.get(d) ?? [];
                  const flagged = !!holiday || leave.length > 0;
                  const title = [d, holiday, ...leave.map((l) => `Approved leave: ${leaveDayLabel(l)}`)]
                    .filter(Boolean)
                    .join(" — ");
                  return (
                    <th
                      key={d}
                      title={title}
                      className={`w-20 min-w-[5rem] border-b border-slate-200 px-1 py-2 text-center text-xs font-semibold ${
                        flagged ? "bg-amber-50 text-amber-800" : "text-slate-600"
                      } ${weekStarts.has(d) ? "border-l-2 border-l-slate-300" : ""}`}
                    >
                      <div>{dayLabel(d)}</div>
                      {holiday && (
                        <div className="mt-0.5 truncate text-[10px] font-normal leading-tight text-amber-700">
                          {holiday}
                        </div>
                      )}
                      {leave.map((l) => (
                        <div
                          key={l.category_id}
                          className="mt-0.5 truncate text-[10px] font-medium leading-tight text-amber-800"
                        >
                          {leaveDayLabel(l)}
                        </div>
                      ))}
                    </th>
                  );
                })}
              </tr>
            </thead>

            <tbody>
              {rows.map((row, ri) => {
                const showSection = ri === 0 || rows[ri - 1].kind !== row.kind;
                const total = rowTotal(row.key);
                const overCap = row.cap ? total > row.cap.cap_hours + EPS : false;
                return (
                  <Fragment key={row.key}>
                    {showSection && (
                      <tr>
                        <td
                          colSpan={1 + bDays.length}
                          className="border-y border-slate-200 bg-slate-50 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400"
                        >
                          {row.kind === "project" ? "Project codes" : "Charge codes"}
                        </td>
                      </tr>
                    )}
                    <tr className={overCap ? "bg-red-50" : undefined}>
                      <th
                        scope="row"
                        className={`sticky left-0 z-10 border-b border-r border-slate-200 px-3 py-1.5 text-left font-normal ${
                          overCap ? "bg-red-50" : "bg-white"
                        }`}
                      >
                        <div className="flex items-baseline justify-between gap-3">
                          <span className="truncate" title={row.label}>
                            {row.label}
                            {row.archived && (
                              <span className="ml-1 text-xs text-amber-700">(archived)</span>
                            )}
                          </span>
                          <span
                            className={`shrink-0 tabular-nums text-xs ${
                              overCap ? "font-semibold text-red-700" : "text-slate-500"
                            }`}
                          >
                            {total > 0 || row.cap ? total.toFixed(2) : ""}
                            {row.cap && (
                              <span className="text-slate-400"> / {row.cap.cap_hours.toFixed(2)}</span>
                            )}
                          </span>
                        </div>
                      </th>
                      {bDays.map((d, ci) => (
                        <td
                          key={d}
                          className={`border-b border-slate-100 p-0 ${
                            weekStarts.has(d) ? "border-l-2 border-l-slate-300" : ""
                          } ${
                            leaveCells.has(`${d}|${row.key}`)
                              ? "bg-amber-100"
                              : holidayNames.has(d) || leaveByDate.has(d)
                              ? "bg-amber-50/40"
                              : ""
                          }`}
                        >
                          <input
                            id={inputId(ri, ci)}
                            type="text"
                            inputMode="decimal"
                            autoComplete="off"
                            disabled={!editable}
                            aria-label={`${row.label} — ${d}`}
                            className="w-full border-0 bg-transparent px-1 py-1.5 text-center tabular-nums outline-none focus:bg-brand-50 focus:ring-2 focus:ring-inset focus:ring-brand-600 disabled:text-slate-500"
                            value={cellValue(d, row.key)}
                            onChange={(e) => setCell(d, row.key, e.target.value)}
                            onKeyDown={(e) => onCellKeyDown(e, ri, ci)}
                            onFocus={(e) => e.currentTarget.select()}
                          />
                        </td>
                      ))}
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>

            <tfoot>
              <tr className="bg-slate-50 font-semibold">
                <th className="sticky left-0 z-10 border-t border-r border-slate-200 bg-slate-50 px-3 py-2 text-left">
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-xs uppercase tracking-wide text-slate-500">Day total</span>
                    <span className={`tabular-nums ${complete ? "text-green-700" : "text-slate-700"}`}>
                      {workTotal.toFixed(2)}
                      <span className="font-normal text-slate-400"> / {requiredHours.toFixed(0)}</span>
                    </span>
                  </div>
                </th>
                {bDays.map((d) => {
                  const t = dayTotal(d);
                  const ok = Math.abs(t - 8) < EPS;
                  return (
                    <td
                      key={d}
                      className={`border-t border-slate-200 px-1 py-2 text-center tabular-nums ${
                        weekStarts.has(d) ? "border-l-2 border-l-slate-300" : ""
                      } ${ok ? "text-green-700" : t > 0 ? "text-red-700" : "text-slate-400"}`}
                    >
                      {t.toFixed(2)}
                    </td>
                  );
                })}
              </tr>
            </tfoot>
          </table>
        </div>

        <div className="space-y-1 px-4 py-3 text-xs text-slate-500">
          <p>
            Every business day must total exactly <strong>8.00</strong> hours. Weekends are not
            shown — hours cannot be recorded on them.
          </p>
          {loeCaps.length > 0 && (
            <p>
              Hours billed to a project code with a level-of-effort cap may not exceed that cap for
              the period (shown next to each code).
            </p>
          )}
        </div>
      </div>

      {/* Defensive: hours saved outside this period's business days. Should never appear. */}
      {strayDates.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
          <div className="font-semibold">Hours recorded outside this period&apos;s business days</div>
          <ul className="mt-1 list-inside list-disc">
            {strayDates.map((s) => (
              <li key={s.date}>
                {s.date} — {s.hours.toFixed(2)} hrs
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs text-amber-700">
            These are shown so nothing is hidden, but they are not counted above and will be removed
            the next time this timesheet is saved.
          </p>
        </div>
      )}

      {/* Notes: one per flagged project code, then one for all other work. */}
      {noteBoxes.map((b) => (
        <NoteBox
          key={b.code.id}
          title={codeNoteTitle(b.code.short_code)}
          hours={b.hours}
          required={b.hours > 0}
          hint={b.hours > 0 ? undefined : `Required once you enter ${b.code.short_code} hours.`}
          editable={editable}
          value={codeNotes[b.code.id] ?? ""}
          onChange={(v) => {
            setCodeNotes((prev) => ({ ...prev, [b.code.id]: v }));
            dirty.current = true;
          }}
        />
      ))}
      <NoteBox
        title={OTHER_NOTE_TITLE}
        hours={otherHours}
        required={otherHours > 0}
        editable={editable}
        value={employeeNote}
        onChange={(v) => {
          setEmployeeNote(v);
          dirty.current = true;
        }}
      />
    </div>
  );
}

function NoteBox({
  title,
  hours,
  required,
  hint,
  editable,
  value,
  onChange,
}: {
  title: string;
  hours: number;
  required: boolean;
  hint?: string;
  editable: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  return (
    <div className="card">
      <div className="flex items-center justify-between gap-3">
        <h2 className="font-semibold">
          {title} {editable && required && <span className="text-red-600">*</span>}
        </h2>
        <span className="whitespace-nowrap text-xs text-slate-400">
          {hours.toFixed(2)} hrs{editable && ` · ${value.length}/${NOTE_MAX}`}
        </span>
      </div>
      <textarea
        className="input mt-2"
        rows={4}
        maxLength={NOTE_MAX}
        disabled={!editable}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {editable && hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

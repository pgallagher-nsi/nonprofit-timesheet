// Server-side helpers for the payroll review sign-off. Read-only over
// timesheets: nothing here changes a timesheet. Rules live in payrollRules.ts.

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ApiError } from "@/lib/apiHelpers";
import { formatLong, todayISO } from "@/lib/dates";
import { getNoteCodes, getUserLoe } from "@/lib/timesheetService";
import {
  approvedAfterSignoff,
  isNotSubmitted,
  isPayrollReviewer,
  periodState,
  signoffBlockers,
} from "@/lib/payrollRules";
import {
  AppUser,
  PayPeriod,
  PayrollPeriodDetail,
  PayrollPeriodSummary,
  PayrollQuery,
  PayrollRow,
  PayrollSignoff,
  TimesheetStatus,
} from "@/types";

const round2 = (n: number) => Math.round(n * 100) / 100;

interface TimesheetLite {
  id: string;
  user_id: string;
  status: TimesheetStatus;
  reviewed_at: string | null;
  reviewed_by: string | null;
  employee_note: string | null;
  code_notes: Record<string, string> | null;
}

async function getPeriod(periodId: string): Promise<PayPeriod> {
  const { data, error } = await supabaseAdmin()
    .from("pay_periods")
    .select("*")
    .eq("id", periodId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ApiError(404, "Pay period not found.");
  return data as PayPeriod;
}

/** Sign-offs for the given periods, keyed by pay_period_id, with the signer's name. */
async function getSignoffs(periodIds: string[]): Promise<Map<string, PayrollSignoff>> {
  const map = new Map<string, PayrollSignoff>();
  if (!periodIds.length) return map;
  const { data, error } = await supabaseAdmin()
    .from("payroll_signoffs")
    .select("pay_period_id, signed_by, signed_at, comment, not_submitted, signer:users!signed_by(full_name)")
    .in("pay_period_id", periodIds);
  if (error) throw new Error(error.message);
  for (const r of data ?? []) {
    map.set(r.pay_period_id as string, {
      pay_period_id: r.pay_period_id as string,
      signed_by: r.signed_by as string,
      signed_by_name: (r.signer as unknown as { full_name: string } | null)?.full_name ?? "Unknown",
      signed_at: r.signed_at as string,
      comment: (r.comment as string | null) ?? null,
      not_submitted: (r.not_submitted as string[]) ?? [],
    });
  }
  return map;
}

async function getPeriodTimesheets(periodId: string): Promise<TimesheetLite[]> {
  const { data, error } = await supabaseAdmin()
    .from("timesheets")
    .select("id, user_id, status, reviewed_at, reviewed_by, employee_note, code_notes")
    .eq("pay_period_id", periodId);
  if (error) throw new Error(error.message);
  return (data ?? []) as TimesheetLite[];
}

/**
 * Employees on a period's page: every active user, plus anyone with a
 * timesheet in the period who has since been deactivated (still on payroll).
 */
async function getPeriodPeople(timesheets: TimesheetLite[]) {
  const { data, error } = await supabaseAdmin()
    .from("users")
    .select("id, full_name, is_active")
    .order("full_name");
  if (error) throw new Error(error.message);
  const withSheet = new Set(timesheets.map((t) => t.user_id));
  return (data ?? []).filter((u) => u.is_active || withSheet.has(u.id)) as {
    id: string;
    full_name: string;
    is_active: boolean;
  }[];
}

/** Pay periods of a year that have started, newest first, with their review state. */
export async function listPayrollPeriods(year: number): Promise<PayrollPeriodSummary[]> {
  const sb = supabaseAdmin();
  const today = todayISO();
  const { data: periods, error } = await sb
    .from("pay_periods")
    .select("*")
    .eq("year", year)
    .lte("start_date", today)
    .order("start_date", { ascending: false });
  if (error) throw new Error(error.message);
  const list = (periods ?? []) as PayPeriod[];
  if (!list.length) return [];

  const ids = list.map((p) => p.id);
  const [signoffs, ts] = await Promise.all([
    getSignoffs(ids),
    sb.from("timesheets").select("pay_period_id, status").in("pay_period_id", ids),
  ]);
  if (ts.error) throw new Error(ts.error.message);

  return list.map((period) => {
    const statuses = (ts.data ?? [])
      .filter((t) => t.pay_period_id === period.id)
      .map((t) => t.status as TimesheetStatus);
    const signoff = signoffs.get(period.id) ?? null;
    return {
      period,
      state: periodState(period, statuses, !!signoff, today),
      awaitingApproval: statuses.filter((s) => s === "submitted").length,
      signoff,
    };
  });
}

/** Total hours per timesheet and hours per project code, in two bulk queries. */
async function getHours(timesheetIds: string[]) {
  const total = new Map<string, number>();
  const byCode = new Map<string, Map<string, number>>();
  if (!timesheetIds.length) return { total, byCode };
  const sb = supabaseAdmin();
  const { data: entries, error } = await sb
    .from("timesheet_entries")
    .select("id, timesheet_id")
    .in("timesheet_id", timesheetIds);
  if (error) throw new Error(error.message);
  const tsOfEntry = new Map((entries ?? []).map((e) => [e.id as string, e.timesheet_id as string]));
  if (!tsOfEntry.size) return { total, byCode };
  const { data: items, error: itemErr } = await sb
    .from("timesheet_line_items")
    .select("entry_id, code_type, project_code_id, hours")
    .in("entry_id", [...tsOfEntry.keys()]);
  if (itemErr) throw new Error(itemErr.message);
  for (const it of items ?? []) {
    const tsId = tsOfEntry.get(it.entry_id as string);
    if (!tsId) continue;
    const h = Number(it.hours);
    total.set(tsId, (total.get(tsId) ?? 0) + h);
    if (it.code_type === "project" && it.project_code_id) {
      const m = byCode.get(tsId) ?? new Map<string, number>();
      m.set(it.project_code_id as string, (m.get(it.project_code_id as string) ?? 0) + h);
      byCode.set(tsId, m);
    }
  }
  return { total, byCode };
}

async function getQueries(timesheetIds: string[]): Promise<PayrollQuery[]> {
  if (!timesheetIds.length) return [];
  const { data, error } = await supabaseAdmin()
    .from("payroll_queries")
    .select("id, timesheet_id, created_at, note, author:users!created_by(full_name)")
    .in("timesheet_id", timesheetIds)
    .order("created_at");
  if (error) throw new Error(error.message);
  return (data ?? []).map((q) => ({
    id: q.id as string,
    timesheet_id: q.timesheet_id as string,
    created_by_name: (q.author as unknown as { full_name: string } | null)?.full_name ?? "Unknown",
    created_at: q.created_at as string,
    note: q.note as string,
  }));
}

/** Everything the period page shows, for a reviewer or an admin. */
export async function getPayrollPeriodDetail(
  periodId: string,
  viewer: AppUser
): Promise<PayrollPeriodDetail> {
  const period = await getPeriod(periodId);
  const timesheets = await getPeriodTimesheets(periodId);
  const ids = timesheets.map((t) => t.id);
  const [people, signoffs, hours, queries, noteCodes] = await Promise.all([
    getPeriodPeople(timesheets),
    getSignoffs([periodId]),
    getHours(ids),
    getQueries(ids),
    getNoteCodes(),
  ]);
  const signoff = signoffs.get(periodId) ?? null;
  const shortCodeOf = new Map(noteCodes.map((c) => [c.id, c.short_code]));

  // Approver names for approved timesheets.
  const approverIds = [...new Set(timesheets.map((t) => t.reviewed_by).filter(Boolean))] as string[];
  const approverName = new Map<string, string>();
  if (approverIds.length) {
    const { data, error } = await supabaseAdmin().from("users").select("id, full_name").in("id", approverIds);
    if (error) throw new Error(error.message);
    for (const u of data ?? []) approverName.set(u.id as string, u.full_name as string);
  }

  const loeByUser = new Map(
    await Promise.all(
      people.map(async (p) => [p.id, await getUserLoe(p.id, Number(period.required_hours))] as const)
    )
  );
  const sheetByUser = new Map(timesheets.map((t) => [t.user_id, t]));

  const rows: PayrollRow[] = people.map((p) => {
    const ts = sheetByUser.get(p.id) ?? null;
    const status = ts?.status ?? null;
    const codeHours = ts ? hours.byCode.get(ts.id) : undefined;
    const approved = status === "approved";
    return {
      user_id: p.id,
      full_name: p.full_name,
      is_active: p.is_active,
      timesheet_id: ts?.id ?? null,
      status,
      total_hours: round2(ts ? hours.total.get(ts.id) ?? 0 : 0),
      loe: (loeByUser.get(p.id) ?? []).map((c) => ({
        short_code: c.short_code,
        hours: round2(codeHours?.get(c.project_code_id) ?? 0),
        cap_hours: c.cap_hours,
      })),
      employee_note: ts?.employee_note ?? null,
      code_notes: Object.entries(ts?.code_notes ?? {})
        .filter(([, note]) => note?.trim())
        .map(([id, note]) => ({ short_code: shortCodeOf.get(id) ?? "Code", note })),
      approved_by_name: approved && ts?.reviewed_by ? approverName.get(ts.reviewed_by) ?? null : null,
      approved_at: approved ? ts?.reviewed_at ?? null : null,
      approved_after_signoff: ts ? approvedAfterSignoff(ts, signoff) : false,
      is_viewer: p.id === viewer.id,
      queries: ts ? queries.filter((q) => q.timesheet_id === ts.id) : [],
    };
  });

  const statuses = rows.map((r) => r.status);
  const today = todayISO();
  const blockers = signoff ? [] : signoffBlockers(period, statuses, today);
  return {
    period,
    state: periodState(period, statuses, !!signoff, today),
    blockers,
    signoff,
    rows,
    canSignOff: isPayrollReviewer(viewer) && !signoff && blockers.length === 0,
  };
}

/** Record the final sign-off. Rechecks the rules on the server. */
export async function signOffPeriod(periodId: string, viewer: AppUser, comment: string | null) {
  const detail = await getPayrollPeriodDetail(periodId, viewer);
  if (detail.signoff) throw new ApiError(409, "This pay period has already been signed off.");
  if (detail.blockers.length) throw new ApiError(409, detail.blockers.join(" "));
  const notSubmitted = detail.rows.filter((r) => isNotSubmitted(r.status)).map((r) => r.full_name);
  const { error } = await supabaseAdmin().from("payroll_signoffs").insert({
    pay_period_id: periodId,
    signed_by: viewer.id,
    comment,
    not_submitted: notSubmitted,
  });
  // 23505 = unique violation: someone else signed off first.
  if (error?.code === "23505") throw new ApiError(409, "This pay period has already been signed off. Refresh.");
  if (error) throw new Error(error.message);
}

/** Add a query note to a timesheet that belongs to the given period. */
export async function addPayrollQuery(periodId: string, timesheetId: string, viewer: AppUser, note: string) {
  const { data, error } = await supabaseAdmin()
    .from("timesheets")
    .select("id, pay_period_id")
    .eq("id", timesheetId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data || data.pay_period_id !== periodId) throw new ApiError(404, "Timesheet not found in this pay period.");
  const { error: insErr } = await supabaseAdmin()
    .from("payroll_queries")
    .insert({ timesheet_id: timesheetId, created_by: viewer.id, note });
  if (insErr) throw new Error(insErr.message);
}

/**
 * Export Metadata rows for the pay periods overlapping [from, to]: the review
 * status of each period, timesheets approved after sign-off, and every query.
 * Appended to the Metadata sheet only; Summary and Detail are unchanged.
 */
export async function payrollReviewMeta(from: string, to: string): Promise<[string, string][]> {
  const sb = supabaseAdmin();
  const { data: periods, error } = await sb
    .from("pay_periods")
    .select("*")
    .lte("start_date", to)
    .gte("end_date", from)
    .order("start_date");
  if (error) throw new Error(error.message);
  const list = (periods ?? []) as PayPeriod[];
  if (!list.length) return [];

  const ids = list.map((p) => p.id);
  const [signoffs, ts] = await Promise.all([
    getSignoffs(ids),
    sb
      .from("timesheets")
      .select("id, pay_period_id, status, reviewed_at, users!user_id(full_name)")
      .in("pay_period_id", ids),
  ]);
  if (ts.error) throw new Error(ts.error.message);
  const sheets = (ts.data ?? []).map((t) => ({
    id: t.id as string,
    pay_period_id: t.pay_period_id as string,
    status: t.status as TimesheetStatus,
    reviewed_at: (t.reviewed_at as string | null) ?? null,
    name: (t.users as unknown as { full_name: string } | null)?.full_name ?? "Unknown",
  }));
  const queries = await getQueries(sheets.map((s) => s.id));

  const label = (p: PayPeriod) => `${p.start_date.slice(0, 7)}-${p.period_label}`;
  const rows: [string, string][] = [];
  for (const p of list) {
    const s = signoffs.get(p.id);
    rows.push([
      `Payroll review ${label(p)}`,
      s
        ? `Reviewed for payroll by ${s.signed_by_name} on ${formatLong(s.signed_at.slice(0, 10))}`
        : "Not yet reviewed for payroll",
    ]);
    if (s?.not_submitted.length) {
      rows.push([`Not submitted at sign-off ${label(p)}`, s.not_submitted.join(", ")]);
    }
    const late = sheets.filter((t) => t.pay_period_id === p.id && approvedAfterSignoff(t, s ?? null));
    if (late.length) rows.push([`Approved after sign-off ${label(p)}`, late.map((t) => t.name).join(", ")]);
    for (const q of queries) {
      const sheet = sheets.find((t) => t.id === q.timesheet_id);
      if (sheet?.pay_period_id !== p.id) continue;
      rows.push([
        `Payroll query ${label(p)}: ${sheet.name}`,
        `${q.note} (${q.created_by_name}, ${formatLong(q.created_at.slice(0, 10))})`,
      ]);
    }
  }
  return rows;
}

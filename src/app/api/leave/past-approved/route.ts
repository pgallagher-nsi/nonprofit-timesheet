import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSupervisorMap } from "@/lib/approvals";
import { leaveToday } from "@/lib/leaveRules";
import { addDays, parseISO } from "@/lib/dates";

export const dynamic = "force-dynamic";

/** How far back the list goes when no `since` is given. Cancelling has no limit. */
const DEFAULT_DAYS_BACK = 90;

/** "16 – 30 Nov 2026" for a pay period. */
function periodName(start: string, end: string): string {
  const fmt = (iso: string, withYear: boolean) =>
    parseISO(iso).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "short",
      ...(withYear ? { year: "numeric" } : {}),
      timeZone: "UTC",
    });
  return `${fmt(start, false)} – ${fmt(end, true)}`;
}

/**
 * GET /api/leave/past-approved?since=YYYY-MM-DD — admins only.
 * Approved leave whose last day is before today (US Eastern), and
 * on or after `since` (default 90 days back), newest first, so an admin can
 * cancel it. Each row carries `warnings`: for every pay period the leave
 * overlaps, whether the employee's timesheet is approved and whether the period
 * is signed off for payroll. Warnings never block the cancellation.
 * Returns `{ requests, since }`.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const today = leaveToday();
    const param = req.nextUrl.searchParams.get("since");
    const since = param && /^\d{4}-\d{2}-\d{2}$/.test(param) ? param : addDays(today, -DEFAULT_DAYS_BACK);
    const sb = supabaseAdmin();

    const [leave, supervisors] = await Promise.all([
      sb
        .from("leave_requests")
        .select(
          "*, time_categories(name), users!user_id(full_name, email), reviewer:users!reviewed_by(full_name), checker:users!balance_checked_by(full_name)"
        )
        .eq("status", "approved")
        .lt("end_date", today)
        .gte("end_date", since)
        .order("end_date", { ascending: false }),
      getSupervisorMap(),
    ]);
    if (leave.error) throw new Error(leave.error.message);
    const rows = leave.data ?? [];

    // Pay periods overlapping any of the rows, then each employee's timesheet
    // status in them and the periods' payroll sign-offs.
    type Period = { id: string; start_date: string; end_date: string };
    let periods: Period[] = [];
    const tsStatus = new Map<string, string>(); // `${user_id}|${pay_period_id}` -> status
    const signedOff = new Set<string>();
    if (rows.length) {
      const minStart = rows.reduce((m, r) => (r.start_date < m ? r.start_date : m), rows[0].start_date as string);
      const maxEnd = rows.reduce((m, r) => (r.end_date > m ? r.end_date : m), rows[0].end_date as string);
      const pp = await sb
        .from("pay_periods")
        .select("id, start_date, end_date")
        .lte("start_date", maxEnd)
        .gte("end_date", minStart);
      if (pp.error) throw new Error(pp.error.message);
      periods = (pp.data ?? []) as Period[];

      const periodIds = periods.map((p) => p.id);
      const userIds = Array.from(new Set(rows.map((r) => r.user_id as string)));
      if (periodIds.length) {
        const [ts, so] = await Promise.all([
          sb.from("timesheets").select("user_id, pay_period_id, status").in("pay_period_id", periodIds).in("user_id", userIds),
          sb.from("payroll_signoffs").select("pay_period_id").in("pay_period_id", periodIds),
        ]);
        if (ts.error) throw new Error(ts.error.message);
        if (so.error) throw new Error(so.error.message);
        for (const t of ts.data ?? []) tsStatus.set(`${t.user_id}|${t.pay_period_id}`, t.status as string);
        for (const s of so.data ?? []) signedOff.add(s.pay_period_id as string);
      }
    }

    const requests = rows.map((r) => {
      const warnings: string[] = [];
      for (const p of periods) {
        if (p.start_date > r.end_date || p.end_date < r.start_date) continue;
        const name = periodName(p.start_date, p.end_date);
        if (tsStatus.get(`${r.user_id}|${p.id}`) === "approved") warnings.push(`Timesheet for ${name} is approved.`);
        if (signedOff.has(p.id)) warnings.push(`${name} is signed off for payroll.`);
      }
      return { ...r, supervisor: supervisors.get(r.user_id) ?? null, warnings };
    });

    return NextResponse.json({ requests, since });
  } catch (err) {
    return handleError(err);
  }
}

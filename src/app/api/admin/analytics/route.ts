import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError } from "@/lib/apiHelpers";
import { fetchReportRows } from "@/lib/reporting";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { displayStatus } from "@/lib/timesheetStatus";
import { TimesheetStatus } from "@/types";

export const dynamic = "force-dynamic";

function csvParam(req: NextRequest, name: string): string[] | undefined {
  const v = req.nextUrl.searchParams.get(name);
  return v ? v.split(",").filter(Boolean) : undefined;
}

/**
 * GET /api/admin/analytics?from&to&employees&codes&cats
 * Aggregations for the analytics dashboard. Hours come from submitted
 * and approved timesheets.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const from = req.nextUrl.searchParams.get("from") ?? undefined;
    const to = req.nextUrl.searchParams.get("to") ?? undefined;

    const rows = await fetchReportRows({
      from,
      to,
      employeeIds: csvParam(req, "employees"),
      projectCodeIds: csvParam(req, "codes"),
      timeCategoryIds: csvParam(req, "cats"),
    });

    const sum = (map: Map<string, number>, key: string, hours: number) =>
      map.set(key, (map.get(key) ?? 0) + hours);

    const byProject = new Map<string, number>();
    const byEmployee = new Map<string, number>();
    const byCategory = new Map<string, number>();
    // utilization: employee+period -> {project, category}
    const util = new Map<string, { employee: string; period: string; project: number; category: number }>();
    // monthly trend: month -> project -> hours
    const trend = new Map<string, Map<string, number>>();

    for (const r of rows) {
      sum(byEmployee, r.employee, r.hours);
      if (r.code_type === "project") {
        sum(byProject, r.code_name, r.hours);
        const month = r.date.slice(0, 7);
        if (!trend.has(month)) trend.set(month, new Map());
        sum(trend.get(month)!, r.code_name, r.hours);
      } else {
        sum(byCategory, r.code_name, r.hours);
      }
      const uKey = `${r.employee}|${r.period}`;
      if (!util.has(uKey)) util.set(uKey, { employee: r.employee, period: r.period, project: 0, category: 0 });
      const u = util.get(uKey)!;
      if (r.code_type === "project") u.project += r.hours;
      else u.category += r.hours;
    }

    // Status summary per period — counts every timesheet regardless of status.
    let statusQ = supabaseAdmin()
      .from("timesheets")
      .select("status, reviewer_comment, pay_periods!inner(start_date, end_date, period_label)");
    if (from) statusQ = statusQ.gte("pay_periods.end_date", from);
    if (to) statusQ = statusQ.lte("pay_periods.start_date", to);
    const { data: statusRows, error: sErr } = await statusQ;
    if (sErr) throw new Error(sErr.message);

    const statusByPeriod = new Map<string, Record<string, number>>();
    for (const t of statusRows ?? []) {
      const p = t.pay_periods as unknown as { start_date: string; period_label: string };
      const key = `${p.start_date.slice(0, 7)}-${p.period_label}`;
      if (!statusByPeriod.has(key)) {
        statusByPeriod.set(key, { draft: 0, submitted: 0, approved: 0, rejected: 0 });
      }
      // Rejected = draft still carrying the rejection reason (see displayStatus).
      const s = displayStatus(t as { status: TimesheetStatus; reviewer_comment: string | null });
      statusByPeriod.get(key)![s] = (statusByPeriod.get(key)![s] ?? 0) + 1;
    }

    const toArr = (m: Map<string, number>) =>
      [...m.entries()].map(([name, hours]) => ({ name, hours: Math.round(hours * 100) / 100 }))
        .sort((a, b) => b.hours - a.hours);

    const projectNames = [...byProject.keys()];
    const trendData = [...trend.entries()]
      .sort((a, b) => a[0].localeCompare(b[0]))
      .map(([month, m]) => {
        const row: Record<string, string | number> = { month };
        for (const p of projectNames) row[p] = Math.round((m.get(p) ?? 0) * 100) / 100;
        return row;
      });

    return NextResponse.json({
      byProject: toArr(byProject),
      byEmployee: toArr(byEmployee),
      byCategory: toArr(byCategory),
      utilization: [...util.values()]
        .map((u) => ({
          ...u,
          total: u.project + u.category,
          pct_project: u.project + u.category > 0 ? Math.round((u.project / (u.project + u.category)) * 1000) / 10 : 0,
        }))
        .sort((a, b) => a.employee.localeCompare(b.employee) || a.period.localeCompare(b.period)),
      statusByPeriod: [...statusByPeriod.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([period, counts]) => ({ period, ...counts })),
      trend: { projects: projectNames, data: trendData },
      totalHours: Math.round(rows.reduce((s, r) => s + r.hours, 0) * 100) / 100,
    });
  } catch (err) {
    return handleError(err);
  }
}

// Approved leave shown on a timesheet (pure functions, no database), shared by
// the timesheet service. Leave is a hint only; nothing is ever filled in.

import { businessDays } from "@/lib/dates";
import { DayEntry, LeaveDay, LeaveMismatch, PayPeriod } from "@/types";

/** An approved leave request, as read for one timesheet. */
export interface ApprovedLeaveRequest {
  start_date: string;
  end_date: string;
  hours_per_day: number;
  time_category_id: string;
  category: string;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * One entry per weekday of approved leave inside the pay period. Leave crossing
 * the period edge counts only its days inside the period. A federal holiday
 * inside the leave is listed with 0 hours (the Leave page never counts it).
 */
export function leaveDaysInPeriod(
  requests: ApprovedLeaveRequest[],
  holidayDates: Set<string>,
  period: Pick<PayPeriod, "start_date" | "end_date">
): LeaveDay[] {
  const days: LeaveDay[] = [];
  for (const r of requests) {
    const start = r.start_date > period.start_date ? r.start_date : period.start_date;
    const end = r.end_date < period.end_date ? r.end_date : period.end_date;
    if (start > end) continue;
    for (const date of businessDays(start, end)) {
      const holiday = holidayDates.has(date);
      days.push({
        date,
        category_id: r.time_category_id,
        category: r.category,
        hours: holiday ? 0 : round2(Number(r.hours_per_day)),
        holiday,
      });
    }
  }
  return days.sort((a, b) => a.date.localeCompare(b.date) || a.category.localeCompare(b.category));
}

/**
 * Per leave category, approved hours vs hours on the timesheet, for the
 * categories that differ (exact to two decimals). Warns both ways, except that
 * extra Sick hours with no approved Sick leave are not flagged (unplanned
 * sickness); missing approved Sick leave still is.
 */
export function leaveMismatches(
  leaveDays: LeaveDay[],
  entries: DayEntry[],
  leaveCategoryNames: string[]
): LeaveMismatch[] {
  const byCat = new Map<string, LeaveMismatch>();
  const get = (id: string, name: string) => {
    let m = byCat.get(id);
    if (!m) {
      m = { category_id: id, category: name, approvedHours: 0, recordedHours: 0 };
      byCat.set(id, m);
    }
    return m;
  };

  for (const d of leaveDays) get(d.category_id, d.category).approvedHours += d.hours;
  for (const e of entries) {
    for (const it of e.items) {
      if (it.code_type !== "category" || !it.time_category_id) continue;
      if (!leaveCategoryNames.includes(it.code_name ?? "")) continue;
      get(it.time_category_id, it.code_name!).recordedHours += Number(it.hours);
    }
  }

  const out: LeaveMismatch[] = [];
  for (const m of byCat.values()) {
    m.approvedHours = round2(m.approvedHours);
    m.recordedHours = round2(m.recordedHours);
    if (m.approvedHours === m.recordedHours) continue;
    if (m.category === "Sick" && m.recordedHours > m.approvedHours) continue;
    out.push(m);
  }
  return out.sort(
    (a, b) => leaveCategoryNames.indexOf(a.category) - leaveCategoryNames.indexOf(b.category)
  );
}

/** Short label for one leave day, e.g. "Vacation 8h" or "Vacation 4.5h". */
export function leaveDayLabel(d: LeaveDay): string {
  return d.holiday ? `${d.category}, holiday: not counted` : `${d.category} ${d.hours}h`;
}

/** Leave charge codes that should not be logged on a federal holiday (Holiday is used instead). */
export const HOLIDAY_CHECK_LEAVE_NAMES = ["Vacation", "Sick", "Personal Days", "Other Leave"];

/**
 * Leave hours logged on a federal holiday, e.g. Vacation on Thanksgiving where
 * Holiday was meant. Used for a NON-blocking "Did you
 * mean Holiday?" question at submit. `cells` are the grid's hours by date and
 * charge code name; `holidays` maps date -> holiday name.
 */
export function leaveOnHolidays(
  cells: { date: string; codeName: string; hours: number }[],
  holidays: Map<string, string>,
  leaveNames: string[] = HOLIDAY_CHECK_LEAVE_NAMES
): { date: string; holiday: string; codeName: string; hours: number }[] {
  return cells
    .filter((c) => c.hours > 0 && holidays.has(c.date) && leaveNames.includes(c.codeName))
    .map((c) => ({ date: c.date, holiday: holidays.get(c.date)!, codeName: c.codeName, hours: c.hours }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.codeName.localeCompare(b.codeName));
}

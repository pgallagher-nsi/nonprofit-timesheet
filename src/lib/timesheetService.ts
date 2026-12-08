import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { businessDays } from "@/lib/dates";
import { ApiError } from "@/lib/apiHelpers";
import { ApprovedLeaveRequest, leaveDaysInPeriod, leaveMismatches } from "@/lib/leaveFlags";
import { LEAVE_CATEGORY_NAMES } from "@/lib/leaveService";
import { DayEntry, LoeCap, NoteCode, PayPeriod, Timesheet, TimesheetDetail } from "@/types";

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Level-of-Effort caps for a user, resolved to hours for a given period's
 * required hours. cap_hours uses an exact-decimal percentage (no rounding).
 */
export async function getUserLoe(userId: string, requiredHours: number): Promise<LoeCap[]> {
  const { data, error } = await supabaseAdmin()
    .from("project_loe")
    .select("project_code_id, max_percent, project_codes(name, short_code)")
    .eq("user_id", userId);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => {
    const pc = r.project_codes as unknown as { name: string; short_code: string } | null;
    return {
      project_code_id: r.project_code_id as string,
      code_name: pc?.name ?? "Unknown project",
      short_code: pc?.short_code ?? "",
      max_percent: Number(r.max_percent),
      cap_hours: round2((Number(requiredHours) * Number(r.max_percent)) / 100),
    };
  });
}

export async function getTimesheetWithPeriod(id: string) {
  const { data, error } = await supabaseAdmin()
    .from("timesheets")
    .select("*, pay_periods(*), users!user_id(full_name, email)")
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new ApiError(404, "Timesheet not found.");
  const { pay_periods, ...timesheet } = data;
  return { timesheet: timesheet as Timesheet & { users?: { full_name: string; email: string } }, period: pay_periods as PayPeriod };
}

export async function getPeriodHolidays(period: PayPeriod) {
  const { data, error } = await supabaseAdmin()
    .from("federal_holidays")
    .select("date, name")
    .gte("date", period.start_date)
    .lte("date", period.end_date);
  if (error) throw new Error(error.message);
  return (data ?? []) as { date: string; name: string }[];
}

export async function loadEntries(timesheetId: string): Promise<DayEntry[]> {
  const sb = supabaseAdmin();
  const { data: entries, error } = await sb
    .from("timesheet_entries")
    .select("id, entry_date")
    .eq("timesheet_id", timesheetId)
    .order("entry_date");
  if (error) throw new Error(error.message);
  if (!entries?.length) return [];

  // The code name is embedded so the editor can label archived codes too
  // (/api/options returns active codes only).
  const { data: items, error: itemErr } = await sb
    .from("timesheet_line_items")
    .select("*, project_codes(name, short_code), time_categories(name)")
    .in("entry_id", entries.map((e) => e.id));
  if (itemErr) throw new Error(itemErr.message);

  return entries.map((e) => ({
    entry_date: e.entry_date as string,
    items: (items ?? [])
      .filter((i) => i.entry_id === e.id)
      .map((i) => {
        const pc = i.project_codes as unknown as { name: string; short_code: string } | null;
        const tc = i.time_categories as unknown as { name: string } | null;
        return {
          id: i.id,
          code_type: i.code_type,
          project_code_id: i.project_code_id,
          time_category_id: i.time_category_id,
          hours: Number(i.hours),
          code_name: pc?.name ?? tc?.name ?? undefined,
          short_code: pc?.short_code ?? undefined,
        };
      }),
  }));
}

/** Every project code flagged "requires its own note", active or archived. */
export async function getNoteCodes(): Promise<NoteCode[]> {
  const { data, error } = await supabaseAdmin()
    .from("project_codes")
    .select("id, name, short_code")
    .eq("requires_own_note", true)
    .order("short_code");
  if (error) throw new Error(error.message);
  return (data ?? []) as NoteCode[];
}

/**
 * The user's fully approved leave overlapping the period (read live, so leave
 * cancelled later drops off). Shown on the timesheet as a hint only.
 */
export async function getApprovedLeave(userId: string, period: PayPeriod): Promise<ApprovedLeaveRequest[]> {
  const { data, error } = await supabaseAdmin()
    .from("leave_requests")
    .select("start_date, end_date, hours_per_day, time_category_id, time_categories(name)")
    .eq("user_id", userId)
    .eq("status", "approved")
    .lte("start_date", period.end_date)
    .gte("end_date", period.start_date);
  if (error) throw new Error(error.message);
  return (data ?? []).map((r) => ({
    start_date: r.start_date as string,
    end_date: r.end_date as string,
    hours_per_day: Number(r.hours_per_day),
    time_category_id: r.time_category_id as string,
    category: (r.time_categories as unknown as { name: string } | null)?.name ?? "Leave",
  }));
}

export async function getTimesheetDetail(id: string): Promise<TimesheetDetail> {
  const { timesheet, period } = await getTimesheetWithPeriod(id);
  const [entries, holidays, loe, noteCodes, leave] = await Promise.all([
    loadEntries(id),
    getPeriodHolidays(period),
    getUserLoe(timesheet.user_id, Number(period.required_hours)),
    getNoteCodes(),
    getApprovedLeave(timesheet.user_id, period),
  ]);
  const approvedLeave = leaveDaysInPeriod(leave, new Set(holidays.map((h) => h.date)), period);
  const mismatches = leaveMismatches(approvedLeave, entries, LEAVE_CATEGORY_NAMES);
  return { timesheet, period, entries, holidays, loe, noteCodes, approvedLeave, leaveMismatches: mismatches };
}

/**
 * Replace all entries on a draft timesheet with the supplied set. Only
 * weekday (Mon–Fri) dates within the period are persisted; weekend and
 * out-of-range dates are ignored. Federal holidays are ordinary weekdays
 * here — the employee enters them like any other day (the UI flags them).
 */
export async function replaceEntries(timesheetId: string, period: PayPeriod, entries: DayEntry[]) {
  const sb = supabaseAdmin();

  const { error: delErr } = await sb
    .from("timesheet_entries")
    .delete()
    .eq("timesheet_id", timesheetId);
  if (delErr) throw new Error(delErr.message);

  const validDays = new Set(businessDays(period.start_date, period.end_date));

  for (const e of entries) {
    if (!validDays.has(e.entry_date)) continue; // ignore weekends / out-of-range
    const items = e.items.filter(
      (i) => Number(i.hours) > 0 && (i.project_code_id || i.time_category_id)
    );
    if (!items.length) continue;
    const { data: entry, error: entErr } = await sb
      .from("timesheet_entries")
      .insert({ timesheet_id: timesheetId, entry_date: e.entry_date })
      .select("id")
      .single();
    if (entErr) throw new Error(entErr.message);
    const { error: liErr } = await sb.from("timesheet_line_items").insert(
      items.map((i) => ({
        entry_id: entry.id,
        code_type: i.code_type,
        project_code_id: i.code_type === "project" ? i.project_code_id : null,
        time_category_id: i.code_type === "category" ? i.time_category_id : null,
        hours: Number(i.hours),
      }))
    );
    if (liErr) throw new Error(liErr.message);
  }
}

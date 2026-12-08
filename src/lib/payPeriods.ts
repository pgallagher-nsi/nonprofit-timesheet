import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { businessDays, periodBounds } from "@/lib/dates";
import { PayPeriod } from "@/types";

export async function getHolidaySet(year: number): Promise<Set<string>> {
  const { data, error } = await supabaseAdmin()
    .from("federal_holidays")
    .select("date")
    .eq("year", year);
  if (error) throw new Error(error.message);
  return new Set((data ?? []).map((h) => h.date as string));
}

/**
 * Ensure the 24 pay periods for a year exist (two per month: A = 1–15,
 * B = 16–end of month). Required hours = business days (Mon–Fri) x 8;
 * federal holidays are NOT excluded — they are paid days the employee
 * logs themselves (flagged in the UI). Periods that already carry a
 * submitted or approved timesheet are left untouched; the rest are
 * recomputed so a changed holiday calendar (or this rule) takes effect.
 */
export async function ensurePayPeriods(year: number): Promise<PayPeriod[]> {
  const sb = supabaseAdmin();

  const { data: existing, error } = await sb
    .from("pay_periods")
    .select("*")
    .eq("year", year);
  if (error) throw new Error(error.message);
  const byStart = new Map((existing ?? []).map((p) => [p.start_date as string, p]));

  // Periods with a locked (submitted/approved) timesheet must not have their
  // required hours recomputed underneath the record.
  const { data: usedRows } = await sb
    .from("timesheets")
    .select("pay_period_id")
    .in("pay_period_id", (existing ?? []).map((p) => p.id))
    .in("status", ["submitted", "approved"]);
  const usedIds = new Set((usedRows ?? []).map((r) => r.pay_period_id as string));

  for (let month = 1; month <= 12; month++) {
    for (const label of ["A", "B"] as const) {
      const { start, end } = periodBounds(year, month, label);
      const bd = businessDays(start, end).length;
      const row = {
        year,
        period_label: label,
        start_date: start,
        end_date: end,
        business_days: bd,
        required_hours: bd * 8,
      };
      const found = byStart.get(start);
      if (!found) {
        const { error: insErr } = await sb.from("pay_periods").insert(row);
        if (insErr) throw new Error(insErr.message);
      } else if (!usedIds.has(found.id) && found.business_days !== bd) {
        const { error: updErr } = await sb
          .from("pay_periods")
          .update({ business_days: bd, required_hours: bd * 8 })
          .eq("id", found.id);
        if (updErr) throw new Error(updErr.message);
      }
    }
  }

  const { data: all, error: selErr } = await sb
    .from("pay_periods")
    .select("*")
    .eq("year", year)
    .order("start_date");
  if (selErr) throw new Error(selErr.message);
  return all as PayPeriod[];
}

export function periodDisplay(p: PayPeriod): string {
  const month = new Date(p.start_date + "T00:00:00Z").toLocaleDateString("en-US", {
    month: "long",
    timeZone: "UTC",
  });
  return `${month} ${p.year} — Period ${p.period_label} (${p.start_date} to ${p.end_date})`;
}

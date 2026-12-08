import { DayEntry } from "@/types";

const EPS = 0.001;

/** A resolved Level-of-Effort ceiling for one project code in this period. */
export interface LoeCapInput {
  projectCodeId: string;
  codeName: string;
  capHours: number;
  percent: number;
}

export interface ValidationResult {
  ok: boolean;
  errors: string[];
  /** total hours across business days (Mon–Fri, holidays included) */
  workTotal: number;
  /** per-date totals across all line items */
  dayTotals: Record<string, number>;
}

/**
 * 2 CFR 200.430 hard constraints:
 *  - every business day (Mon–Fri, federal holidays included) must total
 *    exactly 8.0 hours
 *  - period total across business days must equal required hours exactly
 *
 * Federal holidays are ordinary required days here; the UI flags them so the
 * employee remembers to log the time (typically under the Holiday category).
 *
 * Level of Effort (LOE): when caps are supplied, the total hours charged to a
 * capped project code across the whole period may not exceed its ceiling
 * (hard block). Billing under the cap is always allowed.
 */
export function validateTimesheet(
  entries: DayEntry[],
  businessDayList: string[],
  requiredHours: number,
  loeCaps: LoeCapInput[] = []
): ValidationResult {
  const errors: string[] = [];
  const dayTotals: Record<string, number> = {};
  const businessSet = new Set(businessDayList);
  const projectTotals: Record<string, number> = {};

  for (const e of entries) {
    let total = 0;
    for (const it of e.items) {
      const h = Number(it.hours);
      if (!isFinite(h) || h <= 0) {
        errors.push(`${e.entry_date}: each line item must have hours greater than 0.`);
        continue;
      }
      if (it.code_type === "project" && !it.project_code_id) {
        errors.push(`${e.entry_date}: a line item is missing its project code.`);
      }
      if (it.code_type === "category" && !it.time_category_id) {
        errors.push(`${e.entry_date}: a line item is missing its charge code.`);
      }
      if (it.code_type === "project" && it.project_code_id) {
        projectTotals[it.project_code_id] = (projectTotals[it.project_code_id] ?? 0) + h;
      }
      total += h;
    }
    dayTotals[e.entry_date] = Math.round(total * 100) / 100;

    if (!businessSet.has(e.entry_date) && e.items.length > 0) {
      errors.push(`${e.entry_date}: time may only be entered on business days (Mon–Fri).`);
    }
  }

  let workTotal = 0;
  for (const d of businessDayList) {
    const t = dayTotals[d] ?? 0;
    workTotal += t;
    if (Math.abs(t - 8) > EPS) {
      errors.push(`${d}: hours total ${t.toFixed(2)} — each business day must total exactly 8.00.`);
    }
  }
  workTotal = Math.round(workTotal * 100) / 100;

  if (Math.abs(workTotal - requiredHours) > EPS) {
    errors.push(
      `Period total is ${workTotal.toFixed(2)} hrs but must equal exactly ${requiredHours.toFixed(
        2
      )} hrs (100% of paid time, per 2 CFR 200.430).`
    );
  }

  // Level of Effort: hours charged to a capped project code may not exceed the
  // ceiling for the period (exact-decimal comparison).
  for (const cap of loeCaps) {
    const used = Math.round((projectTotals[cap.projectCodeId] ?? 0) * 100) / 100;
    if (used > cap.capHours + EPS) {
      errors.push(
        `${cap.codeName}: ${used.toFixed(2)} hrs exceeds the ${cap.percent}% Level-of-Effort cap of ${cap.capHours.toFixed(
          2
        )} hrs for this period.`
      );
    }
  }

  return { ok: errors.length === 0, errors, workTotal, dayTotals };
}

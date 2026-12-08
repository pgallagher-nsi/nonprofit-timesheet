// Date helpers. All dates are handled as "YYYY-MM-DD" strings and
// interpreted in UTC to avoid timezone drift between server and client.

export function parseISO(iso: string): Date {
  return new Date(iso + "T00:00:00Z");
}

export function toISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function addDays(iso: string, days: number): string {
  const d = parseISO(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISO(d);
}

export function isWeekday(iso: string): boolean {
  const dow = parseISO(iso).getUTCDay();
  return dow >= 1 && dow <= 5;
}

export function dayName(iso: string): string {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][parseISO(iso).getUTCDay()];
}

export function formatLong(iso: string): string {
  return parseISO(iso).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function lastDayOfMonth(year: number, month: number): number {
  // month is 1-12
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function datesInRange(startIso: string, endIso: string): string[] {
  const out: string[] = [];
  let cur = startIso;
  while (cur <= endIso) {
    out.push(cur);
    cur = addDays(cur, 1);
  }
  return out;
}

/** Pay period bounds: A = 1st–15th, B = 16th–last day of month. */
export function periodBounds(year: number, month: number, label: "A" | "B") {
  const mm = String(month).padStart(2, "0");
  if (label === "A") {
    return { start: `${year}-${mm}-01`, end: `${year}-${mm}-15` };
  }
  return {
    start: `${year}-${mm}-16`,
    end: `${year}-${mm}-${String(lastDayOfMonth(year, month)).padStart(2, "0")}`,
  };
}

/**
 * Business days = Monday–Friday within the range. Federal holidays are
 * INCLUDED: they are paid days that count toward required hours and are
 * merely flagged in the UI (the employee logs them, typically as Holiday).
 * Required hours = business days x 8.
 */
export function businessDays(startIso: string, endIso: string): string[] {
  return datesInRange(startIso, endIso).filter((d) => isWeekday(d));
}

/** Weekday federal holidays within a range (flagged in the UI as a reminder). */
export function holidayWeekdays(startIso: string, endIso: string, holidaySet: Set<string>): string[] {
  return datesInRange(startIso, endIso).filter((d) => isWeekday(d) && holidaySet.has(d));
}

export function todayISO(): string {
  return toISO(new Date());
}

/** A pay period is open for submission only once its last day has arrived. */
export function periodHasEnded(endIso: string): boolean {
  return todayISO() >= endIso;
}

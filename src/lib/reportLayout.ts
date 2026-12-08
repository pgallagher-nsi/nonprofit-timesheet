// Export layout builders (pure functions, no database), used by
// buildReportModel in reporting.ts.
// They shape the same line items two more ways for the export:
//   - detail groups: one group per employee + pay period (the PDF Detail page);
//   - notes table: each timesheet note once (PDF Notes section, Excel Notes sheet).

/** Fields of a report line item that the layout needs (a subset of ReportRow). */
export interface LayoutRow {
  employee: string;
  email: string;
  date: string;
  period: string;
  status: string;
  code_type: "project" | "category";
  code_name: string;
  short_code: string;
  funder: string;
  hours: number;
  notes: string;
  /** Which note this row carries: the flagged code's short code, or OTHER_WORK. */
  note_about: string;
}

export const OTHER_WORK = "Other work";

export interface ReportTableLike {
  columns: string[];
  rows: (string | number)[][];
}

export interface DetailGroup {
  employee: string;
  email: string;
  period: string;
  status: string;
  totalHours: number;
  rows: (string | number)[][];
}

/** Columns of the PDF Detail table once Employee, Email, Period, Status and Notes move out. */
export const GROUPED_DETAIL_COLUMNS = ["Date", "Type", "Code / Charge Code", "Short Code", "Funder", "Hours"];

export const NOTES_COLUMNS = ["Employee", "Pay Period", "Note about", "Hours", "Note"];

const round2 = (n: number) => Math.round(n * 100) / 100;

/** "approved" -> "Approved". */
const titleCase = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

const byEmployeeThenPeriod = (a: { employee: string; period: string }, b: { employee: string; period: string }) =>
  a.employee.localeCompare(b.employee) || a.period.localeCompare(b.period);

/**
 * Detail line items grouped by employee and pay period (one timesheet each),
 * ordered by employee then period; rows within a group in date order.
 */
export function buildDetailGroups(rows: LayoutRow[]): DetailGroup[] {
  const groups = new Map<string, DetailGroup & { items: LayoutRow[] }>();
  for (const r of rows) {
    const key = `${r.employee}\u0000${r.email}\u0000${r.period}`;
    let g = groups.get(key);
    if (!g) {
      g = { employee: r.employee, email: r.email, period: r.period, status: titleCase(r.status), totalHours: 0, rows: [], items: [] };
      groups.set(key, g);
    }
    g.items.push(r);
    g.totalHours += r.hours;
  }
  return [...groups.values()].sort(byEmployeeThenPeriod).map(({ items, ...g }) => ({
    ...g,
    totalHours: round2(g.totalHours),
    rows: [...items]
      .sort((a, b) => a.date.localeCompare(b.date))
      .map((r) => [
        r.date,
        r.code_type === "project" ? "Project Code" : "Charge Code",
        r.code_name,
        r.short_code,
        r.funder,
        r.hours,
      ]),
  }));
}

/**
 * Each note once: one row per employee + pay period + note, with the hours that
 * note covers (in range and filters). Empty notes are left out. Order:
 * employee, pay period, code notes A to Z, then "Other work" last.
 */
export function buildNotesTable(rows: LayoutRow[]): ReportTableLike {
  const notes = new Map<string, { employee: string; period: string; about: string; hours: number; note: string }>();
  for (const r of rows) {
    const note = r.notes?.trim();
    if (!note) continue;
    const key = `${r.employee}\u0000${r.email}\u0000${r.period}\u0000${r.note_about}`;
    const n = notes.get(key);
    if (n) n.hours += r.hours;
    else notes.set(key, { employee: r.employee, period: r.period, about: r.note_about, hours: r.hours, note });
  }
  const aboutOrder = (a: string, b: string) =>
    a === b ? 0 : a === OTHER_WORK ? 1 : b === OTHER_WORK ? -1 : a.localeCompare(b);
  const sorted = [...notes.values()].sort((a, b) => byEmployeeThenPeriod(a, b) || aboutOrder(a.about, b.about));
  return {
    columns: NOTES_COLUMNS,
    rows: sorted.map((n) => [n.employee, n.period, n.about, round2(n.hours), n.note]),
  };
}

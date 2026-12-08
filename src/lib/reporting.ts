import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { ORG_NAME } from "@/lib/org";
import { buildDetailGroups, buildNotesTable, DetailGroup, OTHER_WORK } from "@/lib/reportLayout";

export interface ReportFilters {
  from?: string; // YYYY-MM-DD
  to?: string;
  employeeIds?: string[];
  projectCodeIds?: string[];
  timeCategoryIds?: string[];
  statuses?: string[]; // timesheet statuses to include
}

export interface ReportRow {
  employee: string;
  email: string;
  user_id: string;
  date: string;
  period: string;
  status: string;
  code_type: "project" | "category";
  code_name: string;
  short_code: string;
  funder: string;
  project_code_id: string | null;
  hours: number;
  notes: string;
  /** Which note `notes` is: the flagged code's short code, or "Other work". */
  note_about: string;
}

function chunk<T>(arr: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

/**
 * Flat line-item rows used by both the analytics dashboard and the
 * Excel export. Queries stepwise (timesheets -> entries -> items) to
 * keep filtering simple and predictable.
 */
export async function fetchReportRows(f: ReportFilters): Promise<ReportRow[]> {
  const sb = supabaseAdmin();
  const statuses = f.statuses?.length ? f.statuses : ["submitted", "approved"];

  let tsQuery = sb
    .from("timesheets")
    .select("id, status, user_id, employee_note, code_notes, users!user_id(full_name, email), pay_periods(year, period_label, start_date)")
    .in("status", statuses);
  if (f.employeeIds?.length) tsQuery = tsQuery.in("user_id", f.employeeIds);
  const { data: sheets, error: tsErr } = await tsQuery;
  if (tsErr) throw new Error(tsErr.message);
  if (!sheets?.length) return [];

  const sheetById = new Map(sheets.map((s) => [s.id as string, s]));

  const entryRows: { id: string; entry_date: string; timesheet_id: string }[] = [];
  for (const ids of chunk(sheets.map((s) => s.id as string), 100)) {
    let q = sb.from("timesheet_entries").select("id, entry_date, timesheet_id").in("timesheet_id", ids);
    if (f.from) q = q.gte("entry_date", f.from);
    if (f.to) q = q.lte("entry_date", f.to);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    entryRows.push(...((data ?? []) as typeof entryRows));
  }
  if (!entryRows.length) return [];
  const entryById = new Map(entryRows.map((e) => [e.id, e]));

  const rows: ReportRow[] = [];
  for (const ids of chunk(entryRows.map((e) => e.id), 100)) {
    let q = sb
      .from("timesheet_line_items")
      .select("entry_id, code_type, hours, project_codes(name, short_code, funder), time_categories(name), project_code_id, time_category_id")
      .in("entry_id", ids);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    for (const li of data ?? []) {
      if (f.projectCodeIds?.length || f.timeCategoryIds?.length) {
        const matchProject = li.project_code_id && f.projectCodeIds?.includes(li.project_code_id);
        const matchCategory = li.time_category_id && f.timeCategoryIds?.includes(li.time_category_id);
        if (!matchProject && !matchCategory) continue;
      }
      const entry = entryById.get(li.entry_id)!;
      const sheet = sheetById.get(entry.timesheet_id)!;
      const user = sheet.users as unknown as { full_name: string; email: string };
      const period = sheet.pay_periods as unknown as { year: number; period_label: string; start_date: string };
      const pc = li.project_codes as unknown as { name: string; short_code: string; funder: string } | null;
      const tc = li.time_categories as unknown as { name: string } | null;
      // A code with its own note carries that note; every other row carries the
      // "other work" note. Keyed on what was stored, so un-flagging a code later
      // does not change past exports.
      const codeNotes = (sheet.code_notes as Record<string, string> | null) ?? {};
      const ownNote = li.project_code_id ? codeNotes[li.project_code_id as string] : undefined;
      rows.push({
        employee: user?.full_name ?? "Unknown",
        email: user?.email ?? "",
        user_id: sheet.user_id as string,
        date: entry.entry_date,
        period: `${period.start_date.slice(0, 7)}-${period.period_label}`,
        status: sheet.status as string,
        code_type: li.code_type,
        code_name: pc?.name ?? tc?.name ?? "Unknown",
        short_code: pc?.short_code ?? "",
        funder: pc?.funder ?? "",
        project_code_id: (li.project_code_id as string | null) ?? null,
        hours: Number(li.hours),
        notes: ownNote ?? (sheet.employee_note as string | null) ?? "",
        note_about: ownNote !== undefined ? pc?.short_code || pc?.name || "Code note" : OTHER_WORK,
      });
    }
  }
  rows.sort((a, b) => a.employee.localeCompare(b.employee) || a.date.localeCompare(b.date));
  return rows;
}

// ---- Shared export model -----------------------------------------------
// Format-neutral tables (header columns + row arrays) built from one source of
// truth, so the Excel and PDF exports carry the same data. The
// LAYOUT differs: Excel uses `detail` (notes on every row)
// plus a Notes sheet; the PDF uses `detailGroups` (one group per employee + pay
// period, no Notes column) plus a Notes section. Both use the same `notes`.

export interface ReportTable {
  columns: string[];
  rows: (string | number)[][];
}

export interface ReportModel {
  summary: ReportTable;
  detail: ReportTable;
  /** PDF Detail: line items grouped by employee and pay period. */
  detailGroups: DetailGroup[];
  /** Each timesheet note once (PDF Notes section, Excel Notes sheet). */
  notes: ReportTable;
  meta: [string, string][];
}

export interface ReportModelOpts {
  from: string;
  to: string;
  granularity: "summary" | "detail";
  employeeIds?: string[];
  projectCodeIds?: string[];
  timeCategoryIds?: string[];
  statuses?: string[];
  generatedBy: string; // "Full Name <email>"
  exportDateISO: string;
}

const DETAIL_COLUMNS = [
  "Employee",
  "Email",
  "Date",
  "Pay Period",
  "Timesheet Status",
  "Type",
  "Code / Charge Code",
  "Short Code",
  "Funder",
  "Hours",
  "Notes",
];

const round2 = (n: number) => Math.round(n * 100) / 100;

export function buildReportModel(rows: ReportRow[], opts: ReportModelOpts): ReportModel {
  // Summary: employee x code/category pivot, with a per-employee Total column.
  const codeNames = [...new Set(rows.map((r) => r.code_name))].sort();
  const employees = [...new Set(rows.map((r) => r.employee))].sort();
  const pivot = new Map<string, Map<string, number>>();
  for (const r of rows) {
    if (!pivot.has(r.employee)) pivot.set(r.employee, new Map());
    const m = pivot.get(r.employee)!;
    m.set(r.code_name, (m.get(r.code_name) ?? 0) + r.hours);
  }
  const summary: ReportTable = {
    columns: ["Employee", ...codeNames, "Total"],
    rows: employees.map((emp) => {
      const m = pivot.get(emp) ?? new Map<string, number>();
      let total = 0;
      const cells = codeNames.map((c) => {
        const h = round2(m.get(c) ?? 0);
        total += h;
        return h;
      });
      return [emp, ...cells, round2(total)];
    }),
  };

  // Detail: one row per daily line item.
  const detail: ReportTable = {
    columns: DETAIL_COLUMNS,
    rows: rows.map((r) => [
      r.employee,
      r.email,
      r.date,
      r.period,
      r.status,
      r.code_type === "project" ? "Project Code" : "Charge Code",
      r.code_name,
      r.short_code,
      r.funder,
      r.hours,
      r.notes,
    ]),
  };

  const notes = buildNotesTable(rows);

  const meta: [string, string][] = [
    ["Export date (UTC)", opts.exportDateISO],
    ["Generated by", opts.generatedBy],
    ["Date range", `${opts.from} to ${opts.to}`],
    ["Employees filter", opts.employeeIds?.length ? `${opts.employeeIds.length} selected` : "All"],
    ["Project codes filter", opts.projectCodeIds?.length ? `${opts.projectCodeIds.length} selected` : "All"],
    ["Charge codes filter", opts.timeCategoryIds?.length ? `${opts.timeCategoryIds.length} selected` : "All"],
    ["Statuses included", (opts.statuses?.length ? opts.statuses : ["submitted", "approved"]).join(", ")],
    ["Granularity", opts.granularity],
    ["Line items exported", String(rows.length)],
    // Notes are exported with Detail only.
    ...(opts.granularity === "detail" ? [["Notes exported", String(notes.rows.length)] as [string, string]] : []),
    ["Application", `${ORG_NAME} Timesheet`],
  ];

  return { summary, detail, detailGroups: buildDetailGroups(rows), notes, meta };
}

// ---- LOE allowed-vs-actual analysis ------------------------------------
// Single source of truth for the "Level of Effort budget vs actual" metric,
// shared by GET /api/admin/loe-analysis (the on-screen view) and the export
// route, so the two can never diverge. Allowed hours use WHOLE pay periods
// overlapping the range (allowed = max_percent/100 x SUM(required_hours));
// actual hours are date-clipped to [from, to]. Periods only partially covered
// are flagged so the caller can warn that their actuals read low.

const LOE_EPS = 0.001; // matches the exact-decimal tolerance used at submit-time
export const LOE_VALID_STATUSES = ["draft", "submitted", "approved", "rejected"];

export interface LoePeriod {
  year: number;
  period_label: string;
  start_date: string;
  end_date: string;
  required_hours: number;
  partial: boolean;
}

export interface LoeAnalysisRow {
  user_id: string;
  employee: string;
  email: string;
  project_code_id: string;
  code_name: string;
  short_code: string;
  funder: string;
  max_percent: number | null; // null = no cap (unbudgeted effort)
  allowed_hours: number | null;
  actual_hours: number;
  actual_percent: number;
  variance_hours: number | null; // actual - allowed
  variance_points: number | null; // actual% - max_percent
  over: boolean;
  uncapped: boolean;
}

export interface LoeByCodeRow {
  project_code_id: string;
  code_name: string;
  short_code: string;
  funder: string;
  capped_employees: number;
  allowed_hours: number;
  actual_hours: number;
  variance_hours: number;
  over: boolean;
}

export interface LoeAnalysisResult {
  from: string | null;
  to: string | null;
  statuses: string[];
  periods: LoePeriod[];
  totalRequiredHours: number;
  rows: LoeAnalysisRow[];
  byCode: LoeByCodeRow[];
  grandTotal: { allowed_hours: number; actual_hours: number; variance_hours: number };
}

export async function computeLoeAnalysis(opts: {
  from?: string;
  to?: string;
  employeeIds?: string[];
  statuses?: string[];
}): Promise<LoeAnalysisResult> {
  const sb = supabaseAdmin();
  const { from, to, employeeIds } = opts;
  const statuses = opts.statuses?.length ? opts.statuses : ["submitted", "approved"];

  // --- Pay periods overlapping the range (read-only; no lazy generation) ---
  let ppQ = sb.from("pay_periods").select("year, period_label, start_date, end_date, required_hours");
  if (to) ppQ = ppQ.lte("start_date", to);
  if (from) ppQ = ppQ.gte("end_date", from);
  const { data: ppData, error: ppErr } = await ppQ.order("start_date");
  if (ppErr) throw new Error(ppErr.message);
  const periods: LoePeriod[] = (ppData ?? []).map((p) => {
    const start = p.start_date as string;
    const end = p.end_date as string;
    return {
      year: p.year as number,
      period_label: p.period_label as string,
      start_date: start,
      end_date: end,
      required_hours: Number(p.required_hours),
      partial: (!!from && from > start) || (!!to && to < end),
    };
  });
  const totalRequiredHours = round2(periods.reduce((s, p) => s + p.required_hours, 0));

  // --- LOE caps (the "allowed" side) ---
  let capQ = sb
    .from("project_loe")
    .select("user_id, project_code_id, max_percent, users!user_id(full_name, email), project_codes(name, short_code, funder)");
  if (employeeIds?.length) capQ = capQ.in("user_id", employeeIds);
  const { data: capData, error: capErr } = await capQ;
  if (capErr) throw new Error(capErr.message);

  // --- Actual project hours billed in range (the "actual" side) ---
  const reportRows = await fetchReportRows({ from, to, employeeIds, statuses });
  const actualByPair = new Map<string, number>();
  const pairMeta = new Map<
    string,
    { employee: string; email: string; code_name: string; short_code: string; funder: string }
  >();
  for (const r of reportRows) {
    if (r.code_type !== "project" || !r.project_code_id) continue;
    const key = `${r.user_id}|${r.project_code_id}`;
    actualByPair.set(key, (actualByPair.get(key) ?? 0) + r.hours);
    if (!pairMeta.has(key)) {
      pairMeta.set(key, {
        employee: r.employee,
        email: r.email,
        code_name: r.code_name,
        short_code: r.short_code,
        funder: r.funder,
      });
    }
  }

  const out = new Map<string, LoeAnalysisRow>();

  // Every capped pair gets a row (actual may be 0 if nothing was billed).
  for (const c of capData ?? []) {
    const uid = c.user_id as string;
    const pcid = c.project_code_id as string;
    const key = `${uid}|${pcid}`;
    const usr = c.users as unknown as { full_name: string; email: string } | null;
    const pc = c.project_codes as unknown as { name: string; short_code: string; funder: string } | null;
    const meta = pairMeta.get(key);
    const pct = Number(c.max_percent);
    const allowed = round2((pct / 100) * totalRequiredHours);
    const actual = round2(actualByPair.get(key) ?? 0);
    const actualPct = totalRequiredHours > 0 ? round2((actual / totalRequiredHours) * 100) : 0;
    out.set(key, {
      user_id: uid,
      employee: usr?.full_name ?? meta?.employee ?? "Unknown",
      email: usr?.email ?? meta?.email ?? "",
      project_code_id: pcid,
      code_name: pc?.name ?? meta?.code_name ?? "Unknown",
      short_code: pc?.short_code ?? meta?.short_code ?? "",
      funder: pc?.funder ?? meta?.funder ?? "",
      max_percent: pct,
      allowed_hours: allowed,
      actual_hours: actual,
      actual_percent: actualPct,
      variance_hours: round2(actual - allowed),
      variance_points: round2(actualPct - pct),
      over: actual > allowed + LOE_EPS,
      uncapped: false,
    });
  }

  // Hours billed to a code the employee has NO cap on — unbudgeted effort.
  for (const [key, hours] of actualByPair) {
    if (out.has(key)) continue;
    const [uid, pcid] = key.split("|");
    const meta = pairMeta.get(key);
    const actual = round2(hours);
    const actualPct = totalRequiredHours > 0 ? round2((actual / totalRequiredHours) * 100) : 0;
    out.set(key, {
      user_id: uid,
      employee: meta?.employee ?? "Unknown",
      email: meta?.email ?? "",
      project_code_id: pcid,
      code_name: meta?.code_name ?? "Unknown",
      short_code: meta?.short_code ?? "",
      funder: meta?.funder ?? "",
      max_percent: null,
      allowed_hours: null,
      actual_hours: actual,
      actual_percent: actualPct,
      variance_hours: null,
      variance_points: null,
      over: false,
      uncapped: true,
    });
  }

  const rows = [...out.values()].sort(
    (a, b) => a.employee.localeCompare(b.employee) || a.code_name.localeCompare(b.code_name)
  );

  // --- Org-wide roll-up per project code (capped population only) ---
  const codeMap = new Map<string, LoeByCodeRow & { _allowed: number; _actual: number }>();
  for (const r of rows) {
    if (r.uncapped || r.allowed_hours === null) continue;
    if (!codeMap.has(r.project_code_id)) {
      codeMap.set(r.project_code_id, {
        project_code_id: r.project_code_id,
        code_name: r.code_name,
        short_code: r.short_code,
        funder: r.funder,
        capped_employees: 0,
        allowed_hours: 0,
        actual_hours: 0,
        variance_hours: 0,
        over: false,
        _allowed: 0,
        _actual: 0,
      });
    }
    const agg = codeMap.get(r.project_code_id)!;
    agg._allowed += r.allowed_hours;
    agg._actual += r.actual_hours;
    agg.capped_employees += 1;
  }
  const byCode: LoeByCodeRow[] = [...codeMap.values()]
    .map((c) => ({
      project_code_id: c.project_code_id,
      code_name: c.code_name,
      short_code: c.short_code,
      funder: c.funder,
      capped_employees: c.capped_employees,
      allowed_hours: round2(c._allowed),
      actual_hours: round2(c._actual),
      variance_hours: round2(c._actual - c._allowed),
      over: c._actual > c._allowed + LOE_EPS,
    }))
    .sort((a, b) => a.code_name.localeCompare(b.code_name));

  const grandTotal = {
    allowed_hours: round2(byCode.reduce((s, c) => s + c.allowed_hours, 0)),
    actual_hours: round2(byCode.reduce((s, c) => s + c.actual_hours, 0)),
    variance_hours: round2(byCode.reduce((s, c) => s + c.variance_hours, 0)),
  };

  return {
    from: from ?? null,
    to: to ?? null,
    statuses,
    periods,
    totalRequiredHours,
    rows,
    byCode,
    grandTotal,
  };
}

/**
 * Format an LOE analysis result into the format-neutral ReportTables used by
 * both the Excel and PDF exports (same machinery as buildReportModel). Numeric
 * cells stay numeric so Excel keeps them sortable/summable; nullable cells
 * (no-cap rows) become "".
 */
export function buildLoeExportTables(r: LoeAnalysisResult): {
  byCode: ReportTable;
  byEmployee: ReportTable;
  note: string;
} {
  const byCode: ReportTable = {
    columns: ["Project Code", "Funder", "Employees w/ cap", "Allowed hrs", "Actual hrs", "Variance hrs", "Status"],
    rows: r.byCode.map((c) => [
      c.short_code ? `${c.short_code} — ${c.code_name}` : c.code_name,
      c.funder,
      c.capped_employees,
      round2(c.allowed_hours),
      round2(c.actual_hours),
      round2(c.variance_hours),
      c.over ? "OVER" : "",
    ]),
  };
  byCode.rows.push([
    "GRAND TOTAL",
    "",
    "",
    round2(r.grandTotal.allowed_hours),
    round2(r.grandTotal.actual_hours),
    round2(r.grandTotal.variance_hours),
    "",
  ]);

  const byEmployee: ReportTable = {
    columns: [
      "Employee",
      "Project Code",
      "Funder",
      "Allowed %",
      "Allowed hrs",
      "Actual %",
      "Actual hrs",
      "Variance hrs",
      "Variance pts",
      "Status",
    ],
    rows: r.rows.map((row) => [
      row.employee,
      row.short_code ? `${row.short_code} — ${row.code_name}` : row.code_name,
      row.funder,
      row.max_percent === null ? "" : row.max_percent,
      row.allowed_hours === null ? "" : row.allowed_hours,
      row.actual_percent,
      row.actual_hours,
      row.variance_hours === null ? "" : row.variance_hours,
      row.variance_points === null ? "" : row.variance_points,
      row.uncapped ? "No LOE cap" : row.over ? "OVER" : "",
    ]),
  };

  const partial = r.periods.filter((p) => p.partial).map((p) => `${p.start_date.slice(0, 7)}-${p.period_label}`);
  let note =
    `Allowance computed over ${r.periods.length} pay period${r.periods.length === 1 ? "" : "s"} ` +
    `totalling ${r.totalRequiredHours.toFixed(2)} required hours (allowed hrs = LOE % × required hours). ` +
    `Actual = hours billed to the code from ${r.statuses.join(" + ")} timesheets.`;
  if (partial.length) {
    note +=
      ` The range partially covers ${partial.join(", ")}; actual hours for those periods are ` +
      `clipped to the selected dates and may read low against the full-period allowance.`;
  }

  return { byCode, byEmployee, note };
}

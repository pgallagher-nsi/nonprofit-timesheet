"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Legend, Line, LineChart,
  ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { AppUser, ProjectCode, TimeCategory } from "@/types";

interface Analytics {
  byProject: { name: string; hours: number }[];
  byEmployee: { name: string; hours: number }[];
  byCategory: { name: string; hours: number }[];
  utilization: { employee: string; period: string; project: number; category: number; total: number; pct_project: number }[];
  statusByPeriod: { period: string; draft: number; submitted: number; approved: number; rejected: number }[];
  trend: { projects: string[]; data: Record<string, string | number>[] };
  totalHours: number;
}

interface LoeRow {
  user_id: string;
  employee: string;
  project_code_id: string;
  code_name: string;
  short_code: string;
  funder: string;
  max_percent: number | null;
  allowed_hours: number | null;
  actual_hours: number;
  actual_percent: number;
  variance_hours: number | null;
  variance_points: number | null;
  over: boolean;
  uncapped: boolean;
}

interface LoeByCode {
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

interface LoeAnalysis {
  from: string | null;
  to: string | null;
  statuses: string[];
  periods: { year: number; period_label: string; start_date: string; end_date: string; required_hours: number; partial: boolean }[];
  totalRequiredHours: number;
  rows: LoeRow[];
  byCode: LoeByCode[];
  grandTotal: { allowed_hours: number; actual_hours: number; variance_hours: number };
}

const COLORS = ["#2c5a9a", "#059669", "#d97706", "#dc2626", "#7c3aed", "#0891b2", "#be185d", "#65a30d"];

function defaultRange() {
  const now = new Date();
  const from = new Date(Date.UTC(now.getUTCFullYear(), 0, 1)).toISOString().slice(0, 10);
  const to = new Date(Date.UTC(now.getUTCFullYear(), 11, 31)).toISOString().slice(0, 10);
  return { from, to };
}

function HoursTable({ rows }: { rows: { name: string; hours: number }[] }) {
  return (
    <table className="mt-3 w-full">
      <thead><tr><th className="th">Name</th><th className="th text-right">Hours</th></tr></thead>
      <tbody className="divide-y divide-slate-100">
        {rows.length === 0 && <tr><td className="td text-slate-400" colSpan={2}>No data.</td></tr>}
        {rows.map((r) => (
          <tr key={r.name}>
            <td className="td">{r.name}</td>
            <td className="td text-right font-medium">{r.hours.toFixed(2)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export default function AnalyticsPage() {
  const { toast } = useToast();
  const [range, setRange] = useState(defaultRange());
  const [users, setUsers] = useState<AppUser[]>([]);
  const [codes, setCodes] = useState<ProjectCode[]>([]);
  const [cats, setCats] = useState<TimeCategory[]>([]);
  const [selEmployees, setSelEmployees] = useState<string[]>([]);
  const [selCodes, setSelCodes] = useState<string[]>([]);
  const [selCats, setSelCats] = useState<string[]>([]);
  const [data, setData] = useState<Analytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [loe, setLoe] = useState<LoeAnalysis | null>(null);
  const [loeLoading, setLoeLoading] = useState(true);
  // "submitted,approved" or "approved" — which statuses count as actual hours.
  const [loeStatusKey, setLoeStatusKey] = useState<"submitted,approved" | "approved">("submitted,approved");
  const [showExport, setShowExport] = useState(false);
  const [granularity, setGranularity] = useState<"detail" | "summary">("detail");
  const [exportFormat, setExportFormat] = useState<"xlsx" | "pdf">("xlsx");
  const [includeLoe, setIncludeLoe] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    Promise.all([
      jfetch<{ users: AppUser[] }>("/api/admin/users"),
      jfetch<{ projectCodes: ProjectCode[] }>("/api/admin/project-codes"),
      jfetch<{ timeCategories: TimeCategory[] }>("/api/admin/time-categories"),
    ])
      .then(([u, p, c]) => {
        setUsers(u.users);
        setCodes(p.projectCodes);
        setCats(c.timeCategories);
      })
      .catch((e) => toast("error", (e as Error).message));
  }, [toast]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ from: range.from, to: range.to });
      if (selEmployees.length) params.set("employees", selEmployees.join(","));
      if (selCodes.length) params.set("codes", selCodes.join(","));
      if (selCats.length) params.set("cats", selCats.join(","));
      setData(await jfetch<Analytics>(`/api/admin/analytics?${params}`));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [range, selEmployees, selCodes, selCats, toast]);

  useEffect(() => {
    load();
  }, [load]);

  const loadLoe = useCallback(async () => {
    setLoeLoading(true);
    try {
      const params = new URLSearchParams({ from: range.from, to: range.to, statuses: loeStatusKey });
      if (selEmployees.length) params.set("employees", selEmployees.join(","));
      setLoe(await jfetch<LoeAnalysis>(`/api/admin/loe-analysis?${params}`));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoeLoading(false);
    }
  }, [range, selEmployees, loeStatusKey, toast]);

  useEffect(() => {
    loadLoe();
  }, [loadLoe]);

  const multiSel = (e: React.ChangeEvent<HTMLSelectElement>) =>
    Array.from(e.target.selectedOptions).map((o) => o.value);

  async function runExport() {
    setExporting(true);
    try {
      const res = await fetch("/api/admin/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from: range.from,
          to: range.to,
          employeeIds: selEmployees,
          projectCodeIds: selCodes,
          timeCategoryIds: selCats,
          granularity,
          format: exportFormat,
          includeLoe,
          loeStatuses: loeStatusKey.split(","),
        }),
      });
      if (!res.ok) throw new Error((await res.json())?.error ?? "Export failed");
      const blob = await res.blob();
      const filename =
        res.headers.get("Content-Disposition")?.match(/filename="(.+)"/)?.[1] ??
        `timesheet-export.${exportFormat}`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      toast("success", "Export downloaded.");
      setShowExport(false);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setExporting(false);
    }
  }

  const utilization = useMemo(() => data?.utilization ?? [], [data]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Analytics</h1>
        <button className="btn-primary" onClick={() => setShowExport(true)}>
          Export (Excel / PDF)
        </button>
      </div>

      {/* Filters */}
      <div className="card grid grid-cols-1 gap-3 md:grid-cols-5">
        <div>
          <label className="text-xs font-medium text-slate-600">From</label>
          <input type="date" className="input mt-1" value={range.from}
            onChange={(e) => setRange({ ...range, from: e.target.value })} />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">To</label>
          <input type="date" className="input mt-1" value={range.to}
            onChange={(e) => setRange({ ...range, to: e.target.value })} />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">Employees (all if none)</label>
          <select multiple className="input mt-1 h-24" value={selEmployees}
            onChange={(e) => setSelEmployees(multiSel(e))}>
            {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">Project codes (all if none)</label>
          <select multiple className="input mt-1 h-24" value={selCodes}
            onChange={(e) => setSelCodes(multiSel(e))}>
            {codes.map((c) => <option key={c.id} value={c.id}>{c.short_code} — {c.name}</option>)}
          </select>
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">Charge codes (all if none)</label>
          <select multiple className="input mt-1 h-24" value={selCats}
            onChange={(e) => setSelCats(multiSel(e))}>
            {cats.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </div>
      </div>

      {loading || !data ? (
        <div className="py-16 text-center text-sm text-slate-500">Loading analytics…</div>
      ) : (
        <>
          <p className="text-sm text-slate-500">
            {data.totalHours.toFixed(2)} total hours in range (submitted + approved timesheets).
          </p>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <div className="card">
              <h2 className="font-semibold">1. Hours by project code</h2>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.byProject}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="hours" fill="#2c5a9a" />
                </BarChart>
              </ResponsiveContainer>
              <HoursTable rows={data.byProject} />
            </div>

            <div className="card">
              <h2 className="font-semibold">2. Hours by employee</h2>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.byEmployee}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="hours" fill="#2563eb" />
                </BarChart>
              </ResponsiveContainer>
              <HoursTable rows={data.byEmployee} />
            </div>

            <div className="card">
              <h2 className="font-semibold">3. Hours by charge code</h2>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.byCategory}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip />
                  <Bar dataKey="hours" fill="#d97706" />
                </BarChart>
              </ResponsiveContainer>
              <HoursTable rows={data.byCategory} />
            </div>

            <div className="card">
              <h2 className="font-semibold">4. Employee utilization (project vs non-project)</h2>
              <div className="max-h-96 overflow-y-auto">
                <table className="mt-3 w-full">
                  <thead>
                    <tr>
                      <th className="th">Employee</th>
                      <th className="th">Period</th>
                      <th className="th text-right">Project hrs</th>
                      <th className="th text-right">Non-project hrs</th>
                      <th className="th text-right">% project</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {utilization.length === 0 && (
                      <tr><td className="td text-slate-400" colSpan={5}>No data.</td></tr>
                    )}
                    {utilization.map((u, i) => (
                      <tr key={i}>
                        <td className="td">{u.employee}</td>
                        <td className="td">{u.period}</td>
                        <td className="td text-right">{u.project.toFixed(1)}</td>
                        <td className="td text-right">{u.category.toFixed(1)}</td>
                        <td className="td text-right font-medium">{u.pct_project.toFixed(1)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card">
              <h2 className="font-semibold">5. Timesheet status by period</h2>
              <ResponsiveContainer width="100%" height={260}>
                <BarChart data={data.statusByPeriod}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="period" tick={{ fontSize: 11 }} />
                  <YAxis allowDecimals={false} />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="draft" stackId="s" fill="#94a3b8" />
                  <Bar dataKey="submitted" stackId="s" fill="#d97706" />
                  <Bar dataKey="approved" stackId="s" fill="#2c5a9a" />
                  <Bar dataKey="rejected" stackId="s" fill="#dc2626" />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="card">
              <h2 className="font-semibold">6. Monthly trend by project code</h2>
              <ResponsiveContainer width="100%" height={260}>
                <LineChart data={data.trend.data}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                  <YAxis />
                  <Tooltip />
                  <Legend />
                  {data.trend.projects.map((p, i) => (
                    <Line key={p} type="monotone" dataKey={p} stroke={COLORS[i % COLORS.length]} strokeWidth={2} />
                  ))}
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </>
      )}

      {/* LOE: Allowed vs Actual ------------------------------------------- */}
      <section className="space-y-4 border-t border-slate-200 pt-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">LOE: Allowed vs Actual</h2>
            <p className="text-sm text-slate-500">
              Each employee&apos;s approved Level-of-Effort budget vs. the hours they actually
              billed to that project code, over the date range and employee filter above.
            </p>
          </div>
          <div>
            <label className="text-xs font-medium text-slate-600">Count as &ldquo;actual&rdquo;</label>
            <select
              className="input mt-1"
              value={loeStatusKey}
              onChange={(e) => setLoeStatusKey(e.target.value as "submitted,approved" | "approved")}
            >
              <option value="submitted,approved">Submitted + approved</option>
              <option value="approved">Approved only</option>
            </select>
          </div>
        </div>

        {loeLoading || !loe ? (
          <div className="py-12 text-center text-sm text-slate-500">Loading LOE analysis…</div>
        ) : loe.periods.length === 0 ? (
          <div className="card text-sm text-slate-500">
            No pay periods fall within {range.from} to {range.to}.
          </div>
        ) : (
          <>
            {/* Range / period basis note */}
            <div className="rounded-md bg-slate-50 px-4 py-3 text-sm text-slate-600">
              Allowance is computed over {loe.periods.length} pay period
              {loe.periods.length === 1 ? "" : "s"} totalling{" "}
              <span className="font-medium">{loe.totalRequiredHours.toFixed(2)}</span> required hours
              (allowed hrs = LOE % × required hours). Actual hours are billed hours in range.
              {loe.periods.some((p) => p.partial) && (
                <span className="mt-1 block text-amber-700">
                  ⚠ The range partially covers{" "}
                  {loe.periods.filter((p) => p.partial).map((p) => `${p.start_date.slice(0, 7)}-${p.period_label}`).join(", ")}
                  . Actual hours for those periods are clipped to the selected dates, so they may read
                  low against the full-period allowance. Align the range to period boundaries (e.g. a
                  full month or year) for an exact comparison.
                </span>
              )}
            </div>

            {/* Org-wide by project code */}
            <div className="card">
              <h3 className="font-semibold">Org-wide by project code</h3>
              <p className="text-xs text-slate-500">
                Σ allowed vs Σ actual across employees who have a cap on each code.
              </p>
              {loe.byCode.length === 0 ? (
                <p className="mt-3 text-sm text-slate-400">No LOE caps in scope.</p>
              ) : (
                <>
                  <ResponsiveContainer width="100%" height={260}>
                    <BarChart data={loe.byCode.map((c) => ({ name: c.short_code || c.code_name, Allowed: c.allowed_hours, Actual: c.actual_hours }))}>
                      <CartesianGrid strokeDasharray="3 3" />
                      <XAxis dataKey="name" tick={{ fontSize: 11 }} />
                      <YAxis />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="Allowed" fill="#94a3b8" />
                      <Bar dataKey="Actual" fill="#2c5a9a" />
                    </BarChart>
                  </ResponsiveContainer>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full">
                      <thead>
                        <tr>
                          <th className="th">Project code</th>
                          <th className="th text-right">Employees</th>
                          <th className="th text-right">Allowed hrs</th>
                          <th className="th text-right">Actual hrs</th>
                          <th className="th text-right">Variance hrs</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {loe.byCode.map((c) => (
                          <tr key={c.project_code_id}>
                            <td className="td">{c.short_code ? `${c.short_code} — ` : ""}{c.code_name}</td>
                            <td className="td text-right">{c.capped_employees}</td>
                            <td className="td text-right">{c.allowed_hours.toFixed(2)}</td>
                            <td className="td text-right">{c.actual_hours.toFixed(2)}</td>
                            <td className={`td text-right font-medium ${c.over ? "text-red-600" : "text-slate-700"}`}>
                              {c.variance_hours > 0 ? "+" : ""}{c.variance_hours.toFixed(2)}
                            </td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-slate-300 font-semibold">
                          <td className="td">Grand total</td>
                          <td className="td" />
                          <td className="td text-right">{loe.grandTotal.allowed_hours.toFixed(2)}</td>
                          <td className="td text-right">{loe.grandTotal.actual_hours.toFixed(2)}</td>
                          <td className={`td text-right ${loe.grandTotal.variance_hours > 0 ? "text-red-600" : "text-slate-700"}`}>
                            {loe.grandTotal.variance_hours > 0 ? "+" : ""}{loe.grandTotal.variance_hours.toFixed(2)}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </div>

            {/* Per-employee detail */}
            <div className="card">
              <h3 className="font-semibold">By employee &amp; project code</h3>
              <p className="text-xs text-slate-500">
                Variance is actual − allowed. <span className="text-red-600">Red</span> = over the
                approved LOE. Rows marked &ldquo;No LOE cap&rdquo; are hours billed to a code with no
                cap set for that employee (unbudgeted effort).
              </p>
              <div className="mt-3 max-h-[32rem] overflow-y-auto">
                <table className="w-full">
                  <thead>
                    <tr>
                      <th className="th">Employee</th>
                      <th className="th">Project code</th>
                      <th className="th text-right">Allowed %</th>
                      <th className="th text-right">Allowed hrs</th>
                      <th className="th text-right">Actual %</th>
                      <th className="th text-right">Actual hrs</th>
                      <th className="th text-right">Var hrs</th>
                      <th className="th text-right">Var pts</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {loe.rows.length === 0 && (
                      <tr><td className="td text-slate-400" colSpan={8}>No LOE caps or billed project hours in scope.</td></tr>
                    )}
                    {loe.rows.map((r) => (
                      <tr key={`${r.user_id}|${r.project_code_id}`} className={r.over ? "bg-red-50" : undefined}>
                        <td className="td">{r.employee}</td>
                        <td className="td">
                          {r.short_code ? `${r.short_code} — ` : ""}{r.code_name}
                          {r.uncapped && (
                            <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs font-medium text-amber-800">
                              No LOE cap
                            </span>
                          )}
                        </td>
                        <td className="td text-right">{r.max_percent === null ? "—" : `${r.max_percent.toFixed(1)}%`}</td>
                        <td className="td text-right">{r.allowed_hours === null ? "—" : r.allowed_hours.toFixed(2)}</td>
                        <td className="td text-right">{r.actual_percent.toFixed(1)}%</td>
                        <td className="td text-right">{r.actual_hours.toFixed(2)}</td>
                        <td className={`td text-right font-medium ${r.over ? "text-red-600" : "text-slate-700"}`}>
                          {r.variance_hours === null ? "—" : `${r.variance_hours > 0 ? "+" : ""}${r.variance_hours.toFixed(2)}`}
                        </td>
                        <td className={`td text-right ${r.over ? "text-red-600" : "text-slate-700"}`}>
                          {r.variance_points === null ? "—" : `${r.variance_points > 0 ? "+" : ""}${r.variance_points.toFixed(1)}`}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </section>

      {/* Export dialog */}
      {showExport && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
          <div className="w-full max-w-md rounded-lg bg-white p-5 shadow-xl">
            <h3 className="text-lg font-semibold">Export timesheet data</h3>
            <p className="mt-1 text-sm text-slate-600">
              Uses the date range and filters currently applied above
              ({range.from} to {range.to}
              {selEmployees.length ? `, ${selEmployees.length} employee(s)` : ", all employees"}).
            </p>
            <div className="mt-4">
              <label className="text-xs font-medium text-slate-600">Format</label>
              <select className="input mt-1" value={exportFormat}
                onChange={(e) => setExportFormat(e.target.value as "xlsx" | "pdf")}>
                <option value="xlsx">Excel (.xlsx)</option>
                <option value="pdf">PDF (.pdf)</option>
              </select>
            </div>
            <div className="mt-4">
              <label className="text-xs font-medium text-slate-600">Granularity</label>
              <select className="input mt-1" value={granularity}
                onChange={(e) => setGranularity(e.target.value as "detail" | "summary")}>
                <option value="detail">Detail — day-by-day with the pay-period note (Summary + Detail + Metadata)</option>
                <option value="summary">Summary — totals only (Summary + Metadata)</option>
              </select>
            </div>
            <div className="mt-4">
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  className="mt-0.5"
                  checked={includeLoe}
                  onChange={(e) => setIncludeLoe(e.target.checked)}
                />
                <span>
                  Include LOE budget vs actual
                  <span className="block text-xs text-slate-500">
                    Adds allowed-vs-actual sheets/pages using the &ldquo;{loeStatusKey === "approved" ? "approved only" : "submitted + approved"}&rdquo; basis
                    from the LOE section above.
                  </span>
                </span>
              </label>
            </div>
            <div className="mt-4 flex justify-end gap-2">
              <button className="btn-secondary" onClick={() => setShowExport(false)} disabled={exporting}>
                Cancel
              </button>
              <button className="btn-primary" onClick={runExport} disabled={exporting}>
                {exporting ? "Generating…" : exportFormat === "pdf" ? "Download .pdf" : "Download .xlsx"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

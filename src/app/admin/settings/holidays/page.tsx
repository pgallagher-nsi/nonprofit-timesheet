"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { FederalHoliday } from "@/types";
import { dayName } from "@/lib/dates";

export default function HolidaysPage() {
  const { toast } = useToast();
  const [year, setYear] = useState(new Date().getFullYear());
  const [holidays, setHolidays] = useState<FederalHoliday[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ date: "", name: "" });

  const load = useCallback(async (y: number) => {
    setLoading(true);
    try {
      const data = await jfetch<{ holidays: FederalHoliday[] }>(`/api/admin/holidays?year=${y}`);
      setHolidays(data.holidays);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load(year);
  }, [year, load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    try {
      await jfetch("/api/admin/holidays", { method: "POST", body: JSON.stringify(form) });
      toast("success", "Holiday added. Pay periods without timesheets will recompute automatically.");
      setForm({ date: "", name: "" });
      await load(year);
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  async function remove(h: FederalHoliday) {
    if (!confirm(`Delete ${h.name} (${h.date})?`)) return;
    try {
      await jfetch(`/api/admin/holidays/${h.id}`, { method: "DELETE" });
      toast("success", "Holiday deleted.");
      await load(year);
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  const thisYear = new Date().getFullYear();

  return (
    <div>
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-semibold">Federal holidays</h1>
        <select className="input w-32" value={year} onChange={(e) => setYear(parseInt(e.target.value))}>
          {[thisYear - 1, thisYear, thisYear + 1, thisYear + 2].map((y) => (
            <option key={y} value={y}>{y}</option>
          ))}
        </select>
      </div>
      <p className="mt-1 text-sm text-slate-500">
        Holidays are excluded from business-day counts. If a statutory holiday falls on a
        weekend, enter the federally observed weekday date. Weekday holidays auto-fill 8 hrs
        of Holiday time on employee timesheets.
      </p>

      <form onSubmit={add} className="card mt-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="text-xs font-medium text-slate-600">Date</label>
          <input className="input mt-1" type="date" required value={form.date}
            onChange={(e) => setForm({ ...form, date: e.target.value })} />
        </div>
        <div className="min-w-64 flex-1">
          <label className="text-xs font-medium text-slate-600">Holiday name</label>
          <input className="input mt-1" required placeholder="e.g. New Year's Day" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <button className="btn-primary">Add holiday</button>
      </form>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Date</th>
              <th className="th">Day</th>
              <th className="th">Name</th>
              <th className="th"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={4}>Loading…</td></tr>
            ) : holidays.length === 0 ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={4}>
                No holidays for {year}. Add them before employees enter time for this year.
              </td></tr>
            ) : (
              holidays.map((h) => (
                <tr key={h.id}>
                  <td className="td">{h.date}</td>
                  <td className="td text-slate-500">{dayName(h.date)}</td>
                  <td className="td font-medium">{h.name}</td>
                  <td className="td">
                    <button className="btn-secondary text-red-600" onClick={() => remove(h)}>Delete</button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

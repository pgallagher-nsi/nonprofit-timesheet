"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { ProjectCode } from "@/types";

const emptyForm = { name: "", short_code: "", funder: "", start_date: "", end_date: "", requires_own_note: false };

export default function ProjectCodesPage() {
  const { toast } = useToast();
  const [codes, setCodes] = useState<ProjectCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(emptyForm);
  const [editing, setEditing] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await jfetch<{ projectCodes: ProjectCode[] }>("/api/admin/project-codes");
      setCodes(data.projectCodes);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      if (editing) {
        await jfetch(`/api/admin/project-codes/${editing}`, { method: "PATCH", body: JSON.stringify(form) });
        toast("success", "Project code updated.");
      } else {
        await jfetch("/api/admin/project-codes", { method: "POST", body: JSON.stringify(form) });
        toast("success", "Project code added.");
      }
      setForm(emptyForm);
      setEditing(null);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function setStatus(c: ProjectCode, status: "active" | "archived") {
    try {
      await jfetch(`/api/admin/project-codes/${c.id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      toast("success", `${c.short_code} ${status === "archived" ? "archived — historical data preserved" : "reactivated"}.`);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Project codes</h1>
      <p className="mt-1 text-sm text-slate-500">
        Archived codes no longer appear in employee dropdowns; all historical timesheet data is preserved.
      </p>

      <form onSubmit={submit} className="card mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label className="text-xs font-medium text-slate-600">Code name</label>
          <input className="input mt-1" required placeholder="Health Program, Region A" value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </div>
        <div className="w-28">
          <label className="text-xs font-medium text-slate-600">Short code</label>
          <input className="input mt-1" required placeholder="HPA" value={form.short_code}
            onChange={(e) => setForm({ ...form, short_code: e.target.value })} />
        </div>
        <div className="min-w-40 flex-1">
          <label className="text-xs font-medium text-slate-600">Funder</label>
          <input className="input mt-1" required placeholder="Funder name" value={form.funder}
            onChange={(e) => setForm({ ...form, funder: e.target.value })} />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">Start date</label>
          <input className="input mt-1" type="date" required value={form.start_date}
            onChange={(e) => setForm({ ...form, start_date: e.target.value })} />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">End date (optional)</label>
          <input className="input mt-1" type="date" value={form.end_date}
            onChange={(e) => setForm({ ...form, end_date: e.target.value })} />
        </div>
        <label className="flex items-center gap-2 pb-2 text-sm text-slate-700" title="Employees must write a separate note about the work charged to this code">
          <input type="checkbox" checked={form.requires_own_note}
            onChange={(e) => setForm({ ...form, requires_own_note: e.target.checked })} />
          Requires its own note
        </label>
        <button className="btn-primary" disabled={submitting}>
          {submitting ? "Saving…" : editing ? "Save changes" : "Add code"}
        </button>
        {editing && (
          <button type="button" className="btn-secondary" onClick={() => { setEditing(null); setForm(emptyForm); }}>
            Cancel
          </button>
        )}
      </form>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Name</th>
              <th className="th">Code</th>
              <th className="th">Funder</th>
              <th className="th">Dates</th>
              <th className="th">Status</th>
              <th className="th"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={6}>Loading…</td></tr>
            ) : codes.length === 0 ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={6}>No project codes yet — add the first one above.</td></tr>
            ) : (
              codes.map((c) => (
                <tr key={c.id} className={c.status === "archived" ? "opacity-60" : ""}>
                  <td className="td font-medium">{c.name}</td>
                  <td className="td">
                    {c.short_code}
                    {c.requires_own_note && <span className="badge ml-2 bg-brand-50 text-brand-800">Own note</span>}
                  </td>
                  <td className="td">{c.funder}</td>
                  <td className="td">{c.start_date} → {c.end_date ?? "ongoing"}</td>
                  <td className="td">
                    <span className={`badge ${c.status === "active" ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-500"}`}>
                      {c.status}
                    </span>
                  </td>
                  <td className="td whitespace-nowrap">
                    <button className="btn-secondary mr-2" onClick={() => {
                      setEditing(c.id);
                      setForm({ name: c.name, short_code: c.short_code, funder: c.funder, start_date: c.start_date, end_date: c.end_date ?? "", requires_own_note: !!c.requires_own_note });
                      window.scrollTo({ top: 0, behavior: "smooth" });
                    }}>
                      Edit
                    </button>
                    {c.status === "active" ? (
                      <button className="btn-secondary text-red-600" onClick={() => setStatus(c, "archived")}>Archive</button>
                    ) : (
                      <button className="btn-secondary" onClick={() => setStatus(c, "active")}>Reactivate</button>
                    )}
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

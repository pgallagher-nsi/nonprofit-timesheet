"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { AppUser, ProjectCode, ProjectLoe } from "@/types";

const emptyForm = { user_id: "", project_code_id: "", max_percent: "" };

export default function LoePage() {
  const { toast } = useToast();
  const [loe, setLoe] = useState<ProjectLoe[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [codes, setCodes] = useState<ProjectCode[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [editing, setEditing] = useState<{ id: string; max_percent: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [l, u, c] = await Promise.all([
        jfetch<{ loe: ProjectLoe[] }>("/api/admin/loe"),
        jfetch<{ users: AppUser[] }>("/api/admin/users"),
        jfetch<{ projectCodes: ProjectCode[] }>("/api/admin/project-codes"),
      ]);
      setLoe(l.loe);
      setUsers(u.users.filter((x) => x.is_active));
      setCodes(c.projectCodes.filter((x) => x.status === "active"));
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function add(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await jfetch("/api/admin/loe", {
        method: "POST",
        body: JSON.stringify({
          user_id: form.user_id,
          project_code_id: form.project_code_id,
          max_percent: Number(form.max_percent),
        }),
      });
      toast("success", "Level of effort cap added.");
      setForm(emptyForm);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function saveEdit(id: string) {
    if (!editing) return;
    try {
      await jfetch(`/api/admin/loe/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ max_percent: Number(editing.max_percent) }),
      });
      toast("success", "Cap updated.");
      setEditing(null);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  async function remove(l: ProjectLoe) {
    const name = l.users?.full_name ?? "this employee";
    const code = l.project_codes?.name ?? "this code";
    if (!confirm(`Remove the cap for ${name} on ${code}? They will be unconstrained on that code.`)) return;
    try {
      await jfetch(`/api/admin/loe/${l.id}`, { method: "DELETE" });
      toast("success", "Cap removed.");
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Level of Effort</h1>
      <p className="mt-1 text-sm text-slate-500">
        Set the maximum percentage of a pay period an employee may bill to a project code. Submission
        is blocked if an employee exceeds their cap. Employees with no cap on a code are unconstrained.
      </p>

      <form onSubmit={add} className="card mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-56 flex-1">
          <label className="text-xs font-medium text-slate-600">Employee</label>
          <select className="input mt-1" required value={form.user_id}
            onChange={(e) => setForm({ ...form, user_id: e.target.value })}>
            <option value="">— select employee —</option>
            {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
          </select>
        </div>
        <div className="min-w-56 flex-1">
          <label className="text-xs font-medium text-slate-600">Project code</label>
          <select className="input mt-1" required value={form.project_code_id}
            onChange={(e) => setForm({ ...form, project_code_id: e.target.value })}>
            <option value="">— select project code —</option>
            {codes.map((c) => <option key={c.id} value={c.id}>{c.short_code} — {c.name}</option>)}
          </select>
        </div>
        <div className="w-32">
          <label className="text-xs font-medium text-slate-600">Max %</label>
          <input className="input mt-1" type="number" min={0.01} max={100} step={0.01} required
            placeholder="25" value={form.max_percent}
            onChange={(e) => setForm({ ...form, max_percent: e.target.value })} />
        </div>
        <button className="btn-primary" disabled={submitting}>
          {submitting ? "Adding…" : "Add cap"}
        </button>
      </form>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Employee</th>
              <th className="th">Project code</th>
              <th className="th">Max %</th>
              <th className="th">≈ in an 80-hr period</th>
              <th className="th"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={5}>Loading…</td></tr>
            ) : loe.length === 0 ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={5}>No caps yet — add the first above.</td></tr>
            ) : (
              loe.map((l) => (
                <tr key={l.id}>
                  <td className="td font-medium">{l.users?.full_name ?? "—"}</td>
                  <td className="td">{l.project_codes?.short_code} — {l.project_codes?.name}</td>
                  <td className="td">
                    {editing?.id === l.id ? (
                      <span className="flex items-center gap-2">
                        <input className="input w-24" type="number" min={0.01} max={100} step={0.01}
                          value={editing.max_percent}
                          onChange={(e) => setEditing({ id: l.id, max_percent: e.target.value })} />
                        <button className="btn-primary" onClick={() => saveEdit(l.id)}>Save</button>
                        <button className="btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
                      </span>
                    ) : (
                      `${Number(l.max_percent)}%`
                    )}
                  </td>
                  <td className="td text-slate-500">{((Number(l.max_percent) / 100) * 80).toFixed(2)} hrs</td>
                  <td className="td whitespace-nowrap">
                    {editing?.id !== l.id && (
                      <button className="btn-secondary mr-2"
                        onClick={() => setEditing({ id: l.id, max_percent: String(Number(l.max_percent)) })}>
                        Edit
                      </button>
                    )}
                    <button className="btn-secondary text-red-600" onClick={() => remove(l)}>Remove</button>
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

"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { TimeCategory } from "@/types";

export default function TimeCategoriesPage() {
  const { toast } = useToast();
  const [cats, setCats] = useState<TimeCategory[]>([]);
  const [loading, setLoading] = useState(true);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await jfetch<{ timeCategories: TimeCategory[] }>("/api/admin/time-categories");
      setCats(data.timeCategories);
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
    try {
      await jfetch("/api/admin/time-categories", { method: "POST", body: JSON.stringify({ name }) });
      toast("success", "Charge code added.");
      setName("");
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  async function patch(id: string, body: Record<string, unknown>, msg: string) {
    try {
      await jfetch(`/api/admin/time-categories/${id}`, { method: "PATCH", body: JSON.stringify(body) });
      toast("success", msg);
      setRenaming(null);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Charge codes</h1>
      <p className="mt-1 text-sm text-slate-500">
        Non-project time (G&amp;A, leave, holidays). Archived charge codes disappear from employee
        dropdowns; historical data is preserved.
      </p>

      <form onSubmit={add} className="card mt-4 flex items-end gap-3">
        <div className="flex-1">
          <label className="text-xs font-medium text-slate-600">New charge code name</label>
          <input className="input mt-1" required value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <button className="btn-primary">Add charge code</button>
      </form>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Name</th>
              <th className="th">Type</th>
              <th className="th">Status</th>
              <th className="th"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={4}>Loading…</td></tr>
            ) : (
              cats.map((c) => (
                <tr key={c.id} className={c.status === "archived" ? "opacity-60" : ""}>
                  <td className="td font-medium">
                    {renaming?.id === c.id ? (
                      <span className="flex gap-2">
                        <input className="input w-64" value={renaming.name}
                          onChange={(e) => setRenaming({ id: c.id, name: e.target.value })} />
                        <button className="btn-primary" onClick={() => patch(c.id, { name: renaming.name }, "Charge code renamed.")}>
                          Save
                        </button>
                        <button className="btn-secondary" onClick={() => setRenaming(null)}>Cancel</button>
                      </span>
                    ) : (
                      c.name
                    )}
                  </td>
                  <td className="td text-slate-500">{c.is_system_default ? "Default" : "Custom"}</td>
                  <td className="td">
                    <span className={`badge ${c.status === "active" ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-500"}`}>
                      {c.status}
                    </span>
                  </td>
                  <td className="td whitespace-nowrap">
                    {renaming?.id !== c.id && (
                      <button className="btn-secondary mr-2" onClick={() => setRenaming({ id: c.id, name: c.name })}>
                        Rename
                      </button>
                    )}
                    {c.status === "active" ? (
                      <button className="btn-secondary text-red-600"
                        onClick={() => patch(c.id, { status: "archived" }, "Charge code archived — historical data preserved.")}>
                        Archive
                      </button>
                    ) : (
                      <button className="btn-secondary"
                        onClick={() => patch(c.id, { status: "active" }, "Charge code reactivated.")}>
                        Reactivate
                      </button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <p className="mt-3 text-xs text-slate-400">
        Note: the &quot;Holiday&quot; charge code is used to auto-fill federal holidays on timesheets.
        If you archive or rename it, holiday auto-fill will stop working.
      </p>
    </div>
  );
}

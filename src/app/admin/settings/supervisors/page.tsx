"use client";

import { useCallback, useEffect, useState } from "react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { AppUser, EmployeeSupervisor } from "@/types";

export default function SupervisorsPage() {
  const { toast } = useToast();
  const [users, setUsers] = useState<AppUser[]>([]);
  const [map, setMap] = useState<Record<string, string>>({}); // user_id -> supervisor_id
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [u, s] = await Promise.all([
        jfetch<{ users: AppUser[] }>("/api/admin/users"),
        jfetch<{ supervisors: EmployeeSupervisor[] }>("/api/admin/supervisors"),
      ]);
      setUsers(u.users.filter((x) => x.is_active));
      const m: Record<string, string> = {};
      s.supervisors.forEach((row) => (m[row.user_id] = row.supervisor_id));
      setMap(m);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function assign(userId: string, supervisorId: string) {
    setSavingId(userId);
    try {
      if (!supervisorId) {
        await jfetch(`/api/admin/supervisors/${userId}`, { method: "DELETE" });
        setMap((m) => {
          const next = { ...m };
          delete next[userId];
          return next;
        });
        toast("success", "Supervisor removed.");
      } else {
        await jfetch("/api/admin/supervisors", {
          method: "POST",
          body: JSON.stringify({ user_id: userId, supervisor_id: supervisorId }),
        });
        setMap((m) => ({ ...m, [userId]: supervisorId }));
        toast("success", "Supervisor assigned.");
      }
    } catch (err) {
      toast("error", (err as Error).message);
      await load(); // resync on failure
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Supervisors</h1>
      <p className="mt-1 text-sm text-slate-500">
        Assign each employee an approving supervisor for leave requests. A supervisor may be any
        active user (they do not need to be an admin). Employees without a supervisor cannot submit
        leave requests. Admins can approve any request as a backup.
      </p>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Employee</th>
              <th className="th">Supervisor</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={2}>Loading…</td></tr>
            ) : users.length === 0 ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={2}>No active users.</td></tr>
            ) : (
              users.map((u) => (
                <tr key={u.id}>
                  <td className="td font-medium">
                    {u.full_name}
                    <span className="ml-2 text-xs text-slate-400">{u.email}</span>
                  </td>
                  <td className="td">
                    <select
                      className="input max-w-xs"
                      disabled={savingId === u.id}
                      value={map[u.id] ?? ""}
                      onChange={(e) => assign(u.id, e.target.value)}
                    >
                      <option value="">— none —</option>
                      {users
                        .filter((s) => s.id !== u.id)
                        .map((s) => (
                          <option key={s.id} value={s.id}>{s.full_name}</option>
                        ))}
                    </select>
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

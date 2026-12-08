"use client";

import { useCallback, useEffect, useState, FormEvent } from "react";
import { useSession } from "next-auth/react";
import { jfetch } from "@/lib/clientFetch";
import { useToast } from "@/components/Toast";
import { AppUser } from "@/types";

export default function UsersPage() {
  const { toast } = useToast();
  const { data: session } = useSession();
  const myId = session?.user?.id;
  const [users, setUsers] = useState<AppUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState({ full_name: "", email: "", role: "employee" });
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const data = await jfetch<{ users: AppUser[] }>("/api/admin/users");
      setUsers(data.users);
    } catch (e) {
      toast("error", (e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    load();
  }, [load]);

  async function addUser(e: FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    try {
      await jfetch("/api/admin/users", { method: "POST", body: JSON.stringify(form) });
      toast("success", `${form.full_name} provisioned. They can now sign in with Microsoft.`);
      setForm({ full_name: "", email: "", role: "employee" });
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    } finally {
      setSubmitting(false);
    }
  }

  async function setActive(u: AppUser, is_active: boolean) {
    if (!is_active && !confirm(`Deactivate ${u.full_name}? They will immediately lose access.`)) return;
    try {
      await jfetch(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ is_active }) });
      toast("success", `${u.full_name} ${is_active ? "reactivated" : "deactivated"}.`);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  async function setRole(u: AppUser, role: "employee" | "admin") {
    if (role === u.role) return;
    const note = role === "admin" ? " Admins can approve timesheets and manage all settings." : "";
    if (!confirm(`Change ${u.full_name}'s role to ${role}?${note}`)) return;
    try {
      await jfetch(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ role }) });
      toast("success", `${u.full_name} is now ${role === "admin" ? "an admin" : "an employee"}.`);
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  // Leave balance checkers confirm an employee has enough leave after the
  // supervisor approves (balances are kept in HR's own records).
  async function setLeaveChecker(u: AppUser, is_leave_checker: boolean) {
    try {
      await jfetch(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ is_leave_checker }) });
      toast(
        "success",
        `${u.full_name} ${is_leave_checker ? "now does" : "no longer does"} leave balance checks.`
      );
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  // Payroll reviewers sign off each pay period as reviewed for payroll and can
  // read every timesheet in it (they cannot approve).
  async function setPayrollReviewer(u: AppUser, is_payroll_reviewer: boolean) {
    try {
      await jfetch(`/api/admin/users/${u.id}`, { method: "PATCH", body: JSON.stringify({ is_payroll_reviewer }) });
      toast(
        "success",
        `${u.full_name} ${is_payroll_reviewer ? "is now" : "is no longer"} a payroll reviewer.`
      );
      await load();
    } catch (err) {
      toast("error", (err as Error).message);
    }
  }

  return (
    <div>
      <h1 className="text-xl font-semibold">Users</h1>
      <p className="mt-1 text-sm text-slate-500">
        Users sign in with their Microsoft 365 account. The email here must match their
        Microsoft sign-in email exactly.
      </p>

      <form onSubmit={addUser} className="card mt-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <label className="text-xs font-medium text-slate-600">Full name</label>
          <input className="input mt-1" required value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })} />
        </div>
        <div className="min-w-64 flex-1">
          <label className="text-xs font-medium text-slate-600">Email (Microsoft 365)</label>
          <input className="input mt-1" type="email" required value={form.email}
            onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </div>
        <div>
          <label className="text-xs font-medium text-slate-600">Role</label>
          <select className="input mt-1" value={form.role}
            onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="employee">Employee</option>
            <option value="admin">Admin</option>
          </select>
        </div>
        <button className="btn-primary" disabled={submitting}>
          {submitting ? "Adding…" : "Add user"}
        </button>
      </form>

      <div className="card mt-4 overflow-x-auto p-0">
        <table className="w-full">
          <thead className="border-b border-slate-200 bg-slate-50">
            <tr>
              <th className="th">Name</th>
              <th className="th">Email</th>
              <th className="th">Role</th>
              <th className="th" title="Confirms the employee has enough leave after the supervisor approves">
                Leave balance checker
              </th>
              <th className="th" title="Signs off each pay period as reviewed for payroll; can read every timesheet">
                Payroll reviewer
              </th>
              <th className="th">Status</th>
              <th className="th"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {loading ? (
              <tr><td className="td py-6 text-center text-slate-400" colSpan={7}>Loading…</td></tr>
            ) : (
              users.map((u) => (
                <tr key={u.id}>
                  <td className="td font-medium">{u.full_name}</td>
                  <td className="td">{u.email}</td>
                  <td className="td">
                    <select
                      className="input w-32"
                      value={u.role}
                      disabled={u.id === myId}
                      title={u.id === myId ? "You can't change your own role" : ""}
                      onChange={(e) => setRole(u, e.target.value as "employee" | "admin")}
                    >
                      <option value="employee">Employee</option>
                      <option value="admin">Admin</option>
                    </select>
                  </td>
                  <td className="td">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={u.is_leave_checker === true}
                      onChange={(e) => setLeaveChecker(u, e.target.checked)}
                      aria-label={`${u.full_name} does leave balance checks`}
                    />
                  </td>
                  <td className="td">
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={u.is_payroll_reviewer === true}
                      onChange={(e) => setPayrollReviewer(u, e.target.checked)}
                      aria-label={`${u.full_name} is a payroll reviewer`}
                    />
                  </td>
                  <td className="td">
                    <span className={`badge ${u.is_active ? "bg-green-100 text-green-800" : "bg-slate-100 text-slate-500"}`}>
                      {u.is_active ? "Active" : "Deactivated"}
                    </span>
                  </td>
                  <td className="td">
                    {u.is_active ? (
                      <button className="btn-secondary text-red-600" onClick={() => setActive(u, false)}>
                        Deactivate
                      </button>
                    ) : (
                      <button className="btn-secondary" onClick={() => setActive(u, true)}>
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
    </div>
  );
}

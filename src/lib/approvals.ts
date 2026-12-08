// Approval routing for timesheets AND leave. The approver is the employee's
// CURRENT supervisor from employee_supervisors, looked up at request time, so
// reassigning a supervisor moves pending items automatically. Any admin may
// also act as backup. Nobody may review their own timesheet or leave.
// (leave_requests.supervisor_id still records who it was routed to at submit,
// as history only; it no longer decides who may approve.)

import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { AppUser, SupervisorInfo, TimesheetAccess } from "@/types";

/**
 * Every employee -> supervisor mapping, keyed by employee id. Includes the
 * supervisor's active flag so a deactivated supervisor can be flagged.
 */
export async function getSupervisorMap(): Promise<Map<string, SupervisorInfo>> {
  const { data, error } = await supabaseAdmin()
    .from("employee_supervisors")
    .select("user_id, supervisor:users!supervisor_id(id, full_name, email, is_active)");
  if (error) throw new Error(error.message);
  const map = new Map<string, SupervisorInfo>();
  for (const row of data ?? []) {
    const s = row.supervisor as unknown as SupervisorInfo | null;
    if (s) map.set(row.user_id as string, s);
  }
  return map;
}

/** One employee's current supervisor (active or not), or null if none is assigned. */
export async function getCurrentSupervisor(employeeId: string): Promise<SupervisorInfo | null> {
  const { data, error } = await supabaseAdmin()
    .from("employee_supervisors")
    .select("supervisor:users!supervisor_id(id, full_name, email, is_active)")
    .eq("user_id", employeeId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  return (data?.supervisor as unknown as SupervisorInfo | null) ?? null;
}

/**
 * Pure access decision, shared by the API routes.
 * `supervisor` is the employee's current supervisor (null if none assigned).
 */
export function decideAccess(
  viewer: Pick<AppUser, "id" | "role">,
  employeeId: string,
  supervisor: SupervisorInfo | null
): TimesheetAccess {
  const isOwner = viewer.id === employeeId;
  const isAdmin = viewer.role === "admin";
  const isAssignedApprover = !!supervisor && supervisor.id === viewer.id;
  const canReview = !isOwner && (isAssignedApprover || isAdmin);
  return {
    supervisor,
    isOwner,
    isAssignedApprover,
    canView: isOwner || isAdmin || isAssignedApprover,
    canReview,
    isBackup: canReview && !isAssignedApprover,
    // Reopening an approved timesheet: admins only, never their own.
    canReopen: isAdmin && !isOwner,
  };
}

export async function getApprovalAccess(
  viewer: Pick<AppUser, "id" | "role">,
  employeeId: string
): Promise<TimesheetAccess> {
  return decideAccess(viewer, employeeId, await getCurrentSupervisor(employeeId));
}

/** True if the user supervises at least one employee. */
export async function supervisesAnyone(userId: string): Promise<boolean> {
  const { count, error } = await supabaseAdmin()
    .from("employee_supervisors")
    .select("user_id", { count: "exact", head: true })
    .eq("supervisor_id", userId);
  if (error) throw new Error(error.message);
  return (count ?? 0) > 0;
}

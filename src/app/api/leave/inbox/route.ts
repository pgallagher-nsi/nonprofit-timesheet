import { NextResponse } from "next/server";
import { requireUser, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSupervisorMap } from "@/lib/approvals";
import { ACTIVE_LEAVE_STATUSES, canBalanceCheck, isLeaveChecker, leaveToday } from "@/lib/leaveRules";

export const dynamic = "force-dynamic";

/**
 * GET /api/leave/inbox — the leave half of the Approvals page. Order:
 * leave balance check first, then the supervisor.
 *  - `awaitingCheck`: requests awaiting the leave balance check, for checkers
 *    and admins (backup), excluding the viewer's own. Each row carries
 *    `otherOpen`: that employee's other open or upcoming approved requests, so
 *    two requests are not checked against the same balance.
 *  - `requests`: requests awaiting supervisor approval (balance confirmed), with
 *    `checker` (who did the check) for display beside the checker's note.
 *  - `approved`: fully approved requests still upcoming (end_date >= today),
 *    which can be cancelled if plans change. Ended approved leave is in
 *    GET /api/leave/past-approved (admins only).
 * Scope of `requests`/`approved`: employees whose CURRENT supervisor is the
 * viewer, or everything for an admin. Each row carries `supervisor` (the
 * current one) so the page can split "mine" from admin backup.
 * Returns `{ requests, approved, awaitingCheck, isApprover, isChecker }`.
 */
export async function GET() {
  try {
    const user = await requireUser();
    const isAdmin = user.role === "admin";
    const isChecker = isLeaveChecker(user);
    // US Eastern date, the same cut-off as GET /api/leave/past-approved, so a
    // request is in exactly one of the two lists.
    const today = leaveToday();
    const select =
      "*, time_categories(name), users!user_id(full_name, email), reviewer:users!reviewed_by(full_name), checker:users!balance_checked_by(full_name)";
    const sb = supabaseAdmin();

    const [pending, approved, awaiting, supervisors] = await Promise.all([
      sb.from("leave_requests").select(select).eq("status", "pending").order("balance_checked_at", { ascending: true }),
      sb
        .from("leave_requests")
        .select(select)
        .eq("status", "approved")
        .gte("end_date", today)
        .order("start_date", { ascending: true }),
      // The check queue, past dates included: they still need a decision.
      sb
        .from("leave_requests")
        .select(select)
        .eq("status", "awaiting_balance_check")
        .order("created_at", { ascending: true }),
      getSupervisorMap(),
    ]);
    if (pending.error) throw new Error(pending.error.message);
    if (approved.error) throw new Error(approved.error.message);
    if (awaiting.error) throw new Error(awaiting.error.message);

    const withSupervisor = <T extends { user_id: string }>(rows: T[] | null) =>
      (rows ?? []).map((r) => ({ ...r, supervisor: supervisors.get(r.user_id) ?? null }));
    const scope = <T extends { user_id: string }>(rows: T[] | null) =>
      withSupervisor(rows).filter((r) => isAdmin || r.supervisor?.id === user.id);

    // Shared by all checkers (first decision wins); admins see it as backup.
    // canBalanceCheck leaves out the viewer's own request.
    const checkRows = withSupervisor(awaiting.data).filter((r) => canBalanceCheck(user, r.user_id));

    // Each employee's other open or upcoming approved requests, shown to the checker.
    const employeeIds = Array.from(new Set(checkRows.map((r) => r.user_id)));
    type OpenRow = {
      id: string;
      user_id: string;
      status: string;
      start_date: string;
      end_date: string;
      total_hours: number;
      time_categories: { name: string } | null;
    };
    let open: OpenRow[] = [];
    if (employeeIds.length) {
      const { data, error } = await sb
        .from("leave_requests")
        .select("id, user_id, status, start_date, end_date, total_hours, time_categories(name)")
        .in("user_id", employeeIds)
        .in("status", ACTIVE_LEAVE_STATUSES)
        .gte("end_date", today)
        .order("start_date", { ascending: true });
      if (error) throw new Error(error.message);
      open = (data ?? []) as unknown as OpenRow[];
    }
    const awaitingCheck = checkRows.map((r) => ({
      ...r,
      otherOpen: open
        .filter((o) => o.user_id === r.user_id && o.id !== r.id)
        .map((o) => ({
          id: o.id,
          status: o.status,
          start_date: o.start_date,
          end_date: o.end_date,
          total_hours: o.total_hours,
          category: o.time_categories?.name ?? "Leave",
        })),
    }));

    // Whether this user supervises anyone or checks leave (so the Approvals
    // view shows even when every list is momentarily empty).
    const isApprover = isAdmin || isChecker || [...supervisors.values()].some((s) => s.id === user.id);

    return NextResponse.json({
      requests: scope(pending.data),
      approved: scope(approved.data),
      awaitingCheck,
      isApprover,
      isChecker,
    });
  } catch (err) {
    return handleError(err);
  }
}

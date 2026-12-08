import { NextResponse } from "next/server";
import { requireUser, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { isLeaveChecker } from "@/lib/leaveRules";
import { canViewPayroll } from "@/lib/payrollRules";

export const dynamic = "force-dynamic";

/**
 * GET /api/approvals/summary — drives the nav "Approvals" link and badge.
 * `pending` counts only items where the viewer is the ASSIGNED approver:
 * submitted timesheets and pending leave of their current reports, plus, for a
 * leave balance checker, leave awaiting the check. Admin backup items are
 * deliberately not counted.
 */
export async function GET() {
  try {
    const user = await requireUser();
    const sb = supabaseAdmin();

    const { data: reports, error: repErr } = await sb
      .from("employee_supervisors")
      .select("user_id")
      .eq("supervisor_id", user.id);
    if (repErr) throw new Error(repErr.message);
    const reportIds = (reports ?? []).map((r) => r.user_id as string);

    let pending = 0;
    if (reportIds.length) {
      const [ts, leave] = await Promise.all([
        sb
          .from("timesheets")
          .select("id", { count: "exact", head: true })
          .eq("status", "submitted")
          .in("user_id", reportIds),
        sb
          .from("leave_requests")
          .select("id", { count: "exact", head: true })
          .eq("status", "pending")
          .in("user_id", reportIds),
      ]);
      if (ts.error) throw new Error(ts.error.message);
      if (leave.error) throw new Error(leave.error.message);
      pending = (ts.count ?? 0) + (leave.count ?? 0);
    }

    // Leave balance checkers also count every request awaiting the check
    // (shared queue), except their own. Admin backup is not counted.
    const isChecker = isLeaveChecker(user);
    if (isChecker) {
      const { count, error } = await sb
        .from("leave_requests")
        .select("id", { count: "exact", head: true })
        .eq("status", "awaiting_balance_check")
        .neq("user_id", user.id);
      if (error) throw new Error(error.message);
      pending += count ?? 0;
    }

    const isApprover = user.role === "admin" || isChecker || reportIds.length > 0;
    // Drives the nav "Payroll review" link (reviewers, and admins read-only).
    return NextResponse.json({ isApprover, pending, canViewPayroll: canViewPayroll(user) });
  } catch (err) {
    return handleError(err);
  }
}

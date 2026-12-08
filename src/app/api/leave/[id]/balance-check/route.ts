import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  logLeaveAudit,
  notifyEmployeeOfDecision,
  notifySupervisorOfCheckedRequest,
} from "@/lib/leaveService";
import { getCurrentSupervisor } from "@/lib/approvals";
import { canBalanceCheck, statusAfterBalanceConfirmed } from "@/lib/leaveRules";

export const dynamic = "force-dynamic";

/**
 * POST /api/leave/[id]/balance-check { action: "confirm"|"reject", comment? }
 * The LEAVE BALANCE CHECK, the FIRST step. Done by a leave balance checker
 * (Settings > Users) or any admin as backup, never on their own request.
 * Balances live in HR's own records; the app records who checked, when, and
 * an optional note about the balance available.
 *  - confirm -> pending (awaiting supervisor approval); the supervisor is
 *    emailed with the checker's name and note. (A request the supervisor had
 *    already approved under the old order goes straight to approved instead.)
 *  - reject (reason required) -> rejected; the employee is emailed the reason
 *    and the supervisor is not told.
 * First decision wins (409 otherwise).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { action, comment } = await req.json();

    const { data: request, error: loadErr } = await supabaseAdmin()
      .from("leave_requests")
      .select("*, time_categories(name), users!user_id(full_name, email)")
      .eq("id", params.id)
      .maybeSingle();
    if (loadErr) throw new Error(loadErr.message);
    if (!request) return jsonError(404, "Leave request not found.");

    if (request.user_id === user.id) {
      return jsonError(403, "You cannot do the leave balance check on your own request.");
    }
    if (!canBalanceCheck(user, request.user_id)) {
      return jsonError(403, "Only a leave balance checker or an admin can do the leave balance check.");
    }
    if (request.status !== "awaiting_balance_check") {
      return jsonError(409, "Only a request awaiting the leave balance check can be checked.");
    }
    if (action !== "confirm" && action !== "reject") {
      return jsonError(400, "action must be 'confirm' or 'reject'.");
    }
    const text = typeof comment === "string" ? comment.trim() : "";
    if (action === "reject" && !text) {
      return jsonError(400, "A rejection reason is required.");
    }
    if (text.length > 500) return jsonError(400, "The note must be 500 characters or fewer.");

    const newStatus = action === "confirm" ? statusAfterBalanceConfirmed(request) : "rejected";
    const { data: updated, error } = await supabaseAdmin()
      .from("leave_requests")
      .update({
        status: newStatus,
        balance_checked_by: user.id,
        balance_checked_at: new Date().toISOString(),
        balance_check_comment: text || null,
      })
      .eq("id", params.id)
      .eq("status", "awaiting_balance_check")
      .select("id");
    if (error) throw new Error(error.message);
    // Checkers share one queue; only the first decision lands.
    if (!updated?.length) {
      return jsonError(409, "This request has already been checked, withdrawn or cancelled. Refresh to see its current status.");
    }

    await logLeaveAudit(
      params.id,
      user.id,
      action === "confirm" ? "balance_confirmed" : "balance_rejected",
      "awaiting_balance_check",
      newStatus,
      text || null
    );

    // Best-effort emails: to the supervisor when it moves on to them, otherwise
    // to the employee with the outcome (a rejection, or the old-order approval).
    const employee = request.users as { full_name: string; email: string } | null;
    const details = {
      employeeName: employee?.full_name ?? "An employee",
      category: request.time_categories?.name ?? "Leave",
      startDate: request.start_date,
      endDate: request.end_date,
      businessDays: request.business_days,
      hoursPerDay: Number(request.hours_per_day),
      totalHours: Number(request.total_hours),
      note: request.note,
    };
    if (newStatus === "pending") {
      // With no active supervisor, nobody is emailed; admins see it as backup.
      const supervisor = await getCurrentSupervisor(request.user_id);
      if (supervisor?.is_active && supervisor.email) {
        await notifySupervisorOfCheckedRequest(supervisor.email, user.full_name, details, text || null);
      }
    } else if (employee?.email) {
      const outcome = newStatus === "approved" ? "approved" : "rejected";
      await notifyEmployeeOfDecision(employee.email, params.id, outcome, details, text || null);
    }

    return NextResponse.json({ status: newStatus });
  } catch (err) {
    return handleError(err);
  }
}

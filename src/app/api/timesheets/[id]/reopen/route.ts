import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { getTimesheetWithPeriod, loadEntries } from "@/lib/timesheetService";
import { getApprovalAccess } from "@/lib/approvals";
import { notifyOfTimesheetReopen } from "@/lib/timesheetEmail";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { TimesheetSnapshot } from "@/types";

export const dynamic = "force-dynamic";

/**
 * POST /api/timesheets/[id]/reopen { reason }
 * An admin reopens an APPROVED timesheet for correction,
 * never their own. No time limit; allowed after the period's payroll sign-off
 * (the page warns, and the re-approval then shows "approved after sign-off").
 *  1. The approved version (entries, notes, who approved it and when) is copied
 *     into a "reopened" audit row (migration 012), because saving a draft
 *     replaces every entry.
 *  2. The timesheet returns to DRAFT with the reason as the reviewer comment,
 *     so the employee sees "Rejected (awaiting resubmission)", corrects it and
 *     resubmits; the supervisor approves it again as usual.
 *  3. The employee, their current supervisor and the payroll reviewers are
 *     emailed (deduped; the admin who reopened it is left out).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { reason } = await req.json();
    const { timesheet, period } = await getTimesheetWithPeriod(params.id);

    const access = await getApprovalAccess(user, timesheet.user_id);
    if (access.isOwner) {
      return jsonError(403, "You cannot reopen your own timesheet. Ask another admin.");
    }
    if (!access.canReopen) return jsonError(403, "Only an admin can reopen an approved timesheet.");
    if (timesheet.status !== "approved") {
      return jsonError(409, "Only an approved timesheet can be reopened.");
    }
    if (typeof reason !== "string" || !reason.trim()) {
      return jsonError(400, "A reason for reopening is required.");
    }
    const why = reason.trim();
    const sb = supabaseAdmin();

    // The approved version, taken before anything changes.
    let approvedByName: string | null = null;
    if (timesheet.reviewed_by) {
      const { data } = await sb.from("users").select("full_name").eq("id", timesheet.reviewed_by).maybeSingle();
      approvedByName = (data?.full_name as string | undefined) ?? null;
    }
    const snapshot: TimesheetSnapshot = {
      approved_at: timesheet.reviewed_at,
      approved_by: timesheet.reviewed_by,
      approved_by_name: approvedByName,
      employee_note: timesheet.employee_note,
      code_notes: timesheet.code_notes ?? {},
      entries: await loadEntries(params.id),
    };

    // Back to draft, only if still approved (two admins cannot both reopen it).
    const now = new Date().toISOString();
    const { data: updated, error } = await sb
      .from("timesheets")
      .update({ status: "draft", reviewed_at: now, reviewed_by: user.id, reviewer_comment: why })
      .eq("id", params.id)
      .eq("status", "approved")
      .select("id");
    if (error) throw new Error(error.message);
    if (!updated?.length) {
      return jsonError(409, "This timesheet has changed since you loaded it. Refresh to see its current status.");
    }

    // The audit row holds the only copy of the approved hours, so it must be
    // written. If it fails, put the timesheet back exactly as it was.
    const { error: auditErr } = await sb.from("timesheet_audit_log").insert({
      timesheet_id: params.id,
      actor_id: user.id,
      action: "reopened",
      from_status: "approved",
      to_status: "draft",
      comment: why,
      snapshot,
    });
    if (auditErr) {
      await sb
        .from("timesheets")
        .update({
          status: "approved",
          reviewed_at: timesheet.reviewed_at,
          reviewed_by: timesheet.reviewed_by,
          reviewer_comment: timesheet.reviewer_comment,
        })
        .eq("id", params.id)
        .eq("status", "draft");
      throw new Error(`Could not save the approved version, so nothing was changed (${auditErr.message}).`);
    }

    // Emails: employee, current supervisor, payroll reviewers. Deduped; the
    // admin who reopened it is left out.
    const employee = timesheet.users;
    const employeeName = employee?.full_name ?? "An employee";
    const skip = new Set([user.email?.toLowerCase()]);
    if (employee?.email && !skip.has(employee.email.toLowerCase())) {
      await notifyOfTimesheetReopen(employee.email, "employee", employeeName, period, params.id, user.full_name, why);
      skip.add(employee.email.toLowerCase());
    }
    const others = new Set<string>();
    if (access.supervisor?.is_active && access.supervisor.email) others.add(access.supervisor.email.toLowerCase());
    const { data: reviewers, error: revErr } = await sb
      .from("users")
      .select("email")
      .eq("is_payroll_reviewer", true)
      .eq("is_active", true);
    // The reopen has happened; a lookup failure only costs those emails.
    if (revErr) console.error("Reopen: payroll reviewer lookup failed:", revErr.message);
    for (const r of reviewers ?? []) if (r.email) others.add((r.email as string).toLowerCase());
    for (const to of others) {
      if (!skip.has(to)) await notifyOfTimesheetReopen(to, "other", employeeName, period, params.id, user.full_name, why);
    }

    return NextResponse.json({ status: "draft" });
  } catch (err) {
    return handleError(err);
  }
}

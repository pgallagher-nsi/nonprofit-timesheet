import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError, logAudit } from "@/lib/apiHelpers";
import { getTimesheetWithPeriod } from "@/lib/timesheetService";
import { getApprovalAccess } from "@/lib/approvals";
import { notifyEmployeeOfTimesheetDecision } from "@/lib/timesheetEmail";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * POST /api/timesheets/[id]/review { action: "approve"|"reject", comment? }
 * Approver = the employee's CURRENT supervisor (looked up now, not at submit),
 * or any admin as backup. Nobody may review their own timesheet, admins included.
 *  - approve: optional comment; record locked (only an admin can reopen it
 *    for correction, POST /api/timesheets/[id]/reopen)
 *  - reject: comment required (any length); returns to DRAFT so the
 *    employee can correct and resubmit
 * Every action is written to the permanent audit log (2 CFR 200), and the
 * employee is emailed (best-effort).
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { action, comment } = await req.json();
    const { timesheet, period } = await getTimesheetWithPeriod(params.id);

    // Segregation of duties: no one approves their own timesheet.
    const access = await getApprovalAccess(user, timesheet.user_id);
    if (access.isOwner) {
      return jsonError(403, "You cannot review your own timesheet. It must be approved by your supervisor or an admin.");
    }
    if (!access.canReview) return jsonError(403, "You are not the approver for this timesheet.");

    if (timesheet.status !== "submitted") {
      return jsonError(409, "Only submitted timesheets can be reviewed.");
    }
    if (action !== "approve" && action !== "reject") {
      return jsonError(400, "action must be 'approve' or 'reject'.");
    }
    if (action === "reject" && (!comment || !comment.trim())) {
      return jsonError(400, "A rejection comment is required.");
    }

    const now = new Date().toISOString();
    const newStatus = action === "approve" ? "approved" : "draft";

    const { data: updated, error } = await supabaseAdmin()
      .from("timesheets")
      .update({
        status: newStatus,
        reviewed_at: now,
        reviewed_by: user.id,
        reviewer_comment: comment?.trim() || null,
      })
      .eq("id", params.id)
      .eq("status", "submitted")
      .select("id");
    if (error) throw new Error(error.message);
    // Supervisor and admin can both act on the same timesheet; only the first
    // decision lands. The second gets a clear 409, not a duplicate audit/email.
    if (!updated?.length) {
      return jsonError(409, "This timesheet has already been reviewed or withdrawn. Refresh to see its current status.");
    }

    await logAudit(
      params.id,
      user.id,
      action === "approve" ? "approved" : "rejected",
      "submitted",
      newStatus,
      comment?.trim() || null
    );

    if (timesheet.users?.email) {
      await notifyEmployeeOfTimesheetDecision(
        timesheet.users.email,
        action === "approve" ? "approved" : "rejected",
        period,
        params.id,
        user.full_name,
        comment?.trim() || null
      );
    }

    return NextResponse.json({ status: newStatus });
  } catch (err) {
    return handleError(err);
  }
}

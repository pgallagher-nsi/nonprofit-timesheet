import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError, logAudit } from "@/lib/apiHelpers";
import { getTimesheetWithPeriod } from "@/lib/timesheetService";
import { getCurrentSupervisor } from "@/lib/approvals";
import { notifySupervisorOfEditRequest } from "@/lib/timesheetEmail";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * POST /api/timesheets/[id]/request-edit
 * Returns a SUBMITTED timesheet to DRAFT. The supervisor is emailed, and the
 * audit event also surfaces on the admin dashboard's activity feed.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { timesheet, period } = await getTimesheetWithPeriod(params.id);
    if (timesheet.user_id !== user.id) return jsonError(403, "Not your timesheet.");
    if (timesheet.status !== "submitted") {
      return jsonError(409, "Edits can only be requested on submitted timesheets. An approved timesheet can only be reopened for correction by an admin.");
    }

    const { error } = await supabaseAdmin()
      .from("timesheets")
      .update({
        status: "draft",
        request_edit_at: new Date().toISOString(),
        submitted_at: null,
      })
      .eq("id", params.id)
      .eq("status", "submitted");
    if (error) throw new Error(error.message);

    await logAudit(params.id, user.id, "request_edit", "submitted", "draft");

    const supervisor = await getCurrentSupervisor(timesheet.user_id);
    if (supervisor?.is_active && supervisor.email) {
      await notifySupervisorOfEditRequest(supervisor.email, user.full_name, period);
    }

    return NextResponse.json({ status: "draft" });
  } catch (err) {
    return handleError(err);
  }
}

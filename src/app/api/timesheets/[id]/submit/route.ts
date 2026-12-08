import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError, logAudit } from "@/lib/apiHelpers";
import { getTimesheetWithPeriod, loadEntries, getUserLoe, getNoteCodes } from "@/lib/timesheetService";
import { missingNotes } from "@/lib/codeNotes";
import { businessDays, periodHasEnded } from "@/lib/dates";
import { validateTimesheet } from "@/lib/validation";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getCurrentSupervisor } from "@/lib/approvals";
import { notifySupervisorOfTimesheetSubmit } from "@/lib/timesheetEmail";

export const dynamic = "force-dynamic";

/**
 * POST /api/timesheets/[id]/submit
 * Hard server-side enforcement of 2 CFR 200.430: every business day must
 * total exactly 8.0 hours and the period must account for 100% of
 * required hours. Submission is blocked otherwise.
 */
export async function POST(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { timesheet, period } = await getTimesheetWithPeriod(params.id);
    if (timesheet.user_id !== user.id) return jsonError(403, "Not your timesheet.");
    if (timesheet.status !== "draft") {
      return jsonError(409, "Only draft timesheets can be submitted.");
    }
    if (!periodHasEnded(period.end_date)) {
      return jsonError(
        409,
        `This pay period ends ${period.end_date}. You can submit on or after that date — timesheets must reflect actual hours worked, not estimates (2 CFR 200.430).`
      );
    }
    const [entries, noteCodes] = await Promise.all([loadEntries(params.id), getNoteCodes()]);
    const missing = missingNotes(entries, noteCodes, timesheet.employee_note, timesheet.code_notes ?? {});
    if (missing.length) {
      return NextResponse.json({ error: missing.join(" "), details: missing }, { status: 422 });
    }

    const bDays = businessDays(period.start_date, period.end_date);
    const loe = await getUserLoe(timesheet.user_id, Number(period.required_hours));
    const loeCaps = loe.map((c) => ({
      projectCodeId: c.project_code_id,
      codeName: c.code_name,
      capHours: c.cap_hours,
      percent: c.max_percent,
    }));

    const result = validateTimesheet(entries, bDays, Number(period.required_hours), loeCaps);
    if (!result.ok) {
      return NextResponse.json(
        { error: "Timesheet does not account for 100% of the pay period.", details: result.errors },
        { status: 422 }
      );
    }

    const { error } = await supabaseAdmin()
      .from("timesheets")
      .update({
        status: "submitted",
        submitted_at: new Date().toISOString(),
        reviewer_comment: null, // prior rejection comment is preserved in the audit log
      })
      .eq("id", params.id)
      .eq("status", "draft");
    if (error) throw new Error(error.message);

    await logAudit(params.id, user.id, "submitted", "draft", "submitted");

    // Email the current supervisor (best-effort). With no active supervisor,
    // nobody is emailed; admins see it flagged on the Approvals backup list.
    const supervisor = await getCurrentSupervisor(timesheet.user_id);
    if (supervisor?.is_active && supervisor.email) {
      await notifySupervisorOfTimesheetSubmit(supervisor.email, user.full_name, period, params.id);
    }

    return NextResponse.json({ submitted: true });
  } catch (err) {
    return handleError(err);
  }
}

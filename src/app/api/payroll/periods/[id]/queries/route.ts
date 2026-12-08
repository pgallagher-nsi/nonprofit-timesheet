import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { isPayrollReviewer, QUERY_MAX, QUERY_MIN } from "@/lib/payrollRules";
import { addPayrollQuery } from "@/lib/payrollService";

export const dynamic = "force-dynamic";

/**
 * POST /api/payroll/periods/[id]/queries { timesheet_id, note } — add a
 * permanent query note to a timesheet in this period. Payroll reviewers only.
 * The fix happens outside the app; queries never block the sign-off.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    if (!isPayrollReviewer(user)) return jsonError(403, "Only payroll reviewers can add queries.");
    const body = await req.json().catch(() => ({}));
    const note = typeof body?.note === "string" ? body.note.trim() : "";
    const timesheetId = typeof body?.timesheet_id === "string" ? body.timesheet_id : "";
    if (!timesheetId) return jsonError(400, "timesheet_id is required.");
    if (note.length < QUERY_MIN || note.length > QUERY_MAX) {
      return jsonError(400, `A query cannot be empty or longer than ${QUERY_MAX} characters.`);
    }
    await addPayrollQuery(params.id, timesheetId, user, note);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}

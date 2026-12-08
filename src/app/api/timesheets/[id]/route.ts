import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { getNoteCodes, getTimesheetDetail, getTimesheetWithPeriod, replaceEntries } from "@/lib/timesheetService";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getApprovalAccess } from "@/lib/approvals";
import { isPayrollReviewer } from "@/lib/payrollRules";
import { cleanCodeNotes, NOTE_MAX } from "@/lib/codeNotes";
import { DayEntry, TimesheetReopening, TimesheetSnapshot } from "@/types";

export const dynamic = "force-dynamic";

/**
 * GET /api/timesheets/[id] — full detail plus the viewer's approval rights.
 * Owner, admin, the employee's current supervisor, or a payroll reviewer
 * (read-only: payroll reviewers get no review rights from this).
 */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const detail = await getTimesheetDetail(params.id);
    const access = await getApprovalAccess(user, detail.timesheet.user_id);
    if (!access.canView && !isPayrollReviewer(user)) {
      return jsonError(403, "You may only view your own timesheets or those of people you supervise.");
    }

    // Reopen history (with the approved version saved each time), and whether
    // the period is signed off for payroll (the Reopen dialog warns).
    const sb = supabaseAdmin();
    const [audit, signoff] = await Promise.all([
      sb
        .from("timesheet_audit_log")
        .select('"timestamp", comment, snapshot, actor:users!actor_id(full_name)')
        .eq("timesheet_id", params.id)
        .eq("action", "reopened")
        .order("timestamp", { ascending: false }),
      sb.from("payroll_signoffs").select("signed_at").eq("pay_period_id", detail.period.id).maybeSingle(),
    ]);
    if (audit.error) throw new Error(audit.error.message);
    if (signoff.error) throw new Error(signoff.error.message);
    const reopenings: TimesheetReopening[] = (audit.data ?? []).map((a) => ({
      at: a.timestamp as string,
      by_name: (a.actor as unknown as { full_name: string } | null)?.full_name ?? "Unknown",
      reason: (a.comment as string | null) ?? null,
      snapshot: (a.snapshot as TimesheetSnapshot | null) ?? null,
    }));

    return NextResponse.json({
      ...detail,
      access,
      reopenings,
      payrollSignedOffAt: (signoff.data?.signed_at as string | undefined) ?? null,
    });
  } catch (err) {
    return handleError(err);
  }
}

/** PUT /api/timesheets/[id] — save draft entries (auto-save + manual save). */
export async function PUT(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    const { timesheet, period } = await getTimesheetWithPeriod(params.id);
    if (timesheet.user_id !== user.id) {
      return jsonError(403, "You may only edit your own timesheets.");
    }
    if (timesheet.status !== "draft") {
      return jsonError(409, "Only draft timesheets can be edited. Use Request Edit first.");
    }

    const body = await req.json();
    const entries: DayEntry[] = Array.isArray(body?.entries) ? body.entries : [];
    const employeeNote: string = typeof body?.employee_note === "string" ? body.employee_note : "";

    // Light validation on save: hours bounds and note lengths. The full
    // 8.0/day and 100%-of-period checks (and the required-note checks) run at
    // submission. Notes for flagged codes whose hours were cleared are kept
    // while the timesheet is a draft, so no typed text is lost.
    for (const e of entries) {
      for (const it of e.items ?? []) {
        const h = Number(it.hours);
        if (it.hours !== undefined && (!isFinite(h) || h < 0 || h > 24)) {
          return jsonError(400, `Invalid hours on ${e.entry_date}.`);
        }
      }
    }
    if (employeeNote.length > NOTE_MAX) {
      return jsonError(400, `Each note must be ${NOTE_MAX} characters or fewer.`);
    }
    const flagged = new Set((await getNoteCodes()).map((c) => c.id));
    const codeNotes = cleanCodeNotes(body?.code_notes, flagged);
    if (codeNotes.error) return jsonError(400, codeNotes.error);

    await replaceEntries(params.id, period, entries);
    const { error: noteErr } = await supabaseAdmin()
      .from("timesheets")
      .update({ employee_note: employeeNote.trim() || null, code_notes: codeNotes.notes })
      .eq("id", params.id)
      .eq("status", "draft");
    if (noteErr) throw new Error(noteErr.message);

    return NextResponse.json({ saved: true, saved_at: new Date().toISOString() });
  } catch (err) {
    return handleError(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import {
  computeLeave,
  getSupervisorId,
  hasOverlap,
  logLeaveAudit,
  notifyCheckersOfRequest,
  LEAVE_CATEGORY_NAMES,
} from "@/lib/leaveService";
import { FIRST_LEAVE_STATUS } from "@/lib/leaveRules";

export const dynamic = "force-dynamic";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** GET /api/leave — the signed-in user's own leave requests, newest first. */
export async function GET() {
  try {
    const user = await requireUser();
    const { data, error } = await supabaseAdmin()
      .from("leave_requests")
      .select("*, time_categories(name)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return NextResponse.json({ requests: data });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * POST /api/leave { time_category_id, start_date, end_date, hours_per_day, note? }
 * Creates a request awaiting the leave balance check (the first step):
 * computes business days/hours server-side, snapshots the employee's
 * supervisor, and emails the leave balance checkers. Requires an assigned
 * supervisor and no overlap with an existing open or approved request.
 */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    const body = await req.json();
    const { time_category_id, start_date, end_date, note } = body;
    const hoursPerDay = Number(body.hours_per_day);

    if (!time_category_id) return jsonError(400, "A leave category is required.");
    if (!ISO_DATE.test(start_date ?? "") || !ISO_DATE.test(end_date ?? "")) {
      return jsonError(400, "Valid start and end dates are required.");
    }
    if (end_date < start_date) return jsonError(400, "End date must be on or after the start date.");
    if (!isFinite(hoursPerDay) || hoursPerDay <= 0 || hoursPerDay > 8) {
      return jsonError(400, "Hours per day must be greater than 0 and at most 8.");
    }
    if (note && String(note).length > 500) return jsonError(400, "Note must be 500 characters or fewer.");

    // Category must be an active leave category.
    const { data: cat, error: catErr } = await supabaseAdmin()
      .from("time_categories")
      .select("name, status")
      .eq("id", time_category_id)
      .maybeSingle();
    if (catErr) throw new Error(catErr.message);
    if (!cat || cat.status !== "active" || !LEAVE_CATEGORY_NAMES.includes(cat.name)) {
      return jsonError(400, "That leave category is not available.");
    }

    const supervisorId = await getSupervisorId(user.id);
    if (!supervisorId) {
      return jsonError(400, "You have no supervisor assigned — ask an admin to set one before requesting leave.");
    }

    if (await hasOverlap(user.id, start_date, end_date)) {
      return jsonError(409, "You already have a leave request (awaiting the leave balance check, awaiting supervisor approval, or approved) that overlaps these dates.");
    }

    const { businessDays, totalHours } = await computeLeave(start_date, end_date, hoursPerDay);
    if (businessDays === 0) {
      return jsonError(400, "The selected range has no eligible business days (weekdays excluding federal holidays).");
    }

    const { data: created, error } = await supabaseAdmin()
      .from("leave_requests")
      .insert({
        user_id: user.id,
        time_category_id,
        start_date,
        end_date,
        hours_per_day: hoursPerDay,
        business_days: businessDays,
        total_hours: totalHours,
        note: note?.trim() || null,
        status: FIRST_LEAVE_STATUS,
        supervisor_id: supervisorId,
      })
      .select("*, time_categories(name)")
      .single();
    if (error) throw new Error(error.message);

    await logLeaveAudit(created.id, user.id, "submitted", null, FIRST_LEAVE_STATUS, null);

    // Best-effort email to the leave balance checkers (never fails the request).
    await notifyCheckersOfRequest(user.id, {
      employeeName: user.full_name,
      category: cat.name,
      startDate: start_date,
      endDate: end_date,
      businessDays,
      hoursPerDay,
      totalHours,
      note: note?.trim() || null,
    });

    return NextResponse.json({ request: created }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { computeLeave } from "@/lib/leaveService";

export const dynamic = "force-dynamic";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * GET /api/leave/preview?start=&end=&hours= — authoritative business-day and
 * total-hours count (weekdays minus federal holidays) for the new-request form's
 * live preview. Read-only; creates nothing.
 */
export async function GET(req: NextRequest) {
  try {
    await requireUser();
    const { searchParams } = new URL(req.url);
    const start = searchParams.get("start") ?? "";
    const end = searchParams.get("end") ?? "";
    const hours = Number(searchParams.get("hours"));

    if (!ISO_DATE.test(start) || !ISO_DATE.test(end)) return jsonError(400, "Valid start and end dates are required.");
    if (end < start) return jsonError(400, "End date must be on or after the start date.");
    if (!isFinite(hours) || hours <= 0 || hours > 8) return jsonError(400, "Hours per day must be greater than 0 and at most 8.");

    const { businessDays, totalHours } = await computeLeave(start, end, hours);
    return NextResponse.json({ businessDays, totalHours });
  } catch (err) {
    return handleError(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/timesheets?status=submitted|approved|draft|rejected|all
 * All timesheets (optionally by status) plus recent request-edit
 * activity for the admin notification feed.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const status = req.nextUrl.searchParams.get("status");
    const sb = supabaseAdmin();

    let q = sb
      .from("timesheets")
      .select("*, users!user_id(full_name, email), pay_periods(*)")
      .order("submitted_at", { ascending: false, nullsFirst: false });
    // "rejected" and "draft" are split by reviewer_comment (see displayStatus):
    // rejection stores status 'draft' plus the reason, so filter on both.
    if (status === "rejected") q = q.eq("status", "draft").not("reviewer_comment", "is", null);
    else if (status === "draft") q = q.eq("status", "draft").is("reviewer_comment", null);
    else if (status && status !== "all") q = q.eq("status", status);
    const { data, error } = await q;
    if (error) throw new Error(error.message);

    const { data: activity } = await sb
      .from("timesheet_audit_log")
      .select("action, timestamp, comment, timesheets(id, users!user_id(full_name), pay_periods(start_date, end_date, period_label))")
      .in("action", ["request_edit", "submitted"])
      .order("timestamp", { ascending: false })
      .limit(15);

    return NextResponse.json({ timesheets: data, activity: activity ?? [] });
  } catch (err) {
    return handleError(err);
  }
}

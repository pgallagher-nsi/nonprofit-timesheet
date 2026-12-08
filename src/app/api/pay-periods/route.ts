import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError } from "@/lib/apiHelpers";
import { ensurePayPeriods } from "@/lib/payPeriods";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** GET /api/pay-periods?year=2026 — list periods for a year (auto-generated), with the caller's timesheet per period. */
export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    const year = parseInt(req.nextUrl.searchParams.get("year") ?? "") || new Date().getUTCFullYear();
    const periods = await ensurePayPeriods(year);

    const { data: mine, error } = await supabaseAdmin()
      .from("timesheets")
      .select("id, pay_period_id, status, reviewer_comment")
      .eq("user_id", user.id)
      .in("pay_period_id", periods.map((p) => p.id));
    if (error) throw new Error(error.message);
    const mineByPeriod = new Map((mine ?? []).map((t) => [t.pay_period_id, t]));

    return NextResponse.json({
      periods: periods.map((p) => ({
        ...p,
        my_timesheet: mineByPeriod.get(p.id) ?? null,
      })),
    });
  } catch (err) {
    return handleError(err);
  }
}

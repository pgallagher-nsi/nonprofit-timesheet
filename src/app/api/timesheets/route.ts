import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError, logAudit } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** GET /api/timesheets — the caller's timesheet history. */
export async function GET() {
  try {
    const user = await requireUser();
    const { data, error } = await supabaseAdmin()
      .from("timesheets")
      .select("*, pay_periods(*)")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false });
    if (error) throw new Error(error.message);
    return NextResponse.json({ timesheets: data });
  } catch (err) {
    return handleError(err);
  }
}

/** POST /api/timesheets { pay_period_id } — create a draft for a period (one per employee per period). */
export async function POST(req: NextRequest) {
  try {
    const user = await requireUser();
    const { pay_period_id } = await req.json();
    if (!pay_period_id) return jsonError(400, "pay_period_id is required.");

    const sb = supabaseAdmin();
    const { data: period, error: pErr } = await sb
      .from("pay_periods")
      .select("*")
      .eq("id", pay_period_id)
      .maybeSingle();
    if (pErr) throw new Error(pErr.message);
    if (!period) return jsonError(404, "Pay period not found.");

    const { data: existing } = await sb
      .from("timesheets")
      .select("id")
      .eq("user_id", user.id)
      .eq("pay_period_id", pay_period_id)
      .maybeSingle();
    if (existing) return NextResponse.json({ id: existing.id, existing: true });

    const { data: created, error: cErr } = await sb
      .from("timesheets")
      .insert({ user_id: user.id, pay_period_id, status: "draft" })
      .select("id")
      .single();
    if (cErr) throw new Error(cErr.message);

    await logAudit(created.id, user.id, "created", null, "draft");

    return NextResponse.json({ id: created.id, existing: false }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

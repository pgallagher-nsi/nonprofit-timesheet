import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * GET /api/admin/supervisors — every employee -> supervisor mapping, with
 * both names. Note: employee_supervisors has two FKs to users, so both embeds
 * are disambiguated (users!user_id / users!supervisor_id).
 */
export async function GET() {
  try {
    await requireAdmin();
    const { data, error } = await supabaseAdmin()
      .from("employee_supervisors")
      .select("*, users!user_id(full_name, email), supervisor:users!supervisor_id(full_name, email)");
    if (error) throw new Error(error.message);
    return NextResponse.json({ supervisors: data });
  } catch (err) {
    return handleError(err);
  }
}

/**
 * POST /api/admin/supervisors { user_id, supervisor_id } — assign or change an
 * employee's supervisor (upsert on user_id, one supervisor per employee).
 */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const { user_id, supervisor_id } = await req.json();
    if (!user_id || !supervisor_id) return jsonError(400, "user_id and supervisor_id are required.");
    if (user_id === supervisor_id) return jsonError(400, "An employee cannot be their own supervisor.");

    const { data, error } = await supabaseAdmin()
      .from("employee_supervisors")
      .upsert({ user_id, supervisor_id }, { onConflict: "user_id" })
      .select("*, users!user_id(full_name, email), supervisor:users!supervisor_id(full_name, email)")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ supervisor: data });
  } catch (err) {
    return handleError(err);
  }
}

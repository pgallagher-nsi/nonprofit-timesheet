import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** GET /api/admin/loe — all Level-of-Effort caps with employee and code names. */
export async function GET() {
  try {
    await requireAdmin();
    const { data, error } = await supabaseAdmin()
      .from("project_loe")
      .select("*, users!user_id(full_name, email), project_codes(name, short_code)")
      .order("max_percent", { ascending: false });
    if (error) throw new Error(error.message);
    return NextResponse.json({ loe: data });
  } catch (err) {
    return handleError(err);
  }
}

/** POST /api/admin/loe { user_id, project_code_id, max_percent } */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const { user_id, project_code_id, max_percent } = await req.json();
    if (!user_id || !project_code_id) return jsonError(400, "user_id and project_code_id are required.");
    const pct = Number(max_percent);
    if (!isFinite(pct) || pct <= 0 || pct > 100) {
      return jsonError(400, "max_percent must be greater than 0 and at most 100.");
    }
    const { data, error } = await supabaseAdmin()
      .from("project_loe")
      .insert({ user_id, project_code_id, max_percent: pct })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") {
        return jsonError(409, "A cap already exists for that employee and project code — edit it instead.");
      }
      throw new Error(error.message);
    }
    return NextResponse.json({ loe: data }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

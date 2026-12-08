import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const { data, error } = await supabaseAdmin()
      .from("time_categories")
      .select("*")
      .order("status")
      .order("name");
    if (error) throw new Error(error.message);
    return NextResponse.json({ timeCategories: data });
  } catch (err) {
    return handleError(err);
  }
}

/** POST /api/admin/time-categories { name } */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const { name } = await req.json();
    if (!name?.trim()) return jsonError(400, "Charge code name is required.");
    const { data, error } = await supabaseAdmin()
      .from("time_categories")
      .insert({ name: name.trim(), is_system_default: false })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") return jsonError(409, "A charge code with that name already exists.");
      throw new Error(error.message);
    }
    return NextResponse.json({ timeCategory: data }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

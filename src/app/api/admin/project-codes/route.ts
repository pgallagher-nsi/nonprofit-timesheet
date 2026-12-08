import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const { data, error } = await supabaseAdmin()
      .from("project_codes")
      .select("*")
      .order("status")
      .order("name");
    if (error) throw new Error(error.message);
    return NextResponse.json({ projectCodes: data });
  } catch (err) {
    return handleError(err);
  }
}

/** POST /api/admin/project-codes { name, short_code, funder, start_date, end_date?, requires_own_note? } */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const { name, short_code, funder, start_date, end_date, requires_own_note } = await req.json();
    if (!name?.trim() || !short_code?.trim() || !funder?.trim() || !start_date) {
      return jsonError(400, "name, short_code, funder, and start_date are required.");
    }
    const { data, error } = await supabaseAdmin()
      .from("project_codes")
      .insert({
        name: name.trim(),
        short_code: short_code.trim().toUpperCase(),
        funder: funder.trim(),
        start_date,
        end_date: end_date || null,
        requires_own_note: requires_own_note === true,
      })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") return jsonError(409, "That short code is already in use.");
      throw new Error(error.message);
    }
    return NextResponse.json({ projectCode: data }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

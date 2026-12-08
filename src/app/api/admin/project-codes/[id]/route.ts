import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * PATCH /api/admin/project-codes/[id] — edit fields or archive/reactivate.
 * Archiving removes the code from employee dropdowns; historical line
 * items keep their reference, so past data is fully preserved.
 */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const body = await req.json();
    const patch: Record<string, unknown> = {};
    if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
    if (typeof body.short_code === "string" && body.short_code.trim()) patch.short_code = body.short_code.trim().toUpperCase();
    if (typeof body.funder === "string" && body.funder.trim()) patch.funder = body.funder.trim();
    if (body.start_date) patch.start_date = body.start_date;
    if ("end_date" in body) patch.end_date = body.end_date || null;
    if (body.status === "active" || body.status === "archived") patch.status = body.status;
    if (typeof body.requires_own_note === "boolean") patch.requires_own_note = body.requires_own_note;
    if (!Object.keys(patch).length) return jsonError(400, "Nothing to update.");

    const { data, error } = await supabaseAdmin()
      .from("project_codes")
      .update(patch)
      .eq("id", params.id)
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") return jsonError(409, "That short code is already in use.");
      throw new Error(error.message);
    }
    return NextResponse.json({ projectCode: data });
  } catch (err) {
    return handleError(err);
  }
}

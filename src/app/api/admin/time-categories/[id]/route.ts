import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/time-categories/[id] — rename or archive/reactivate. Historical data preserved. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const body = await req.json();
    const patch: Record<string, unknown> = {};
    if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
    if (body.status === "active" || body.status === "archived") patch.status = body.status;
    if (!Object.keys(patch).length) return jsonError(400, "Nothing to update.");

    const { data, error } = await supabaseAdmin()
      .from("time_categories")
      .update(patch)
      .eq("id", params.id)
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") return jsonError(409, "A charge code with that name already exists.");
      throw new Error(error.message);
    }
    return NextResponse.json({ timeCategory: data });
  } catch (err) {
    return handleError(err);
  }
}

import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/loe/[id] { max_percent } — update the cap percentage. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const { max_percent } = await req.json();
    const pct = Number(max_percent);
    if (!isFinite(pct) || pct <= 0 || pct > 100) {
      return jsonError(400, "max_percent must be greater than 0 and at most 100.");
    }
    const { data, error } = await supabaseAdmin()
      .from("project_loe")
      .update({ max_percent: pct })
      .eq("id", params.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ loe: data });
  } catch (err) {
    return handleError(err);
  }
}

/** DELETE /api/admin/loe/[id] — remove the cap (employee becomes unconstrained on that code). */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const { error } = await supabaseAdmin().from("project_loe").delete().eq("id", params.id);
    if (error) throw new Error(error.message);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleError(err);
  }
}

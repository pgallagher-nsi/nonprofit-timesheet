import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/holidays/[id] { date?, name? } */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const body = await req.json();
    const patch: Record<string, unknown> = {};
    if (body.date) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(body.date)) return jsonError(400, "date must be YYYY-MM-DD.");
      patch.date = body.date;
      patch.year = parseInt(body.date.slice(0, 4));
    }
    if (typeof body.name === "string" && body.name.trim()) patch.name = body.name.trim();
    if (!Object.keys(patch).length) return jsonError(400, "Nothing to update.");

    const { data, error } = await supabaseAdmin()
      .from("federal_holidays")
      .update(patch)
      .eq("id", params.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ holiday: data });
  } catch (err) {
    return handleError(err);
  }
}

/** DELETE /api/admin/holidays/[id] */
export async function DELETE(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    await requireAdmin();
    const { error } = await supabaseAdmin().from("federal_holidays").delete().eq("id", params.id);
    if (error) throw new Error(error.message);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleError(err);
  }
}

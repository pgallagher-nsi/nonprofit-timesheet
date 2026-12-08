import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** PATCH /api/admin/users/[id] { is_active?, full_name?, role?, is_leave_checker?, is_payroll_reviewer? } — deactivate/reactivate or edit. */
export async function PATCH(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const admin = await requireAdmin();
    const body = await req.json();
    const patch: Record<string, unknown> = {};
    if (typeof body.is_active === "boolean") patch.is_active = body.is_active;
    if (typeof body.full_name === "string" && body.full_name.trim()) patch.full_name = body.full_name.trim();
    if (body.role === "employee" || body.role === "admin") patch.role = body.role;
    if (typeof body.is_leave_checker === "boolean") patch.is_leave_checker = body.is_leave_checker;
    if (typeof body.is_payroll_reviewer === "boolean") patch.is_payroll_reviewer = body.is_payroll_reviewer;
    if (!Object.keys(patch).length) return jsonError(400, "Nothing to update.");
    if (params.id === admin.id && patch.is_active === false) {
      return jsonError(400, "You cannot deactivate your own account.");
    }
    if (params.id === admin.id && patch.role === "employee") {
      return jsonError(400, "You cannot remove your own admin role (it could lock everyone out). Ask another admin.");
    }

    const { data, error } = await supabaseAdmin()
      .from("users")
      .update(patch)
      .eq("id", params.id)
      .select("*")
      .single();
    if (error) throw new Error(error.message);
    return NextResponse.json({ user: data });
  } catch (err) {
    return handleError(err);
  }
}

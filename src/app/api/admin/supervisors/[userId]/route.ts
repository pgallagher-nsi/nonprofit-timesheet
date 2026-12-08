import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/**
 * DELETE /api/admin/supervisors/[userId] — unassign an employee's supervisor.
 * They will be unable to submit new leave requests until one is reassigned.
 */
export async function DELETE(_req: NextRequest, { params }: { params: { userId: string } }) {
  try {
    await requireAdmin();
    const { error } = await supabaseAdmin()
      .from("employee_supervisors")
      .delete()
      .eq("user_id", params.userId);
    if (error) throw new Error(error.message);
    return new NextResponse(null, { status: 204 });
  } catch (err) {
    return handleError(err);
  }
}

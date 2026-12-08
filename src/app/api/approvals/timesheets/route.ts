import { NextResponse } from "next/server";
import { requireUser, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { getSupervisorMap, supervisesAnyone } from "@/lib/approvals";

export const dynamic = "force-dynamic";

/**
 * GET /api/approvals/timesheets — SUBMITTED timesheets the viewer can act on:
 *  - `mine`: employees whose current supervisor is the viewer;
 *  - `backup` (admins only): everyone else's, except the admin's own, each
 *    with its assigned supervisor (null / inactive = nobody else can approve).
 * Returns `{ mine, backup, isApprover }`.
 */
export async function GET() {
  try {
    const user = await requireUser();
    const isAdmin = user.role === "admin";

    const [{ data, error }, supervisors, supervises] = await Promise.all([
      supabaseAdmin()
        .from("timesheets")
        .select("*, users!user_id(full_name, email), pay_periods(*)")
        .eq("status", "submitted")
        .order("submitted_at", { ascending: true }),
      getSupervisorMap(),
      supervisesAnyone(user.id),
    ]);
    if (error) throw new Error(error.message);

    const rows = (data ?? []).map((t) => ({ ...t, supervisor: supervisors.get(t.user_id) ?? null }));
    const mine = rows.filter((t) => t.supervisor?.id === user.id);
    const backup = isAdmin
      ? rows.filter((t) => t.supervisor?.id !== user.id && t.user_id !== user.id)
      : [];

    return NextResponse.json({ mine, backup, isApprover: isAdmin || supervises });
  } catch (err) {
    return handleError(err);
  }
}

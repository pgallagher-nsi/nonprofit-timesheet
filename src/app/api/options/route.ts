import { NextResponse } from "next/server";
import { requireUser, handleError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

/** GET /api/options — active project codes and time categories for dropdowns. */
export async function GET() {
  try {
    await requireUser();
    const sb = supabaseAdmin();
    const [codes, cats] = await Promise.all([
      sb.from("project_codes").select("*").eq("status", "active").order("name"),
      sb.from("time_categories").select("*").eq("status", "active").order("name"),
    ]);
    if (codes.error) throw new Error(codes.error.message);
    if (cats.error) throw new Error(cats.error.message);
    return NextResponse.json({ projectCodes: codes.data, timeCategories: cats.data });
  } catch (err) {
    return handleError(err);
  }
}

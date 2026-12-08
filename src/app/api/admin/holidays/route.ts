import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  try {
    await requireAdmin();
    const year = req.nextUrl.searchParams.get("year");
    let q = supabaseAdmin().from("federal_holidays").select("*").order("date");
    if (year) q = q.eq("year", parseInt(year));
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return NextResponse.json({ holidays: data });
  } catch (err) {
    return handleError(err);
  }
}

/** POST /api/admin/holidays { date, name } — add a holiday (e.g. for a future year). */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const { date, name } = await req.json();
    if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return jsonError(400, "date must be YYYY-MM-DD.");
    if (!name?.trim()) return jsonError(400, "Holiday name is required.");

    const { data, error } = await supabaseAdmin()
      .from("federal_holidays")
      .insert({ date, name: name.trim(), year: parseInt(date.slice(0, 4)) })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") return jsonError(409, "A holiday already exists on that date.");
      throw new Error(error.message);
    }
    return NextResponse.json({ holiday: data }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

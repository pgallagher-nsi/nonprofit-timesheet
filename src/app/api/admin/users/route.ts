import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError, jsonError } from "@/lib/apiHelpers";
import { supabaseAdmin } from "@/lib/supabaseAdmin";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await requireAdmin();
    const { data, error } = await supabaseAdmin()
      .from("users")
      .select("*")
      .order("full_name");
    if (error) throw new Error(error.message);
    return NextResponse.json({ users: data });
  } catch (err) {
    return handleError(err);
  }
}

/** POST /api/admin/users { email, full_name, role } — provision a user. */
export async function POST(req: NextRequest) {
  try {
    await requireAdmin();
    const { email, full_name, role } = await req.json();
    if (!email || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return jsonError(400, "A valid email is required.");
    if (!full_name?.trim()) return jsonError(400, "Full name is required.");
    if (role !== "employee" && role !== "admin") return jsonError(400, "Role must be employee or admin.");

    const { data, error } = await supabaseAdmin()
      .from("users")
      .insert({ email: email.toLowerCase().trim(), full_name: full_name.trim(), role })
      .select("*")
      .single();
    if (error) {
      if (error.code === "23505") return jsonError(409, "A user with that email already exists.");
      throw new Error(error.message);
    }
    return NextResponse.json({ user: data }, { status: 201 });
  } catch (err) {
    return handleError(err);
  }
}

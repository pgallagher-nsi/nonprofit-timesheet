import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/auth";
import { supabaseAdmin } from "@/lib/supabaseAdmin";
import { AppUser, TimesheetStatus } from "@/types";

export function jsonError(status: number, message: string) {
  return NextResponse.json({ error: message }, { status });
}

/**
 * Resolve the authenticated app user, re-checking the database so a
 * deactivated user loses access immediately (not just at next login).
 */
export async function getAuthUser(): Promise<AppUser | null> {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) return null;
  const { data } = await supabaseAdmin()
    .from("users")
    .select("*")
    .eq("id", session.user.id)
    .eq("is_active", true)
    .maybeSingle();
  return (data as AppUser) ?? null;
}

export async function requireUser() {
  const user = await getAuthUser();
  if (!user) throw new ApiError(401, "Not authenticated or account deactivated.");
  return user;
}

export async function requireAdmin() {
  const user = await requireUser();
  if (user.role !== "admin") throw new ApiError(403, "Admin access required.");
  return user;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function handleError(err: unknown) {
  if (err instanceof ApiError) return jsonError(err.status, err.message);
  console.error(err);
  return jsonError(500, "Internal server error.");
}

/** Permanent audit trail required by 2 CFR 200 — every status change is recorded. */
export async function logAudit(
  timesheetId: string,
  actorId: string,
  action: string,
  fromStatus: TimesheetStatus | null,
  toStatus: TimesheetStatus | null,
  comment?: string | null
) {
  const { error } = await supabaseAdmin().from("timesheet_audit_log").insert({
    timesheet_id: timesheetId,
    actor_id: actorId,
    action,
    from_status: fromStatus,
    to_status: toStatus,
    comment: comment ?? null,
  });
  if (error) console.error("Audit log insert failed:", error.message);
}

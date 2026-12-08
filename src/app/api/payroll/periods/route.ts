import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { canViewPayroll, isPayrollReviewer } from "@/lib/payrollRules";
import { listPayrollPeriods } from "@/lib/payrollService";

export const dynamic = "force-dynamic";

/** GET /api/payroll/periods?year=2026 — pay periods that have started, with their payroll review state. */
export async function GET(req: NextRequest) {
  try {
    const user = await requireUser();
    if (!canViewPayroll(user)) return jsonError(403, "Payroll reviewers and admins only.");
    const year = parseInt(req.nextUrl.searchParams.get("year") ?? "") || new Date().getUTCFullYear();
    const periods = await listPayrollPeriods(year);
    return NextResponse.json({ periods, isReviewer: isPayrollReviewer(user) });
  } catch (err) {
    return handleError(err);
  }
}

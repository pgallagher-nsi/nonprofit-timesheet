import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { canViewPayroll, isPayrollReviewer } from "@/lib/payrollRules";
import { getPayrollPeriodDetail } from "@/lib/payrollService";

export const dynamic = "force-dynamic";

/** GET /api/payroll/periods/[id] — every employee's timesheet for the period, queries and sign-off. */
export async function GET(_req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    if (!canViewPayroll(user)) return jsonError(403, "Payroll reviewers and admins only.");
    const detail = await getPayrollPeriodDetail(params.id, user);
    return NextResponse.json({ ...detail, isReviewer: isPayrollReviewer(user) });
  } catch (err) {
    return handleError(err);
  }
}

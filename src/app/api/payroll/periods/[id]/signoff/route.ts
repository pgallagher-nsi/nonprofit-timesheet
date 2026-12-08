import { NextRequest, NextResponse } from "next/server";
import { requireUser, handleError, jsonError } from "@/lib/apiHelpers";
import { isPayrollReviewer, QUERY_MAX } from "@/lib/payrollRules";
import { signOffPeriod } from "@/lib/payrollService";

export const dynamic = "force-dynamic";

/**
 * POST /api/payroll/periods/[id]/signoff { comment? } — record the final
 * "Reviewed for payroll" sign-off. Payroll reviewers only. 409 if the period
 * is not ready or was already signed off.
 */
export async function POST(req: NextRequest, { params }: { params: { id: string } }) {
  try {
    const user = await requireUser();
    if (!isPayrollReviewer(user)) return jsonError(403, "Only payroll reviewers can sign off.");
    const body = await req.json().catch(() => ({}));
    const comment = typeof body?.comment === "string" ? body.comment.trim() : "";
    if (comment.length > QUERY_MAX) return jsonError(400, `The comment must be ${QUERY_MAX} characters or fewer.`);
    await signOffPeriod(params.id, user, comment || null);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return handleError(err);
  }
}

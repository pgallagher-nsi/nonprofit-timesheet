import { NextRequest, NextResponse } from "next/server";
import { requireAdmin, handleError } from "@/lib/apiHelpers";
import { computeLoeAnalysis, LOE_VALID_STATUSES } from "@/lib/reporting";

export const dynamic = "force-dynamic";

function csvParam(req: NextRequest, name: string): string[] | undefined {
  const v = req.nextUrl.searchParams.get(name);
  return v ? v.split(",").filter(Boolean) : undefined;
}

/**
 * GET /api/admin/loe-analysis?from&to&employees&statuses
 *
 * Compares each employee's approved LOE budget (project_loe caps) against the
 * hours they actually billed to that project code, over a date range. The
 * metric itself lives in computeLoeAnalysis (src/lib/reporting.ts) so the
 * on-screen view and the export share one source of truth.
 */
export async function GET(req: NextRequest) {
  try {
    await requireAdmin();

    const from = req.nextUrl.searchParams.get("from") ?? undefined;
    const to = req.nextUrl.searchParams.get("to") ?? undefined;
    const employeeIds = csvParam(req, "employees");
    const statuses = csvParam(req, "statuses")?.filter((s) => LOE_VALID_STATUSES.includes(s));

    const result = await computeLoeAnalysis({ from, to, employeeIds, statuses });
    return NextResponse.json(result);
  } catch (err) {
    return handleError(err);
  }
}

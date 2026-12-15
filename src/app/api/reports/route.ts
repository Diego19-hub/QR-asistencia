import { createReportRequestDiagnostics, withRequestId } from "@/lib/observability/report-request-diagnostics";
import { loadReport, reportResponseError } from "@/lib/reports/data";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const diagnostics = createReportRequestDiagnostics("GET /api/reports");
  let status = 500;
  try {
    const result = await diagnostics.phase("load_report", () => loadReport(request, diagnostics));
    if (!result.ok) {
      status = result.status;
      diagnostics.failed(result.code === "labor_week_report_unavailable" ? "weekly_classification" : "load_report", result.code);
      return withRequestId(reportResponseError(result), diagnostics.requestId);
    }
    status = 200;
    return withRequestId(Response.json({
      company: { id: result.scope.company.companyId, name: result.scope.company.companyName },
      filters: result.filters,
      rows: result.rows,
      totalRows: result.totalRows,
      truncated: result.truncated,
      branches: result.branches,
      employees: result.employees,
      summary: result.summary,
      analytics: result.analytics,
      laborWeeks: result.laborWeeks,
      laborWeeksAvailable: result.laborWeeksAvailable,
      attendanceStatusAvailable: result.attendanceStatusAvailable,
      payPeriodRule: result.payPeriodRule,
    }, { headers: { "Cache-Control": "no-store, private" } }), diagnostics.requestId);
  } finally {
    diagnostics.finish(status);
  }
}

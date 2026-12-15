import { classifyCompanyPermissionCheck } from "@/lib/access/user-management";
import { resolveAdminScope } from "@/lib/admin/scope";
import { createReportRequestDiagnostics, withRequestId } from "@/lib/observability/report-request-diagnostics";
import { loadReportLaborWeeks, weekStartForDate } from "@/lib/reports/labor-weeks";

export const runtime = "nodejs";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const date = (value: string | null) => {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
};

export async function GET(request: Request) {
  const diagnostics = createReportRequestDiagnostics("GET /api/reports/labor-weeks");
  let status = 500;
  try {
    const scopeResult = await diagnostics.phase("resolve_admin_scope", () => resolveAdminScope(request));
    if (!scopeResult.ok) { status = scopeResult.status; return withRequestId(Response.json({ error: { code: scopeResult.code, message: scopeResult.message } }, { status }), diagnostics.requestId); }
    const { scope } = scopeResult;
    for (const permission of ["reports.read", "attendance.read"] as const) {
      const result = await diagnostics.phase(`permission_${permission}`, () => Promise.resolve(scope.supabase.rpc("current_user_has_company_permission", {
        p_company_id: scope.company.companyId, p_permission: permission,
      })));
      const access = classifyCompanyPermissionCheck(result.data, result.error);
      if (!access.allowed) {
        status = access.reason === "unavailable" ? 503 : 403;
        return withRequestId(Response.json({ error: { code: status === 403 ? "reports_forbidden" : "report_permission_unavailable", message: "No fue posible autorizar la consulta de clasificación laboral semanal." } }, { status, headers: { "Cache-Control": "no-store, private" } }), diagnostics.requestId);
      }
    }
    const overtimePermissionResult = await diagnostics.phase("permission_overtime_manage", () => Promise.resolve(scope.supabase.rpc("current_user_has_company_permission", {
      p_company_id: scope.company.companyId, p_permission: "overtime.manage",
    })));
    const overtimePermission = classifyCompanyPermissionCheck(overtimePermissionResult.data, overtimePermissionResult.error);
    if (!overtimePermission.allowed && overtimePermission.reason === "unavailable") throw Object.assign(new Error("overtime permission unavailable"), { code: overtimePermissionResult.error?.code });
    const params = new URL(request.url).searchParams;
    const from = params.get("from"), to = params.get("to"), branchId = params.get("branchId"), employeeId = params.get("employeeId"), state = params.get("status") ?? "all";
    const days = from && to ? (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000 + 1 : 0;
    if (!date(from) || !date(to) || from! > to! || days > 366 || branchId && !uuid.test(branchId) || employeeId && !uuid.test(employeeId)
      || !["all", "open", "closed", "incomplete"].includes(state)) {
      status = 400;
      return withRequestId(Response.json({ error: { code: "invalid_report_filters", message: "Los filtros del reporte no son válidos." } }, { status }), diagnostics.requestId);
    }
    const totalsStarted = performance.now();
    let query = scope.supabase.from("attendance_session_totals")
      .select("employee_id,branch_id,local_work_date,status,pending_review,has_incomplete_breaks")
      .eq("company_id", scope.company.companyId).gte("local_work_date", from!).lte("local_work_date", to!);
    if (branchId) query = query.eq("branch_id", branchId);
    if (employeeId) query = query.eq("employee_id", employeeId);
    const totals = await query;
    diagnostics.dependency("query", "attendance_session_totals_week_retry", performance.now() - totalsStarted, totals.error?.code);
    if (totals.error) throw Object.assign(new Error("weekly totals unavailable"), { code: totals.error.code });
    const filtered = (totals.data ?? []).filter((row) => {
      const incomplete = row.status === "open" || row.pending_review === true || row.has_incomplete_breaks === true;
      return state === "all" || state === "open" && row.status === "open" && !row.pending_review
        || state === "closed" && row.status === "closed" && !incomplete || state === "incomplete" && incomplete;
    });
    const employeeIds = [...new Set(filtered.map((row) => row.employee_id))];
    if (!employeeIds.length) { status = 200; return withRequestId(Response.json({ laborWeeks: [] }, { headers: { "Cache-Control": "no-store, private" } }), diagnostics.requestId); }
    const employeesStarted = performance.now();
    const employees = await scope.supabase.from("employees").select("id,first_name,last_name").eq("company_id", scope.company.companyId).in("id", employeeIds);
    diagnostics.dependency("query", "report_labor_week_employee_names", performance.now() - employeesStarted, employees.error?.code);
    if (employees.error) throw Object.assign(new Error("employee names unavailable"), { code: employees.error.code });
    const names = new Map((employees.data ?? []).map((row) => [row.id, `${row.first_name} ${row.last_name}`]));
    const pairs = [...new Map(filtered.map((row) => {
      const employeeIdValue = String(row.employee_id);
      const weekStart = weekStartForDate(String(row.local_work_date));
      return [`${employeeIdValue}:${weekStart}`, { employeeId: employeeIdValue, weekStart }];
    })).values()];
    const labor = await diagnostics.phase("weekly_classification_retry", () => loadReportLaborWeeks(scope.supabase, scope.company.companyId, names, pairs, overtimePermission.allowed));
    diagnostics.dependency("query", "attendance_labor_week_totals", labor.metrics.wallDurationMs, labor.metrics.errorCode,
      labor.metrics.queryCount, labor.metrics.peakQueryConcurrency, labor.metrics.databaseDurationMs);
    if (labor.error) throw Object.assign(new Error("weekly classification unavailable"), { code: labor.metrics.errorCode });
    status = 200;
    return withRequestId(Response.json({ laborWeeks: labor.rows }, { headers: { "Cache-Control": "no-store, private" } }), diagnostics.requestId);
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? (error as { code?: string }).code : undefined;
    diagnostics.failed("weekly_classification", code);
    status = 503;
    return withRequestId(Response.json({ error: { code: "labor_week_report_unavailable", message: "No fue posible consultar la clasificación laboral semanal vigente." } }, { status, headers: { "Cache-Control": "no-store, private" } }), diagnostics.requestId);
  } finally { diagnostics.finish(status); }
}

import { z } from "zod";

import { classifyCompanyPermissionCheck } from "@/lib/access/user-management";
import { resolveAdminScope, type AdminScope } from "@/lib/admin/scope";
import { fetchAllCursorPages, REPORT_PAGE_SIZE, type CursorPage } from "@/lib/reports/pagination";
import { classifyAttendanceCalendarRows } from "@/lib/attendance/mexican-labor-calendar";
import { loadOwnerDirectAcknowledgementStatuses } from "@/lib/attendance/owner-direct-acknowledgement";
import { loadReportLaborWeeks, weekStartForDate, type ReportLaborWeek } from "@/lib/reports/labor-weeks";
import type { ReportDiagnostics } from "@/lib/observability/report-request-diagnostics";

const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const uuidSchema = z.string().uuid();
export const MAX_DAYS = 366;
export const MAX_ROWS = 5000;

export type ReportFilters = {
  from: string;
  to: string;
  branchId: string | null;
  employeeId: string | null;
  status: "all" | "open" | "closed" | "incomplete";
};

export type ReportRow = {
  sessionId: string;
  employeeId: string;
  employeeNumber: string;
  employeeName: string;
  employeeActive?: boolean;
  branchId: string;
  branchName: string;
  workDate: string;
  timezone: string;
  originKind?: "qr_scan" | "agreed_correction" | "owner_direct";
  employeeAcknowledgementStatus?: "pending" | "confirmed" | null;
  employeeAcknowledgementAvailable?: boolean;
  scheduledStartAt: string | null;
  scheduledEndAt: string | null;
  scheduledMinutes: number | null;
  clockIn: string | null;
  mealStart: string | null;
  mealEnd: string | null;
  clockOut: string | null;
  originalClockIn?: string | null;
  originalMealStart?: string | null;
  originalMealEnd?: string | null;
  originalClockOut?: string | null;
  presenceMinutes: number;
  paidBreakMinutes: number;
  unpaidBreakMinutes: number;
  allBreakMinutes: number;
  effectiveMinutes: number;
  latenessMinutes: number | null;
  earlyDepartureMinutes: number | null;
  detectedOvertimeMinutes: number | null;
  approvedOvertimeMinutes: number | null;
  status: "open" | "closed";
  pendingReview: boolean;
  correctionApplied: boolean;
  appliedResolutionId: string | null;
  resolutionVersion: number | null;
  resolutionAppliedAt: string | null;
  resolutionImpact: string | null;
  legalCalendar: {
    mandatoryRestDay: string | null;
    electoralRestDayStatus: "indeterminate_without_official_calendar";
    sundayAttendanceRegistered: boolean;
    weeklyRestReview: "possible_consecutive_seven_workdays" | "not_indicated_by_available_records";
    scheduleReference: "historical_schedule_available" | "unavailable";
  };
  incomplete: boolean;
  unscheduled: boolean;
  incidents: string[];
};

export type ReportSummary = {
  employees: number; sessions: number; presenceMinutes: number; effectiveMinutes: number;
  paidBreakMinutes: number; unpaidBreakMinutes: number; latenessMinutes: number;
  earlyDepartureMinutes: number; detectedOvertimeMinutes: number; approvedOvertimeMinutes: number | null;
  incomplete: number; open: number; pendingReview: number; incidents: number;
};

export type { ReportLaborWeek } from "@/lib/reports/labor-weeks";

export type ReportAnalytics = {
  byDay: { date: string; effectiveMinutes: number; scheduledMinutes: number }[];
  byEmployee: { name: string; latenessMinutes: number }[];
  byBranch: { name: string; effectiveMinutes: number; scheduledMinutes: number }[];
};

export type PayPeriodRule = { mode: "calendar_half_month" | "fixed_days"; anchorDate: string; intervalDays: number } | null;

export type ReportResult =
  | { ok: true; scope: AdminScope; filters: ReportFilters; rows: ReportRow[]; totalRows: number; truncated: boolean; branches: { id: string; name: string }[]; employees: { id: string; employeeNumber: string; name: string; branchId: string | null }[]; summary: ReportSummary; analytics: ReportAnalytics; laborWeeks: ReportLaborWeek[]; laborWeeksAvailable: boolean; attendanceStatusAvailable: boolean; payPeriodRule: PayPeriodRule }
  | { ok: false; status: number; code: string; message: string };

const fail = (status: number, code: string, message: string): ReportResult => ({ ok: false, status, code, message });

function diagnosticErrorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : undefined;
  return typeof code === "string" && /^[A-Za-z0-9_-]{1,32}$/.test(code) ? code : undefined;
}

function isValidDate(value: string) {
  if (!dateSchema.safeParse(value).success) return false;
  const parsed = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value;
}

function inclusiveDays(from: string, to: string) {
  return Math.floor((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;
}

export async function loadReport(request: Request, diagnostics?: ReportDiagnostics): Promise<ReportResult> {
  const scopeStartedAt = performance.now();
  const scopeResult = await resolveAdminScope(request);
  diagnostics?.dependency("auth", "resolve_admin_scope", performance.now() - scopeStartedAt);
  if (!scopeResult.ok) return scopeResult;
  const scope = scopeResult.scope;
  const reportPermissionStartedAt = performance.now();
  const permissionResult = await scope.supabase.rpc("current_user_has_company_permission", {
    p_company_id: scope.company.companyId,
    p_permission: "reports.read",
  });
  diagnostics?.dependency("rpc", "reports_read_permission", performance.now() - reportPermissionStartedAt, permissionResult.error?.code);
  const reportPermission = classifyCompanyPermissionCheck(permissionResult.data, permissionResult.error);
  if (!reportPermission.allowed) {
    return reportPermission.reason === "unavailable"
      ? fail(503, "report_permission_unavailable", "No fue posible validar tus permisos para consultar reportes.")
      : fail(403, "reports_forbidden", "No tienes permiso para consultar reportes en esta empresa.");
  }
  const overtimePermissionStartedAt = performance.now();
  const overtimePermissionResult = await scope.supabase.rpc("current_user_has_company_permission", {
    p_company_id: scope.company.companyId,
    p_permission: "overtime.manage",
  });
  diagnostics?.dependency("rpc", "overtime_manage_permission", performance.now() - overtimePermissionStartedAt, overtimePermissionResult.error?.code);
  const overtimePermission = classifyCompanyPermissionCheck(overtimePermissionResult.data, overtimePermissionResult.error);
  if (!overtimePermission.allowed && overtimePermission.reason === "unavailable") return fail(503, "overtime_permission_unavailable", "No fue posible validar el permiso para consultar horas extra autorizadas.");
  const authorizedOvertimeIncluded = overtimePermission.allowed;
  const params = new URL(request.url).searchParams;
  const from = params.get("from") ?? "";
  const to = params.get("to") ?? "";
  const branchId = params.get("branchId") || null;
  const employeeId = params.get("employeeId") || null;
  const statusValue = params.get("status") ?? "all";
  if (!isValidDate(from) || !isValidDate(to) || from > to || inclusiveDays(from, to) > MAX_DAYS) {
    return fail(400, "invalid_report_range", "Selecciona un rango válido de hasta 366 días.");
  }
  if (!["all", "open", "closed", "incomplete"].includes(statusValue)) return fail(400, "invalid_report_status", "El estado seleccionado no es válido.");
  if (branchId && !uuidSchema.safeParse(branchId).success) return fail(400, "invalid_report_branch", "La sucursal seleccionada no es válida.");
  if (employeeId && !uuidSchema.safeParse(employeeId).success) return fail(400, "invalid_report_employee", "El empleado seleccionado no es válido.");
  const filters: ReportFilters = { from, to, branchId, employeeId, status: statusValue as ReportFilters["status"] };

  const reportOptionsStartedAt = performance.now();
  let employeeOptionQueryCount = 0;
  const [{ data: branches, error: branchError }, employeeRowsResult, periodRulesResult] = await Promise.all([
    scope.supabase.from("branches").select("id,name,timezone").eq("company_id", scope.company.companyId).order("name"),
    fetchAllCursorPages(async ({ afterId, pageSize, countOnly }) => {
      employeeOptionQueryCount += 1;
      const options = countOnly || afterId === null ? { count: "exact" as const, head: countOnly } : undefined;
      let query = scope.supabase.from("employees").select("id,employee_number,first_name,last_name,branch_id,active", options)
        .eq("company_id", scope.company.companyId);
      if (countOnly) return query;
      if (afterId) query = query.gt("id", afterId);
      return query.order("id", { ascending: true }).range(0, pageSize - 1);
    }),
    scope.supabase.from("company_pay_period_rules").select("biweekly_mode,anchor_date,interval_days").eq("company_id", scope.company.companyId).lte("effective_from", to).or(`effective_to.is.null,effective_to.gte.${to}`).order("effective_from", { ascending: false }).limit(1),
  ]);
  diagnostics?.dependency("query", "report_options", performance.now() - reportOptionsStartedAt,
    diagnosticErrorCode(branchError) ?? diagnosticErrorCode(employeeRowsResult.error) ?? diagnosticErrorCode(periodRulesResult.error),
    employeeOptionQueryCount + 2, 3);
  if (branchError || employeeRowsResult.error || periodRulesResult.error) return fail(503, "report_options_failed", "No fue posible validar las sucursales, empleados y periodo de nómina.");
  const branchRows = branches ?? [];
  const employeeRows = employeeRowsResult.data;
  const periodRuleRow = periodRulesResult.data?.[0];
  const payPeriodRule: PayPeriodRule = periodRuleRow ? { mode: periodRuleRow.biweekly_mode, anchorDate: periodRuleRow.anchor_date, intervalDays: periodRuleRow.interval_days } : null;
  if (branchId && !branchRows.some((item) => item.id === branchId)) return fail(403, "report_branch_forbidden", "La sucursal no pertenece a tu empresa.");
  if (employeeId && !employeeRows.some((item) => item.id === employeeId && (!branchId || item.branch_id === branchId))) return fail(403, "report_employee_forbidden", "El empleado no pertenece al alcance seleccionado.");

  const allTotals: Record<string, unknown>[] = [];
  let attendanceQueryCount = 0;
  const attendanceQueriesStartedAt = performance.now();
  for (let start = 0; start <= MAX_ROWS; start += 1000) {
    let query = scope.supabase.from("attendance_session_totals")
      .select("company_id,session_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at,scheduled_start_at,scheduled_end_at,scheduled_minutes,presence_minutes,all_break_minutes,non_work_break_minutes,effective_work_minutes,lateness_minutes,early_departure_minutes,detected_overtime_minutes,has_incomplete_breaks,pending_review,applied_resolution_id,resolution_version,resolution_applied_at,resolution_impact,effective_events,effective_breaks,origin_kind")
      .eq("company_id", scope.company.companyId).gte("local_work_date", from).lte("local_work_date", to)
      .order("local_work_date", { ascending: false }).order("started_at", { ascending: false }).order("session_id", { ascending: true }).range(start, start + 999);
    if (branchId) query = query.eq("branch_id", branchId);
    if (employeeId) query = query.eq("employee_id", employeeId);
    const { data, error } = await query;
    attendanceQueryCount += 1;
    if (error) {
      diagnostics?.dependency("query", "attendance_session_totals", performance.now() - attendanceQueriesStartedAt,
        diagnosticErrorCode(error), attendanceQueryCount);
      return fail(503, "report_attendance_failed", "No fue posible cargar las jornadas calculadas.");
    }
    allTotals.push(...(data ?? []) as unknown as Record<string, unknown>[]);
    if (!data || data.length < 1000) break;
  }
  diagnostics?.dependency("query", "attendance_session_totals", performance.now() - attendanceQueriesStartedAt,
    undefined, attendanceQueryCount);
  const truncated = allTotals.length > MAX_ROWS;
  const totals = allTotals.slice(0, MAX_ROWS);
  const sessionIds = totals.map((row) => String(row.session_id));
  if (!sessionIds.length) return {
    ok: true, scope, filters, rows: [], totalRows: 0, truncated: false,
    branches: branchRows.map((item) => ({ id: item.id, name: item.name })),
    employees: employeeRows.map((item) => ({ id: item.id, employeeNumber: item.employee_number, name: `${item.first_name} ${item.last_name}`, branchId: item.branch_id })),
    summary: emptySummary(authorizedOvertimeIncluded), analytics: { byDay: [], byEmployee: [], byBranch: [] },
    laborWeeks: [], laborWeeksAvailable: true, attendanceStatusAvailable: true, payPeriodRule,
  };

  const attendancePermissionStartedAt = performance.now();
  const attendancePermissionResult = await scope.supabase.rpc("current_user_has_company_permission", {
    p_company_id: scope.company.companyId, p_permission: "attendance.read",
  });
  diagnostics?.dependency("rpc", "attendance_read_permission", performance.now() - attendancePermissionStartedAt, attendancePermissionResult.error?.code);
  const attendancePermission = classifyCompanyPermissionCheck(attendancePermissionResult.data, attendancePermissionResult.error);
  if (!attendancePermission.allowed && attendancePermission.reason === "unavailable") return fail(503, "attendance_permission_unavailable", "No fue posible validar el acceso a los detalles laborales.");
  const attendanceStatusAvailable = attendancePermission.allowed;
  const directSessionIds = [...new Set(totals.filter((total) => total.origin_kind === "owner_direct").map((total) => String(total.session_id)))];
  const acknowledgementStatuses = new Map<string, "pending" | "confirmed">();
  let laborWeeks: ReportLaborWeek[] = [];
  let laborWeeksAvailable = false;
  if (attendanceStatusAvailable) {
    laborWeeksAvailable = true;
    const [acknowledgementResult, laborResult] = await Promise.all([
      (async () => {
        const startedAt = performance.now();
        const result = await loadOwnerDirectAcknowledgementStatuses(scope.supabase, scope.company.companyId, directSessionIds);
        diagnostics?.dependency("query", "owner_direct_acknowledgements", performance.now() - startedAt,
          diagnosticErrorCode(result.error));
        return result;
      })(),
      (async () => {
        const selectedEmployees = new Set(totals.map((total) => String(total.employee_id)));
        const employeeNameById = new Map(employeeRows.filter((employee) => selectedEmployees.has(employee.id))
          .map((employee) => [employee.id, `${employee.first_name} ${employee.last_name}`]));
        const employeeWeekPairs = [...new Map(totals.map((total) => {
          const employeeId = String(total.employee_id);
          const weekStart = weekStartForDate(String(total.local_work_date));
          return [`${employeeId}:${weekStart}`, { employeeId, weekStart }];
        })).values()];
        const result = await loadReportLaborWeeks(scope.supabase, scope.company.companyId, employeeNameById,
          employeeWeekPairs, authorizedOvertimeIncluded);
        diagnostics?.dependency("query", "attendance_labor_week_totals", result.metrics.wallDurationMs, result.metrics.errorCode,
          result.metrics.queryCount, result.metrics.peakQueryConcurrency, result.metrics.databaseDurationMs);
        return result;
      })(),
    ]);
    if (acknowledgementResult.error) return fail(503, "attendance_acknowledgements_unavailable", "No fue posible verificar la conformidad de los registros directos.");
    for (const sessionId of directSessionIds) {
      const status = acknowledgementResult.statuses.get(sessionId);
      if (!status) return fail(503, "attendance_acknowledgement_missing", "No fue posible verificar la conformidad vigente de un registro directo.");
      acknowledgementStatuses.set(sessionId, status);
    }
    if (laborResult.error) {
      laborWeeksAvailable = false;
      diagnostics?.failed("weekly_classification", laborResult.metrics.errorCode ?? "labor_week_query_failed");
    } else laborWeeks = laborResult.rows;
  }

  const reportDetailsStartedAt = performance.now();
  const [breakResult, eventResult, authorizationResult, rulesResult] = await Promise.all([
    fetchBatched(scope, "attendance_breaks", "session_id,is_incomplete,counts_as_work,started_at,ended_at,break_rule_id", sessionIds),
    fetchBatched(scope, "attendance_events", "session_id,event_type,occurred_at", sessionIds),
    authorizedOvertimeIncluded ? fetchBatched(scope, "overtime_authorizations", "session_id,minutes,status", sessionIds) : Promise.resolve({ data: [], error: null }),
    scope.supabase.from("break_rules").select("id,name,code").eq("company_id", scope.company.companyId),
  ]);
  diagnostics?.dependency("query", "report_detail_sources", performance.now() - reportDetailsStartedAt,
    diagnosticErrorCode(breakResult.error) ?? diagnosticErrorCode(eventResult.error)
      ?? diagnosticErrorCode(authorizationResult.error) ?? diagnosticErrorCode(rulesResult.error),
    authorizedOvertimeIncluded ? 4 : 3, authorizedOvertimeIncluded ? 4 : 3);
  if (breakResult.error || eventResult.error || authorizationResult.error || rulesResult.error) return fail(503, "report_details_failed", "No fue posible cargar eventos, descansos o autorizaciones.");
  const breakRows = breakResult.data;
  const eventRows = eventResult.data;
  const authorizationRows = authorizationResult.data;
  const ruleById = new Map((rulesResult.data ?? []).map((item) => [item.id, item]));
  const employeeById = new Map(employeeRows.map((item) => [item.id, item]));
  const branchById = new Map(branchRows.map((item) => [item.id, item]));
  const breaksBySession = groupBy(breakRows, (row) => String(row.session_id));
  const eventsBySession = groupBy(eventRows, (row) => String(row.session_id));
  const authBySession = groupBy(authorizationRows, (row) => String(row.session_id));

  const mapped: Omit<ReportRow, "legalCalendar">[] = totals.flatMap((total) => {
    const emp = employeeById.get(String(total.employee_id));
    const branch = branchById.get(String(total.branch_id));
    if (!emp || !branch) return [];
    const id = String(total.session_id);
    const breaks = breaksBySession.get(id) ?? [];
    const sessionEvents = eventsBySession.get(id) ?? [];
    const sortedEvents = [...sessionEvents].sort((a, b) => String(a.occurred_at).localeCompare(String(b.occurred_at)));
    const byType = (events: typeof sortedEvents, type: string) => events.find((event) => event.event_type === type)?.occurred_at as string | undefined;
    const correctionApplied = typeof total.applied_resolution_id === "string";
    const projectedEvents = correctionApplied && Array.isArray(total.effective_events)
      ? (total.effective_events as { event_type: string; occurred_at: string }[])
      : sortedEvents;
    const projectedBreaks = correctionApplied && Array.isArray(total.effective_breaks)
      ? (total.effective_breaks as { started_at: string; ended_at: string | null; is_incomplete?: boolean; counts_as_work: boolean; break_rule_id?: string | null }[])
      : breaks;
    const originalMealBreak = breaks.find((item) => /meal|comida/i.test(`${ruleById.get(String(item.break_rule_id))?.code ?? ""} ${ruleById.get(String(item.break_rule_id))?.name ?? ""}`)) ?? breaks[0];
    const withRules: (Record<string, unknown> & { rule: { code: string; name: string } | null })[] = projectedBreaks.map((item) => ({
      ...item,
      rule: item.break_rule_id ? ruleById.get(String(item.break_rule_id)) as { code: string; name: string } | undefined ?? null : null,
    }));
    const mealBreak = withRules.find((item) => /meal|comida/i.test(`${item.rule?.code ?? ""} ${item.rule?.name ?? ""}`)) ?? withRules[0];
    const pendingReview = total.pending_review === true;
    const incomplete = total.status === "open" || pendingReview || withRules.some((item) => item.is_incomplete || (item.started_at && !item.ended_at));
    const approved = authorizedOvertimeIncluded ? (authBySession.get(id) ?? []).filter((item) => item.status === "approved").reduce((sum, item) => sum + Number(item.minutes), 0) : null;
    const incidents: string[] = [];
    if (pendingReview) incidents.push("Jornada pendiente de revisión");
    else if (incomplete) incidents.push(pendingReview ? "Pendiente de revisión" : total.status === "open" ? "Jornada en curso" : "Descanso incompleto");
    if (total.scheduled_minutes === null) incidents.push("Sin horario programado");
    if (Number(total.lateness_minutes ?? 0) > 0) incidents.push("Retardo");
    if (Number(total.early_departure_minutes ?? 0) > 0) incidents.push("Salida anticipada");
    if (total.status === "closed" && Number(total.detected_overtime_minutes ?? 0) > 0) incidents.push("Tiempo excedente detectado");
    const row: Omit<ReportRow, "legalCalendar"> = {
      sessionId: id, employeeId: emp.id, employeeNumber: emp.employee_number,
      employeeName: `${emp.first_name} ${emp.last_name}`, branchId: branch.id, branchName: branch.name,
      workDate: String(total.local_work_date), timezone: String(total.timezone),
      originKind: total.origin_kind === "agreed_correction" ? "agreed_correction" : total.origin_kind === "owner_direct" ? "owner_direct" : "qr_scan",
      employeeAcknowledgementStatus: total.origin_kind === "owner_direct" && attendanceStatusAvailable ? acknowledgementStatuses.get(id) ?? null : null,
      employeeAcknowledgementAvailable: total.origin_kind === "owner_direct" ? attendanceStatusAvailable : undefined,
      scheduledStartAt: total.scheduled_start_at as string | null, scheduledEndAt: total.scheduled_end_at as string | null,
      scheduledMinutes: total.scheduled_minutes as number | null,
      clockIn: byType(projectedEvents, "clock_in") ?? total.started_at as string | null,
      mealStart: (mealBreak?.started_at as string | null | undefined) ?? null, mealEnd: (mealBreak?.ended_at as string | null | undefined) ?? null,
      clockOut: (correctionApplied ? byType(projectedEvents, "clock_out") : total.ended_at as string | null) ?? byType(projectedEvents, "clock_out") ?? null,
      originalClockIn: byType(sortedEvents, "clock_in") ?? null,
      originalMealStart: (originalMealBreak?.started_at as string | null | undefined) ?? null,
      originalMealEnd: (originalMealBreak?.ended_at as string | null | undefined) ?? null,
      originalClockOut: byType(sortedEvents, "clock_out") ?? null,
      presenceMinutes: Number(total.presence_minutes),
      paidBreakMinutes: Math.max(0, Number(total.all_break_minutes) - Number(total.non_work_break_minutes)),
      unpaidBreakMinutes: Number(total.non_work_break_minutes), allBreakMinutes: Number(total.all_break_minutes),
      effectiveMinutes: Number(total.effective_work_minutes),
      latenessMinutes: total.lateness_minutes as number | null,
      earlyDepartureMinutes: total.early_departure_minutes as number | null,
      detectedOvertimeMinutes: total.status === "open" ? null : total.detected_overtime_minutes as number | null, approvedOvertimeMinutes: approved,
      status: total.status as "open" | "closed", pendingReview, incomplete, unscheduled: total.scheduled_minutes === null, incidents,
      employeeActive: emp.active,
      correctionApplied, appliedResolutionId: typeof total.applied_resolution_id === "string" ? total.applied_resolution_id : null,
      resolutionVersion: typeof total.resolution_version === "number" ? total.resolution_version : null,
      resolutionAppliedAt: typeof total.resolution_applied_at === "string" ? total.resolution_applied_at : null,
      resolutionImpact: typeof total.resolution_impact === "string" ? total.resolution_impact : null,
    };
    if (filters.status === "open" && (row.status !== "open" || row.pendingReview)) return [];
    if (filters.status === "closed" && (row.status !== "closed" || incomplete)) return [];
    if (filters.status === "incomplete" && !incomplete) return [];
    return [row];
  });
  const classifiedRows = classifyAttendanceCalendarRows(mapped).map((row) => {
    if (row.legalCalendar.weeklyRestReview === "possible_consecutive_seven_workdays") {
      row.incidents.push("Revisar descanso semanal: hay registros de trabajo durante siete fechas consecutivas");
    }
    return row;
  });
  const paged = params.get("all") === "true" ? classifiedRows : (() => {
    const page = Math.max(1, Number(params.get("page") ?? 1) || 1);
    const pageSize = Math.max(1, Math.min(100, Number(params.get("pageSize") ?? 50) || 50));
    return classifiedRows.slice((page - 1) * pageSize, page * pageSize);
  })();
  const summary: ReportSummary = {
    employees: new Set(classifiedRows.map((item) => item.employeeId)).size, sessions: classifiedRows.length,
    presenceMinutes: sum(classifiedRows, (item) => item.presenceMinutes), effectiveMinutes: sum(classifiedRows, (item) => item.effectiveMinutes),
    paidBreakMinutes: sum(classifiedRows, (item) => item.paidBreakMinutes), unpaidBreakMinutes: sum(classifiedRows, (item) => item.unpaidBreakMinutes),
    latenessMinutes: sum(classifiedRows, (item) => item.latenessMinutes ?? 0), earlyDepartureMinutes: sum(classifiedRows, (item) => item.earlyDepartureMinutes ?? 0),
    detectedOvertimeMinutes: sum(classifiedRows, (item) => item.detectedOvertimeMinutes ?? 0), approvedOvertimeMinutes: authorizedOvertimeIncluded ? sum(classifiedRows, (item) => item.approvedOvertimeMinutes ?? 0) : null,
    incomplete: classifiedRows.filter((item) => item.incomplete).length, open: classifiedRows.filter((item) => item.status === "open" && !item.pendingReview).length,
    pendingReview: classifiedRows.filter((item) => item.pendingReview).length,
    incidents: classifiedRows.filter((item) => item.incidents.length > 0).length,
  };
  const dayMap = new Map<string, { effectiveMinutes: number; scheduledMinutes: number }>();
  const branchMap = new Map<string, { name: string; effectiveMinutes: number; scheduledMinutes: number }>();
  const employeeMap = new Map<string, { name: string; latenessMinutes: number }>();
  for (const item of classifiedRows) {
    const day = dayMap.get(item.workDate) ?? { effectiveMinutes: 0, scheduledMinutes: 0 };
    day.effectiveMinutes += item.effectiveMinutes; day.scheduledMinutes += item.scheduledMinutes ?? 0; dayMap.set(item.workDate, day);
    const branch = branchMap.get(item.branchId) ?? { name: item.branchName, effectiveMinutes: 0, scheduledMinutes: 0 };
    branch.effectiveMinutes += item.effectiveMinutes; branch.scheduledMinutes += item.scheduledMinutes ?? 0; branchMap.set(item.branchId, branch);
    const employee = employeeMap.get(item.employeeId) ?? { name: item.employeeName, latenessMinutes: 0 };
    employee.latenessMinutes += item.latenessMinutes ?? 0; employeeMap.set(item.employeeId, employee);
  }
  return {
    ok: true, scope, filters, rows: paged, totalRows: classifiedRows.length, truncated,
    branches: branchRows.map((item) => ({ id: item.id, name: item.name })),
    employees: employeeRows.map((item) => ({ id: item.id, employeeNumber: item.employee_number, name: `${item.first_name} ${item.last_name}`, branchId: item.branch_id })),
    summary, analytics: {
      byDay: [...dayMap].sort(([a], [b]) => a.localeCompare(b)).map(([date, data]) => ({ date, ...data })),
      byEmployee: [...employeeMap.values()].sort((a, b) => b.latenessMinutes - a.latenessMinutes).slice(0, 12),
      byBranch: [...branchMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    }, laborWeeks, laborWeeksAvailable, attendanceStatusAvailable, payPeriodRule,
  };
}

async function fetchBatched(scope: AdminScope, table: "attendance_breaks" | "attendance_events" | "overtime_authorizations", columns: string, sessionIds: string[]) {
  const result: Record<string, unknown>[] = [];
  for (let start = 0; start < sessionIds.length; start += 250) {
    const batchSessionIds = sessionIds.slice(start, start + 250);
    const pageResult = await fetchAllCursorPages(async ({ afterId, pageSize, countOnly }): Promise<CursorPage<Record<string, unknown> & { id: string }>> => {
      const options = countOnly || afterId === null ? { count: "exact" as const, head: countOnly } : undefined;
      let query = scope.supabase.from(table).select(countOnly ? "id" : `${columns},id`, options)
        .eq("company_id", scope.company.companyId).in("session_id", batchSessionIds);
      if (countOnly) return await query as unknown as CursorPage<Record<string, unknown> & { id: string }>;
      if (afterId) query = query.gt("id", afterId);
      return await query.order("id", { ascending: true }).range(0, pageSize - 1) as unknown as CursorPage<Record<string, unknown> & { id: string }>;
    }, REPORT_PAGE_SIZE);
    if (pageResult.error) return { data: [], error: pageResult.error };
    result.push(...pageResult.data as unknown as Record<string, unknown>[]);
  }
  return { data: result, error: null };
}

function groupBy<T>(items: T[], keyOf: (item: T) => string) {
  const result = new Map<string, T[]>();
  for (const item of items) {
    const key = keyOf(item);
    result.set(key, [...(result.get(key) ?? []), item]);
  }
  return result;
}

function sum(items: ReportRow[], value: (item: ReportRow) => number) {
  return items.reduce((total, item) => total + value(item), 0);
}

function emptySummary(authorizedOvertimeIncluded: boolean): ReportSummary {
  return { employees: 0, sessions: 0, presenceMinutes: 0, effectiveMinutes: 0, paidBreakMinutes: 0, unpaidBreakMinutes: 0, latenessMinutes: 0, earlyDepartureMinutes: 0, detectedOvertimeMinutes: 0, approvedOvertimeMinutes: authorizedOvertimeIncluded ? 0 : null, incomplete: 0, open: 0, pendingReview: 0, incidents: 0 };
}

export function reportResponseError(result: Extract<ReportResult, { ok: false }>) {
  return Response.json({ error: { code: result.code, message: result.message } }, { status: result.status, headers: { "Cache-Control": "no-store" } });
}

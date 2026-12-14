import { z } from "zod";

import { apiError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { dateInTimeZone } from "@/lib/datetime";
import { decodeAttendanceHistoryCursor, encodeAttendanceHistoryCursor } from "@/lib/attendance/history-cursor";
import { isAttendanceHistoryPeriod, isCalendarDate, type AttendanceHistoryPeriod } from "@/lib/attendance/history-period";
import { getAttendanceStatus, hasAttendanceIncident } from "@/lib/attendance/presentation";
import { loadOwnerDirectAcknowledgementStatuses } from "@/lib/attendance/owner-direct-acknowledgement";

const dateSchema = z.string().refine(isCalendarDate);
const idSchema = z.string().uuid();
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 100;
const MAX_SESSION_SCAN_PER_REQUEST = 500;
const employeeStatusValues = ["all", "active", "inactive"] as const;

export async function GET(request: Request) {
  const result = await resolveAdminScope(request);
  if (!result.ok) return scopeError(result);
  const { scope } = result;
  const params = new URL(request.url).searchParams;
  const { data: branches, error: branchesError } = await scope.supabase
    .from("branches").select("id,name,timezone,active").eq("company_id", scope.company.companyId).order("name");
  if (branchesError) return apiError("attendance_branches_failed", "No fue posible cargar las sucursales.", 503);

  const todayDates = (branches ?? []).map((branch) => dateInTimeZone(new Date(), branch.timezone));
  const defaultTo = todayDates.sort().at(-1) ?? dateInTimeZone(new Date(), "America/Mexico_City");
  const to = params.get("to") || defaultTo;
  const branchId = params.get("branchId");
  const employeeId = params.get("employeeId");
  const includeEmployeeOptions = params.get("includeEmployees") !== "false";
  const status = params.get("status") ?? "all";
  const employeeStatusParam = params.get("employeeStatus") ?? "all";
  const periodParam = params.get("period");
  const requestedPageSize = params.get("pageSize");
  const parsedPageSize = requestedPageSize === null ? DEFAULT_PAGE_SIZE : Number(requestedPageSize);
  if (!Number.isInteger(parsedPageSize) || parsedPageSize < 1) return apiError("invalid_attendance_page_size", "El tamaño de página no es válido.", 400);
  const pageSize = Math.min(parsedPageSize, MAX_PAGE_SIZE);
  if (!dateSchema.safeParse(to).success) return apiError("invalid_attendance_range", "Selecciona un rango de fechas válido.", 400);
  if (branchId && !idSchema.safeParse(branchId).success) return apiError("attendance_branch_forbidden", "La sucursal no pertenece a esta empresa o está inactiva.", 403);
  if (employeeId && !idSchema.safeParse(employeeId).success) return apiError("invalid_attendance_employee", "El empleado seleccionado no es válido.", 400);
  if (!["all", "open", "closed", "incomplete", "unscheduled", "incidents"].includes(status)) return apiError("invalid_attendance_status", "El estado seleccionado no es válido.", 400);
  if (periodParam !== null && !isAttendanceHistoryPeriod(periodParam)) return apiError("invalid_attendance_period", "Selecciona un periodo válido.", 400);
  if (!employeeStatusValues.includes(employeeStatusParam as typeof employeeStatusValues[number])) return apiError("invalid_attendance_employee_status", "Selecciona la situación actual de empleado válida.", 400);
  const period: AttendanceHistoryPeriod | "custom" = periodParam ?? "custom";
  const employeeStatus = employeeStatusParam as typeof employeeStatusValues[number];

  const cursorToken = params.get("cursor");
  const expectedCursorContext = { companyId: scope.company.companyId, to, branchId, employeeId, employeeStatus, period, status, pageSize };
  const decodedCursor = cursorToken ? decodeAttendanceHistoryCursor(cursorToken, expectedCursorContext) : null;
  if (cursorToken && !decodedCursor) return apiError("invalid_attendance_cursor", "El cursor no corresponde a los filtros actuales.", 400);
  const fromParam = params.get("from");
  let from = fromParam || decodedCursor?.context.from || null;
  if (!from) {
    const { data: earliest, error: earliestError } = await scope.supabase.from("attendance_sessions")
      .select("local_work_date").eq("company_id", scope.company.companyId)
      .order("local_work_date", { ascending: true }).order("id", { ascending: true }).limit(1).maybeSingle();
    if (earliestError) return apiError("attendance_sessions_failed", "No fue posible consultar el historial de jornadas.", 503);
    from = earliest?.local_work_date ?? to;
  }
  const resolvedFrom = from ?? to;
  if (!dateSchema.safeParse(resolvedFrom).success || resolvedFrom > to) return apiError("invalid_attendance_range", "Selecciona un rango de fechas válido.", 400);
  if (decodedCursor && decodedCursor.context.from !== resolvedFrom) return apiError("invalid_attendance_cursor", "El cursor no corresponde al rango de fechas actual.", 400);
  if (decodedCursor && (decodedCursor.localWorkDate < resolvedFrom || decodedCursor.localWorkDate > to)) return apiError("invalid_attendance_cursor", "El cursor queda fuera del rango de fechas actual.", 400);
  if (branchId && !(branches ?? []).some((branch) => branch.id === branchId && branch.active)) {
    return apiError("attendance_branch_forbidden", "La sucursal no pertenece a esta empresa o está inactiva.", 403);
  }

  const sessions: Array<{ id: string; employee_id: string; branch_id: string; local_work_date: string; timezone: string; status: "open" | "closed" | "pending_review"; started_at: string; ended_at: string | null; scheduled_start_at: string | null; scheduled_end_at: string | null; assignment_id: string | null }> = [];
  let scanPosition = decodedCursor ? { localWorkDate: decodedCursor.localWorkDate, id: decodedCursor.id } : null;
  let scanCount = 0;
  let exhausted = false;
  const maxScan = employeeStatus === "all" ? pageSize + 1 : MAX_SESSION_SCAN_PER_REQUEST;
  while (scanCount < maxScan && sessions.length <= pageSize) {
    const limit = Math.min(100, maxScan - scanCount, employeeStatus === "all" ? pageSize + 1 - sessions.length : 100);
    let query = scope.supabase.from("attendance_sessions")
      .select("id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at,scheduled_start_at,scheduled_end_at,assignment_id")
      .eq("company_id", scope.company.companyId).gte("local_work_date", resolvedFrom).lte("local_work_date", to)
      .order("local_work_date", { ascending: false }).order("id", { ascending: false }).limit(limit);
    if (scanPosition) query = query.or(`local_work_date.lt.${scanPosition.localWorkDate},and(local_work_date.eq.${scanPosition.localWorkDate},id.lt.${scanPosition.id})`);
    if (branchId) query = query.eq("branch_id", branchId);
    if (employeeId) query = query.eq("employee_id", employeeId);
    if (status === "open") query = query.in("status", ["open", "pending_review"]);
    else if (status === "closed") query = query.eq("status", status);
    const { data: fetchedSessions, error: sessionsError } = await query;
    if (sessionsError) return apiError("attendance_sessions_failed", "No fue posible consultar las jornadas.", 503);
    const rawSessions = fetchedSessions ?? [];
    scanCount += rawSessions.length;
    if (rawSessions.length) {
      const lastScanned = rawSessions.at(-1)!;
      scanPosition = { localWorkDate: lastScanned.local_work_date, id: lastScanned.id };
      if (employeeStatus === "all") sessions.push(...rawSessions);
      else {
        const employeeIdsInChunk = [...new Set(rawSessions.map((item) => item.employee_id))];
        const { data: employeeStates, error: employeeStatesError } = await scope.supabase.from("employees").select("id,active")
          .eq("company_id", scope.company.companyId).in("id", employeeIdsInChunk);
        if (employeeStatesError) return apiError("attendance_details_failed", "No fue posible validar la situación actual de empleados.", 503);
        const currentActiveById = new Map((employeeStates ?? []).map((employee) => [employee.id, employee.active]));
        sessions.push(...rawSessions.filter((item) => currentActiveById.get(item.employee_id) === (employeeStatus === "active")));
      }
    }
    if (rawSessions.length < limit) exhausted = true;
    if (!rawSessions.length || exhausted) break;
  }
  const hasMore = sessions.length > pageSize || !exhausted;
  const pageSessions = sessions.slice(0, pageSize);
  const cursorPosition = sessions.length > pageSize && pageSessions.length
    ? { localWorkDate: pageSessions.at(-1)!.local_work_date, id: pageSessions.at(-1)!.id }
    : hasMore && scanPosition ? scanPosition : null;
  const nextCursor = hasMore && cursorPosition
    ? encodeAttendanceHistoryCursor({ localWorkDate: cursorPosition.localWorkDate, id: cursorPosition.id }, {
      companyId: scope.company.companyId, from: resolvedFrom, to, branchId, employeeId, employeeStatus, period, status, pageSize,
    })
    : null;
  const sessionIds = pageSessions.map((item) => item.id);
  const employeeIds = [...new Set(pageSessions.map((item) => item.employee_id))];
  const employeeOptionsQuery = includeEmployeeOptions
    ? scope.supabase.from("employees").select("id,employee_number,first_name,last_name,branch_id").eq("company_id", scope.company.companyId).order("first_name").order("id").limit(1001)
    : Promise.resolve({ data: [], error: null });
  const [{ data: totals, error: totalsError }, { data: employees, error: employeesError }, employeeOptionsResult] = await Promise.all([
    sessionIds.length ? scope.supabase.from("attendance_session_totals").select("session_id,employee_id,local_work_date,timezone,status,started_at,ended_at,scheduled_minutes,presence_minutes,all_break_minutes,non_work_break_minutes,effective_work_minutes,schedule_delta_minutes,lateness_minutes,early_departure_minutes,detected_overtime_minutes,has_incomplete_breaks,pending_review,applied_resolution_id,effective_events,effective_breaks,origin_kind").eq("company_id", scope.company.companyId).in("session_id", sessionIds) : Promise.resolve({ data: [], error: null }),
    employeeIds.length ? scope.supabase.from("employees").select("id,employee_number,first_name,last_name,active").eq("company_id", scope.company.companyId).in("id", employeeIds) : Promise.resolve({ data: [], error: null }),
    employeeOptionsQuery,
  ]);
  if (totalsError) return apiError("attendance_totals_failed", "No fue posible consultar los cálculos de asistencia.", 503);
  if (employeesError || employeeOptionsResult.error) return apiError("attendance_details_failed", "No fue posible cargar el detalle de las jornadas.", 503);
  const directSessionIds = (totals ?? []).filter((total) => total.origin_kind === "owner_direct").map((total) => total.session_id);
  const acknowledgementResult = await loadOwnerDirectAcknowledgementStatuses(scope.supabase, scope.company.companyId, directSessionIds);
  if (acknowledgementResult.error) return apiError("attendance_acknowledgements_failed", "No fue posible consultar la conformidad de los registros directos.", 503);
  if (directSessionIds.some((sessionId) => !acknowledgementResult.statuses.has(sessionId))) return apiError("attendance_acknowledgement_missing", "No fue posible verificar la conformidad vigente de un registro directo.", 503);

  const sessionById = new Map(pageSessions.map((item) => [item.id, item]));
  const sessionOrder = new Map(pageSessions.map((item, index) => [item.id, index]));
  const employeeById = new Map((employees ?? []).map((item) => [item.id, item]));
  const visibleTotals = totals ?? [];
  const employeeOptions = (employeeOptionsResult.data ?? []).slice(0, 1000);
  const branchById = new Map((branches ?? []).map((branch) => [branch.id, branch]));
  const mappedItems = visibleTotals.flatMap((total) => {
    const session = sessionById.get(total.session_id);
    const employee = employeeById.get(total.employee_id);
    if (!session || !employee) return [];
    const branch = branchById.get(session.branch_id);
    const incomplete = total.has_incomplete_breaks;
    return [{
      ...total,
      branchId: session.branch_id,
      branchName: branch?.name ?? "Sucursal",
      status: total.applied_resolution_id ? "closed" : session.status,
      startedAt: total.started_at,
      endedAt: total.ended_at,
      originalStartedAt: session.started_at,
      originalEndedAt: session.ended_at,
      correctionApplied: Boolean(total.applied_resolution_id),
      sourceKind: total.origin_kind === "agreed_correction" ? "agreed_correction" : total.origin_kind === "owner_direct" ? "owner_direct" : "qr_scan",
      employeeAcknowledgementStatus: total.origin_kind === "owner_direct" ? acknowledgementResult.statuses.get(total.session_id) ?? "pending" : null,
      appliedResolutionId: total.applied_resolution_id,
      effectiveEvents: total.effective_events,
      effectiveBreaks: total.effective_breaks,
      scheduledStartAt: session.scheduled_start_at,
      scheduledEndAt: session.scheduled_end_at,
      assignmentId: session.assignment_id,
      hasIncompleteBreaks: incomplete,
      classification: getAttendanceStatus({ status: session.status, incompleteBreaks: incomplete, scheduledMinutes: total.scheduled_minutes }),
      employee: { id: employee.id, employeeNumber: employee.employee_number, name: `${employee.first_name} ${employee.last_name}`, isActive: employee.active },
      branchTimezone: branch?.timezone ?? total.timezone,
    }];
  });
  const items = mappedItems.filter((item) => {
    if (status === "incomplete") return item.classification === "incomplete" || item.classification === "pending_review";
    if (status === "unscheduled") return item.classification === "unscheduled";
    if (status === "incidents") return hasAttendanceIncident({ status: item.status, incompleteBreaks: item.hasIncompleteBreaks, scheduledMinutes: item.scheduled_minutes, latenessMinutes: item.lateness_minutes, earlyDepartureMinutes: item.early_departure_minutes });
    return true;
  }).sort((left, right) => (sessionOrder.get(left.session_id) ?? 0) - (sessionOrder.get(right.session_id) ?? 0));
  return Response.json({ from: resolvedFrom, to, today: defaultTo, branches: (branches ?? []).filter((branch) => branch.active), employees: employeeOptions.map((item) => ({ id: item.id, employeeNumber: item.employee_number, name: `${item.first_name} ${item.last_name}`, branchId: item.branch_id })), employeeOptionsTruncated: includeEmployeeOptions && (employeeOptionsResult.data ?? []).length > employeeOptions.length, truncated: hasMore, pagination: { pageSize, hasMore, nextCursor }, items,
    summary: {
      sessions: items.length,
      employees: new Set(items.map((item) => item.employee.id)).size,
      open: items.filter((item) => item.classification === "open").length,
      closed: items.filter((item) => item.status === "closed").length,
      incomplete: items.filter((item) => item.status === "pending_review" || item.hasIncompleteBreaks).length,
      unscheduled: items.filter((item) => item.classification === "unscheduled").length,
      incidents: items.filter((item) => hasAttendanceIncident({ status: item.status, incompleteBreaks: item.hasIncompleteBreaks, scheduledMinutes: item.scheduled_minutes, latenessMinutes: item.lateness_minutes, earlyDepartureMinutes: item.early_departure_minutes })).length,
      presenceMinutes: items.reduce((sum, item) => sum + item.presence_minutes, 0),
      effectiveMinutes: items.reduce((sum, item) => sum + item.effective_work_minutes, 0),
    },
  }, { headers: { "Cache-Control": "no-store, private" } });
}

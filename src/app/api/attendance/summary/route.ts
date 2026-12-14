import { z } from "zod";

import { apiError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { dateInTimeZone } from "@/lib/datetime";
import { isAttendanceHistoryPeriod, isCalendarDate } from "@/lib/attendance/history-period";

const dateSchema = z.string().refine(isCalendarDate);
const uuidSchema = z.string().uuid();
const statuses = ["all", "open", "closed", "incomplete", "unscheduled", "incidents"] as const;
const employeeStatuses = ["all", "active", "inactive"] as const;
const groupings = ["day", "week", "month", "year"] as const;

export async function GET(request: Request) {
  const result = await resolveAdminScope(request);
  if (!result.ok) return scopeError(result);
  const { scope } = result;
  const params = new URL(request.url).searchParams;
  const period = params.get("period") ?? "historical";
  const branchId = params.get("branchId") || null;
  const employeeId = params.get("employeeId") || null;
  const employeeStatus = params.get("employeeStatus") ?? "all";
  const status = params.get("status") ?? "all";
  const groupBy = params.get("groupBy") ?? "day";
  if (!isAttendanceHistoryPeriod(period)) return apiError("invalid_attendance_period", "Selecciona un periodo válido.", 400);
  if (!employeeStatuses.includes(employeeStatus as typeof employeeStatuses[number])) return apiError("invalid_attendance_employee_status", "Selecciona la situación actual de empleado válida.", 400);
  if (!statuses.includes(status as typeof statuses[number])) return apiError("invalid_attendance_status", "El estado seleccionado no es válido.", 400);
  if (!groupings.includes(groupBy as typeof groupings[number])) return apiError("invalid_attendance_grouping", "La agrupación temporal no es válida.", 400);
  if (branchId && !uuidSchema.safeParse(branchId).success) return apiError("attendance_branch_forbidden", "La sucursal no pertenece a esta empresa o está inactiva.", 403);
  if (employeeId && !uuidSchema.safeParse(employeeId).success) return apiError("invalid_attendance_employee", "El empleado seleccionado no es válido.", 400);

  const { data: branches, error: branchesError } = await scope.supabase
    .from("branches").select("id,timezone,active").eq("company_id", scope.company.companyId);
  if (branchesError) return apiError("attendance_summary_scope_failed", "No fue posible validar el alcance de la consulta.", 503);
  if (branchId && !(branches ?? []).some((branch) => branch.id === branchId && branch.active)) {
    return apiError("attendance_branch_forbidden", "La sucursal no pertenece a esta empresa o está inactiva.", 403);
  }

  const branchDates = (branches ?? []).map((branch) => dateInTimeZone(new Date(), branch.timezone));
  const defaultTo = branchDates.sort().at(-1) ?? dateInTimeZone(new Date(), "America/Mexico_City");
  const to = params.get("to") || defaultTo;
  const requestedFrom = params.get("from") || null;
  if (!dateSchema.safeParse(to).success || (requestedFrom && !dateSchema.safeParse(requestedFrom).success)) {
    return apiError("invalid_attendance_range", "Selecciona fechas laborales válidas.", 400);
  }
  let from = requestedFrom;
  const overtimePermissionPromise = scope.supabase.rpc("current_user_has_company_permission", {
    p_company_id: scope.company.companyId,
    p_permission: "overtime.manage",
  });
  if (!from) {
    const { data: earliest, error } = await scope.supabase.rpc("attendance_history_first_date", {
      p_company_id: scope.company.companyId,
      p_branch_id: branchId,
      p_employee_id: employeeId,
      p_employee_status: employeeStatus,
    });
    if (error) return apiError("attendance_summary_scope_failed", "No fue posible determinar la cobertura histórica.", 503);
    from = typeof earliest === "string" && earliest <= to ? earliest : to;
  }
  const resolvedFrom = from ?? to;
  if (resolvedFrom > to) return apiError("invalid_attendance_range", "El inicio del periodo debe ser anterior al final.", 400);

  const overtimePermission = await overtimePermissionPromise;
  if (overtimePermission.error) return apiError("attendance_summary_permission_failed", "No fue posible validar el acceso a autorizaciones de horas extra.", 503);

  const { data, error } = await scope.supabase.rpc("attendance_labor_history_summary", {
    p_company_id: scope.company.companyId,
    p_from: resolvedFrom,
    p_to: to,
    p_branch_id: branchId,
    p_employee_id: employeeId,
    p_employee_status: employeeStatus,
    p_status: status,
    p_group_by: groupBy,
    p_include_authorized_overtime: overtimePermission.data === true,
  });
  if (error) {
    if (error.code === "57014" || error.code === "54000") {
      return Response.json({ status: "resource_limit", error: { code: "attendance_summary_resource_limit", message: "La consulta excede el límite de recursos; no se devuelven totales parciales." } }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
    }
    return apiError("attendance_summary_failed", "No fue posible calcular el resumen histórico.", 503);
  }
  const summary = data as { status?: string } | null;
  if (summary?.status === "resource_limit") {
    return Response.json({ ...summary, error: { code: "attendance_summary_resource_limit", message: "El conjunto supera el límite de recursos; no se devuelven totales parciales." } }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
  }
  return Response.json({
    ...summary,
    filters: { period, from: resolvedFrom, to, branchId, employeeId, employeeStatus, status, groupBy, authorizedOvertimeIncluded: overtimePermission.data === true },
  }, { headers: { "Cache-Control": "no-store, private" } });
}

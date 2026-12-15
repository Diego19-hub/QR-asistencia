import { z } from "zod";

import { apiError, checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { loadAssignedCorrectionSchedules } from "@/lib/attendance/assigned-correction-schedule";
import { isCalendarDate } from "@/lib/attendance/history-period";
import { previewOwnerDirectTemplate } from "@/lib/attendance/owner-direct-preparation";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

const uuid = z.string().uuid();
const requestSchema = z.object({
  branchId: uuid,
  workDate: z.string().refine(isCalendarDate),
  employeeIds: z.array(uuid).min(1).max(100).refine((ids) => new Set(ids).size === ids.length),
}).strict();

function localDate(now: Date, timezone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return apiError("invalid_origin", "No se pudo validar el origen de la solicitud.", 403);
  const resolved = await resolveAdminScope(request);
  if (!resolved.ok) return scopeError(resolved);
  const { scope } = resolved;
  const permission = await checkAdminCompanyPermission(scope, "attendance.record_direct");
  const denied = permissionCheckError(permission, "Solo una persona propietaria autorizada puede preparar registros directos.");
  if (denied) return denied;

  const body = await readBoundedJson(request, 32_000);
  if (!body.ok) return apiError("invalid_body", "La solicitud excede el tamaño permitido o no contiene JSON válido.", 400);
  const parsed = requestSchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_direct_attendance_preview", "Selecciona una sucursal, fecha y empleados válidos.", 400);
  const { branchId, workDate, employeeIds } = parsed.data;

  const [branchResult, employeesResult] = await Promise.all([
    scope.supabase.from("branches").select("id,timezone,active").eq("company_id", scope.company.companyId).eq("id", branchId).maybeSingle(),
    scope.supabase.from("employees").select("id,first_name,last_name,branch_id,active,hired_on,terminated_on")
      .eq("company_id", scope.company.companyId).eq("branch_id", branchId).in("id", employeeIds),
  ]);
  if (branchResult.error || employeesResult.error) return apiError("direct_attendance_context_unavailable", "No fue posible consultar el contexto autorizado de la jornada.", 503);
  const branch = branchResult.data;
  if (!branch?.active || !branch.timezone) return apiError("direct_attendance_branch_unavailable", "La sucursal no está disponible o no tiene zona horaria.", 404);
  try { new Intl.DateTimeFormat("es-MX", { timeZone: branch.timezone }); }
  catch { return apiError("direct_attendance_timezone_invalid", "La zona horaria de la sucursal no es válida.", 503); }
  if (workDate > localDate(new Date(), branch.timezone)) return apiError("direct_attendance_future_date", "No se pueden preparar registros para una fecha futura.", 400);
  if ((employeesResult.data ?? []).length !== employeeIds.length) return apiError("direct_attendance_employee_unavailable", "Uno o más empleados no están disponibles en la sucursal seleccionada.", 404);
  if ((employeesResult.data ?? []).some((employee) => !employee.active || (employee.hired_on && workDate < employee.hired_on) || (employee.terminated_on && workDate > employee.terminated_on))) {
    return apiError("direct_attendance_employee_inactive", "La fecha debe corresponder al periodo laboral de cada empleado activo.", 409);
  }

  const [schedules, sessionsResult] = await Promise.all([
    loadAssignedCorrectionSchedules(scope.supabase, scope.company.companyId, employeeIds, workDate),
    scope.supabase.from("attendance_sessions").select("employee_id,local_work_date,status")
      .eq("company_id", scope.company.companyId).in("employee_id", employeeIds)
      .or(`local_work_date.eq.${workDate},status.eq.open`),
  ]);
  if (sessionsResult.error) return apiError("direct_attendance_conflict_check_failed", "No fue posible comprobar si ya existe una jornada para esos empleados.", 503);
  const sessionByEmployee = new Map<string, { workDate: string; status: string }[]>();
  for (const row of sessionsResult.data ?? []) {
    const rows = sessionByEmployee.get(row.employee_id) ?? [];
    rows.push({ workDate: row.local_work_date, status: row.status });
    sessionByEmployee.set(row.employee_id, rows);
  }

  const items = [];
  for (const employee of employeesResult.data ?? []) {
    const schedule = schedules.get(employee.id);
    if (!schedule || schedule.status === "unavailable") return apiError("direct_attendance_schedule_unavailable", "No fue posible verificar el horario histórico de todos los empleados.", 503);
    if (schedule.status === "ambiguous") return apiError("direct_attendance_schedule_ambiguous", "Hay horarios superpuestos para uno o más empleados en esa fecha.", 409);
    if (schedule.assignment && schedule.assignment.branchId !== branchId) return apiError("direct_attendance_historical_branch_mismatch", "La asignación histórica de un empleado corresponde a otra sucursal.", 409);
    const timezone = schedule.assignment?.timezone ?? branch.timezone;
    if (!timezone) return apiError("direct_attendance_timezone_unavailable", "No hay una zona horaria laboral para preparar esta jornada.", 409);
    try { new Intl.DateTimeFormat("es-MX", { timeZone: timezone }); }
    catch { return apiError("direct_attendance_timezone_invalid", "La zona horaria laboral del horario histórico no es válida.", 503); }
    const conflicts = (sessionByEmployee.get(employee.id) ?? []).filter((row) => row.workDate === workDate || row.status === "open");
    const reference = schedule.reference;
    items.push({
      employee: { id: employee.id, name: `${employee.first_name} ${employee.last_name}`.trim() },
      workDate,
      timezone,
      scheduleReference: reference,
      templatePreview: reference ? previewOwnerDirectTemplate(reference, workDate, timezone) : null,
      scheduleTemplateConfirmed: false,
      requiresExplicitConfirmation: true,
      canSubmit: conflicts.length === 0,
      conflict: conflicts.length ? { code: "attendance_exists_or_open", message: "Ya existe una jornada para esa fecha o permanece otra jornada abierta." } : null,
    });
  }

  return Response.json({ branchId, workDate, items }, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

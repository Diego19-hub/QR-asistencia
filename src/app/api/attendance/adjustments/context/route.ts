import { z } from "zod";
import { checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError, apiError } from "@/lib/admin/scope";
import { loadAssignedCorrectionSchedule } from "@/lib/attendance/assigned-correction-schedule";
import { isCalendarDate } from "@/lib/attendance/history-period";

const uuid = z.string().uuid();

export async function GET(request: Request) {
  const resolved = await resolveAdminScope(request);
  if (!resolved.ok) return scopeError(resolved);
  const { scope } = resolved;
  const permission = await checkAdminCompanyPermission(scope, "attendance.adjust");
  const denied = permissionCheckError(permission, "No tienes permiso para preparar esta propuesta de asistencia.");
  if (denied) return denied;
  const params = new URL(request.url).searchParams;
  const employeeId = params.get("employeeId"); const requestedBranchId = params.get("branchId"); const workDate = params.get("workDate");
  if ([...params.keys()].some((key) => !["companyId", "employeeId", "branchId", "workDate"].includes(key))
    || !employeeId || !uuid.safeParse(employeeId).success || (requestedBranchId && !uuid.safeParse(requestedBranchId).success) || !workDate || !isCalendarDate(workDate)) {
    return apiError("invalid_correction_context", "Selecciona empleado y fecha laboral válidos.", 400);
  }

  const [employee, schedule] = await Promise.all([
    scope.supabase.from("employees").select("id").eq("company_id", scope.company.companyId).eq("id", employeeId).maybeSingle(),
    loadAssignedCorrectionSchedule(scope.supabase, scope.company.companyId, employeeId, workDate),
  ]);
  if (employee.error || schedule.status === "unavailable") return apiError("correction_context_unavailable", "No fue posible determinar el horario histórico.", 503);
  if (!employee.data) return apiError("correction_context_not_found", "El empleado no está disponible en el alcance autorizado.", 404);
  if (schedule.status === "ambiguous") return apiError("correction_context_ambiguous", "Hay asignaciones laborales superpuestas para esa fecha; solicita revisión.", 409);
  const branchId = schedule.assignment?.branchId ?? requestedBranchId;
  if (!branchId) return apiError("correction_context_not_found", "Selecciona la sucursal para consultar una fecha sin asignación histórica.", 400);
  if (requestedBranchId && schedule.assignment && schedule.assignment.branchId !== requestedBranchId) return apiError("correction_context_branch_mismatch", "La sucursal elegida no coincide con la asignación laboral de esa fecha.", 409);
  const { data: branch, error: branchError } = await scope.supabase.from("branches").select("id,timezone").eq("company_id", scope.company.companyId).eq("id", branchId).maybeSingle();
  if (branchError) return apiError("correction_context_unavailable", "No fue posible determinar la zona horaria laboral.", 503);
  if (!branch) return apiError("correction_context_not_found", "El empleado o la sucursal no están disponibles en el alcance autorizado.", 404);
  if (schedule.assignment && !schedule.assignment.timezone) return apiError("correction_context_missing", "La asignación histórica no conserva una zona horaria; no se puede preparar esta propuesta con seguridad.", 409);
  const timezone = schedule.assignment ? schedule.assignment.timezone : branch.timezone;
  if (!timezone) return apiError("correction_context_missing", "No hay una zona horaria laboral disponible para esta fecha.", 409);
  try { new Intl.DateTimeFormat("es-MX", { timeZone: timezone }); }
  catch { return apiError("correction_context_invalid", "La zona horaria laboral no es válida.", 503); }
  return Response.json({ workDate, timezone, timezoneSource: schedule.assignment ? "historical_assignment" : "branch_timezone_at_request_unverified_historically", scheduleReference: schedule.reference }, {
    headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" },
  });
}

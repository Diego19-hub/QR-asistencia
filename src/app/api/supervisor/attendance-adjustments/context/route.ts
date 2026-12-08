import { z } from "zod";
import { isCalendarDate } from "@/lib/attendance/history-period";
import { resolveSupervisorAdjustmentScope } from "@/lib/attendance/supervisor-adjustment-scope";

const uuid = z.string().uuid();
function failure(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

export async function GET(request: Request) {
  const resolved = await resolveSupervisorAdjustmentScope();
  if (!resolved.ok) return resolved.response;
  const { supabase, companyId, branches } = resolved;
  const params = new URL(request.url).searchParams;
  const branchId = params.get("branchId");
  const employeeId = params.get("employeeId");
  const workDate = params.get("workDate");
  if ([...params.keys()].some((key) => !["branchId", "employeeId", "workDate"].includes(key))
    || !branchId || !uuid.safeParse(branchId).success || !employeeId || !uuid.safeParse(employeeId).success || !workDate || !isCalendarDate(workDate)) {
    return failure("invalid_correction_context", "Selecciona empleado, sucursal y fecha laboral válidos.", 400);
  }
  const branch = branches.find((item) => item.id === branchId);
  if (!branch) return failure("branch_forbidden", "La sucursal no está dentro de tu alcance autorizado.", 403);
  const [employee, assignment] = await Promise.all([
    supabase.from("employees").select("id").eq("company_id", companyId).eq("id", employeeId).eq("branch_id", branchId).eq("active", true).maybeSingle(),
    supabase.from("schedule_assignments").select("branch_id,timezone,starts_on,ends_on").eq("company_id", companyId).eq("employee_id", employeeId)
      .lte("starts_on", workDate).or(`ends_on.is.null,ends_on.gte.${workDate}`).limit(2),
  ]);
  if (employee.error || assignment.error) return failure("correction_context_unavailable", "No fue posible validar la asignación y zona horaria laboral.", 503);
  if (!employee.data) return failure("employee_forbidden", "El empleado no pertenece a la sucursal autorizada o está inactivo.", 404);
  if ((assignment.data ?? []).length > 1) return failure("correction_context_ambiguous", "Hay asignaciones superpuestas para esa fecha; no se puede proponer con seguridad.", 409);
  const historical = assignment.data?.[0];
  if (historical && historical.branch_id !== branchId) return failure("correction_context_branch_mismatch", "La asignación histórica pertenece a otra sucursal.", 409);
  if (historical && !historical.timezone) return failure("correction_context_missing", "La asignación histórica no conserva zona horaria; la propuesta requiere revisión.", 409);
  const timezone = historical?.timezone ?? branch.timezone;
  try { new Intl.DateTimeFormat("es-MX", { timeZone: timezone }); }
  catch { return failure("correction_context_invalid", "La zona horaria laboral no es válida.", 503); }
  return Response.json({ workDate, timezone, timezoneSource: historical ? "historical_assignment" : "branch_timezone_at_request_unverified_historically" }, {
    headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" },
  });
}

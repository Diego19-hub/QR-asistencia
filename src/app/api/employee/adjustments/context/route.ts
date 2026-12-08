import { resolveOwnHistoryScope } from "@/lib/employee/own-history-scope";
import { isCalendarDate } from "@/lib/attendance/history-period";

function failure(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

export async function GET(request: Request) {
  const scope = await resolveOwnHistoryScope();
  if (!scope.ok) return scope.response;
  const params = new URL(request.url).searchParams;
  const workDate = params.get("workDate");
  if ([...params.keys()].some((key) => key !== "workDate") || !workDate || !isCalendarDate(workDate)) {
    return failure("invalid_correction_context", "Selecciona una fecha laboral válida.", 400);
  }

  const { data: assignments, error: assignmentError } = await scope.supabase.from("schedule_assignments")
    .select("branch_id,timezone,starts_on,ends_on")
    .eq("company_id", scope.companyId).eq("employee_id", scope.employeeId)
    .lte("starts_on", workDate).or(`ends_on.is.null,ends_on.gte.${workDate}`).limit(2);
  if (assignmentError) return failure("correction_context_unavailable", "No fue posible determinar la zona horaria de esa jornada.", 503);
  if ((assignments ?? []).length > 1) return failure("correction_context_ambiguous", "Hay asignaciones laborales superpuestas para esa fecha; solicita revisión antes de proponer movimientos.", 409);

  let branchId = assignments?.[0]?.branch_id ?? null;
  let timezone = assignments?.[0]?.timezone ?? null;
  const timezoneSource: "historical_assignment" | "current_branch_unverified" = assignments?.length ? "historical_assignment" : "current_branch_unverified";
  if (assignments?.length && !timezone) return failure("correction_context_missing", "La asignación histórica no conserva una zona horaria y no se puede preparar esta propuesta con seguridad.", 409);
  if (!branchId) {
    const { data: employee, error: employeeError } = await scope.supabase.from("employees").select("branch_id")
      .eq("company_id", scope.companyId).eq("id", scope.employeeId).maybeSingle();
    if (employeeError) return failure("correction_context_unavailable", "No fue posible determinar la sucursal laboral.", 503);
    branchId = employee?.branch_id ?? null;
  }
  if (!timezone && branchId) {
    const { data: branch, error: branchError } = await scope.supabase.from("branches").select("timezone")
      .eq("company_id", scope.companyId).eq("id", branchId).maybeSingle();
    if (branchError) return failure("correction_context_unavailable", "No fue posible determinar la zona horaria laboral.", 503);
    timezone = branch?.timezone ?? null;
  }
  if (!timezone) return failure("correction_context_missing", "No hay una zona horaria laboral disponible para esta fecha.", 409);
  try { new Intl.DateTimeFormat("es-MX", { timeZone: timezone }); }
  catch { return failure("correction_context_invalid", "La zona horaria laboral no es válida.", 503); }

  return Response.json({ workDate, timezone, timezoneSource }, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

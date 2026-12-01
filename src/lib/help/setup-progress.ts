import "server-only";

import type { HelpDiagnosticContext } from "@/lib/help/request-context";
import { availableHelpDiagnostics, runHelpDiagnostic, type HelpDiagnostic, type HelpDiagnosticId } from "@/lib/help/diagnostics";

export type SetupStepId = "company" | "branches" | "schedules" | "assignments" | "employees" | "credentials" | "terminals" | "first_attendance";
export type SetupStep = {
  id: SetupStepId;
  title: string;
  requirement: "required" | "optional" | "not_applicable";
  status: "verified" | "pending" | "unavailable" | "not_applicable";
  summary: string;
  href?: string;
  guideId?: string;
  diagnosticId?: HelpDiagnosticId;
};
export type CompanySetupProgress = {
  status: "complete" | "in_progress" | "unavailable";
  steps: SetupStep[];
  nextStepId?: SetupStepId;
};

const MAX_EMPLOYEES_TO_CHECK_QR_PER_REFRESH = 100;

function step(
  id: SetupStepId, title: string, requirement: SetupStep["requirement"], status: SetupStep["status"],
  summary: string, href?: string, guideId?: string, diagnosticId?: HelpDiagnosticId,
): SetupStep {
  return { id, title, requirement, status, summary, ...(href ? { href } : {}), ...(guideId ? { guideId } : {}), ...(diagnosticId ? { diagnosticId } : {}) };
}

function diagnosticFor(results: Map<HelpDiagnosticId, HelpDiagnostic>, id: HelpDiagnosticId) {
  return results.get(id);
}

function fromDiagnostic(
  results: Map<HelpDiagnosticId, HelpDiagnostic>, id: HelpDiagnosticId, title: string,
  requirement: SetupStep["requirement"], href: string, guideId: string,
): SetupStep {
  const item = diagnosticFor(results, id);
  if (!item || item.status === "unavailable" || item.status === "needs_input") {
    return step(id as SetupStepId, title, requirement, "unavailable", item?.summary ?? "No disponible con los permisos efectivos de esta sesión.", href, guideId, id);
  }
  const count = item.details;
  let configured = item.status === "ok";
  const summary = item.summary;
  if (id === "employees" && count) configured = count.activeEmployees > 0 && count.employeesWithoutBranch === 0;
  if (id === "branches" && count) configured = count.activeBranches > 0;
  if (id === "schedules" && count) configured = count.activeSchedules > 0;
  return step(id as SetupStepId, title, requirement, configured ? "verified" : "pending", summary, href, guideId, id);
}

async function credentialStep(context: HelpDiagnosticContext, activeEmployees: number | undefined): Promise<SetupStep> {
  if (activeEmployees === undefined) return step("credentials", "Credenciales QR", "required", "unavailable", "No se pudo comprobar cuántos empleados activos están dentro del alcance.", "/admin/empleados", "badges", "qr_credential");
  if (activeEmployees === 0) return step("credentials", "Credenciales QR", "not_applicable", "not_applicable", "Aún no hay empleados activos que requieran una credencial.", "/admin/empleados", "badges", "qr_credential");
  if (!context.supabase || !context.companyId || !context.access.allowedRoutes.includes("/admin/empleados")) {
    return step("credentials", "Credenciales QR", "required", "unavailable", "El módulo de empleados no está disponible para esta sesión.", "/admin/empleados", "badges", "qr_credential");
  }
  const permission = await context.supabase.rpc("current_user_has_company_permission", { p_company_id: context.companyId, p_permission: "employees.manage" });
  if (permission.error || permission.data !== true) return step("credentials", "Credenciales QR", "required", "unavailable", "Se requiere el permiso efectivo employees.manage para revisar estados de QR.", "/admin/empleados", "badges", "qr_credential");

  const visible = await context.supabase.from("employees").select("id", { count: "exact" })
    .eq("company_id", context.companyId).eq("active", true).limit(MAX_EMPLOYEES_TO_CHECK_QR_PER_REFRESH + 1);
  if (visible.error || visible.count === null) return step("credentials", "Credenciales QR", "required", "unavailable", "No fue posible consultar los empleados visibles para esta sesión.", "/admin/empleados", "badges", "qr_credential");
  if (visible.count > MAX_EMPLOYEES_TO_CHECK_QR_PER_REFRESH || (visible.data?.length ?? 0) !== visible.count) {
    return step("credentials", "Credenciales QR", "required", "unavailable", `La comprobación agregada se limita a ${MAX_EMPLOYEES_TO_CHECK_QR_PER_REFRESH} perfiles por actualización. Abre expedientes individuales para revisar credenciales, o reduce el alcance autorizado.`, "/admin/empleados", "badges", "qr_credential");
  }

  let activeQr = 0;
  for (let offset = 0; offset < visible.data.length; offset += 5) {
    const batch = visible.data.slice(offset, offset + 5);
    const results = await Promise.all(batch.map(({ id }) => context.supabase!.rpc("get_employee_credential_status", {
      p_company_id: context.companyId!, p_employee_id: id,
    })));
    if (results.some(({ error, data }) => error || !data || typeof data !== "object" || (data as { employeeActive?: unknown }).employeeActive !== true)) {
      return step("credentials", "Credenciales QR", "required", "unavailable", "Un perfil cambió o no pudo verificarse durante la consulta. Actualiza el progreso para volver a comprobarlo.", "/admin/empleados", "badges", "qr_credential");
    }
    activeQr += results.filter(({ data }) => (data as { qrStatus?: unknown }).qrStatus === "active").length;
  }
  return step("credentials", "Credenciales QR", "required", activeQr === visible.count ? "verified" : "pending", `${activeQr} de ${visible.count} empleados activos tienen una credencial QR activa según la RPC autorizada.`, "/admin/empleados", "badges", "qr_credential");
}

/** Recomputes setup from the current authenticated, RLS-scoped session; stores no progress. */
export async function getCompanySetupProgress(context: HelpDiagnosticContext): Promise<CompanySetupProgress> {
  if (!context.authenticated || !context.supabase || !context.companyId || !["owner", "admin"].includes(context.role ?? "")) {
    return { status: "unavailable", steps: [step("company", "Configuración de la empresa", "required", "unavailable", "Solo Owner/Admin con permisos efectivos puede consultar el progreso. No se consultó información empresarial.")] };
  }

  const allowed = new Set(availableHelpDiagnostics(context.access).map(({ id }) => id));
  const requested: HelpDiagnosticId[] = ["branches", "schedules", "employees", "terminals"];
  const results = new Map<HelpDiagnosticId, HelpDiagnostic>();
  await Promise.all(requested.map(async (id) => {
    if (!allowed.has(id)) return;
    results.set(id, await runHelpDiagnostic(context, id));
  }));

  const routes = context.access.allowedRoutes;
  let companyStep: SetupStep;
  if (!routes.includes("/admin")) {
    companyStep = step("company", "Empresa", "required", "unavailable", "No tienes permiso para comprobar la configuración de la empresa.");
  } else {
    const company = await context.supabase.from("companies").select("id").eq("id", context.companyId).maybeSingle();
    companyStep = company.error || !company.data
      ? step("company", "Empresa", "required", "unavailable", "La información de la empresa no está disponible en el alcance autorizado.", "/admin/configuracion", "branches")
      : step("company", "Empresa", "required", "verified", "La membresía activa corresponde a una empresa visible para esta sesión.", "/admin/configuracion", "branches");
  }

  const branches = fromDiagnostic(results, "branches", "Sucursales", "required", "/admin/configuracion", "branches");
  const schedules = fromDiagnostic(results, "schedules", "Horarios", "optional", "/admin/horarios", "schedules");
  const employees = fromDiagnostic(results, "employees", "Empleados", "required", "/admin/empleados", "employees");
  const scheduleResult = results.get("schedules");
  const activeSchedules = scheduleResult?.details?.activeSchedules;
  const assignmentCount = scheduleResult?.details?.scheduleAssignments;
  const assignments = activeSchedules === 0
    ? step("assignments", "Asignaciones de horario", "not_applicable", "not_applicable", "No hay plantillas activas; este paso no aplica hasta que la empresa decida usar horarios.", "/admin/horarios", "schedules")
    : assignmentCount === undefined
      ? step("assignments", "Asignaciones de horario", "optional", "unavailable", "No se pudieron comprobar las asignaciones con los permisos disponibles.", "/admin/horarios", "schedules")
      : step("assignments", "Asignaciones de horario", "optional", assignmentCount > 0 ? "verified" : "pending", `${assignmentCount} asignación(es) conservada(s).`, "/admin/horarios", "schedules");

  const activeEmployees = results.get("employees")?.details?.activeEmployees;
  const credentials = await credentialStep(context, activeEmployees);

  const terminalResult = results.get("terminals");
  const terminals = !allowed.has("terminals")
    ? step("terminals", "Terminal autónoma", "optional", "unavailable", "El módulo de dispositivos no está disponible para esta sesión.", "/admin/supervisores", "terminal", "terminals")
    : (terminalResult?.details?.activeTerminals ?? 0) > 0
      ? step("terminals", "Terminal autónoma", "optional", "verified", terminalResult?.summary ?? "Existe una terminal autorizada.", "/admin/supervisores", "terminal", "terminals")
      : step("terminals", "Terminal autónoma", "optional", terminalResult?.status === "unavailable" ? "unavailable" : "pending", terminalResult?.summary ?? "No hay terminal autónoma activa. Este componente es opcional.", "/admin/supervisores", "terminal", "terminals");

  let firstAttendance: SetupStep;
  if (!routes.includes("/admin/asistencias")) {
    firstAttendance = step("first_attendance", "Primera asistencia", "optional", "unavailable", "El permiso de consulta de asistencias no está disponible.", "/admin/asistencias", "attendance", "attendance");
  } else {
    const attendance = await context.supabase.from("attendance_sessions").select("id").eq("company_id", context.companyId).limit(1).maybeSingle();
    firstAttendance = attendance.error
      ? step("first_attendance", "Primera asistencia", "optional", "unavailable", "No se pudo comprobar si existe una jornada registrada.", "/admin/asistencias", "attendance", "attendance")
      : step("first_attendance", "Primera asistencia", "optional", attendance.data ? "verified" : "pending", attendance.data ? "El servidor encontró al menos una jornada dentro del alcance autorizado." : "Todavía no se encontró una jornada dentro del alcance autorizado.", "/admin/asistencias", "attendance", "attendance");
  }

  const steps = [companyStep, branches, schedules, assignments, employees, credentials, terminals, firstAttendance].map((item) =>
    item.href && routes.includes(item.href) ? item : { ...item, href: undefined },
  );
  const required = steps.filter((item) => item.requirement === "required");
  const unavailableRequired = required.some((item) => item.status === "unavailable");
  const pendingRequired = required.some((item) => item.status === "pending");
  const status = unavailableRequired ? "unavailable" : pendingRequired ? "in_progress" : "complete";
  const next = required.find((item) => item.status === "pending" || item.status === "unavailable")
    ?? steps.find((item) => item.requirement === "optional" && (item.status === "pending" || item.status === "unavailable"));
  return { status, steps, ...(next ? { nextStepId: next.id } : {}) };
}

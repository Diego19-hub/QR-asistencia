import "server-only";

import type { HelpAccess } from "@/lib/help/manual-assistant";
import type { HelpDiagnosticContext } from "@/lib/help/request-context";
import { MAX_DAYS, MAX_ROWS } from "@/lib/reports/data";
import { resolveOwnHistoryScope } from "@/lib/employee/own-history-scope";

export const helpDiagnosticIds = [
  "employees", "qr_credential", "schedules", "branches", "terminals", "permissions", "attendance", "reports",
] as const;
export type HelpDiagnosticId = typeof helpDiagnosticIds[number];
export type HelpDiagnostic = {
  id: HelpDiagnosticId;
  title: string;
  status: "ok" | "issue" | "unavailable" | "needs_input";
  summary: string;
  cause?: string;
  steps: string[];
  href?: string;
  clarification?: string;
  /** Conteos no sensibles para reutilizar el resultado en flujos de ayuda del servidor. */
  details?: Record<string, number>;
};

const catalog: Array<{ id: HelpDiagnosticId; title: string; href: string; roles: string[] }> = [
  { id: "employees", title: "Empleados", href: "/admin/empleados", roles: ["owner", "admin"] },
  { id: "qr_credential", title: "Credencial QR", href: "/admin/empleados", roles: ["owner", "admin", "employee"] },
  { id: "schedules", title: "Horarios", href: "/admin/horarios", roles: ["owner", "admin"] },
  { id: "branches", title: "Sucursales", href: "/admin/configuracion", roles: ["owner", "admin"] },
  { id: "terminals", title: "Terminales", href: "/admin/supervisores", roles: ["owner", "admin"] },
  { id: "permissions", title: "Permisos", href: "/admin/configuracion#avanzada", roles: ["owner", "admin", "supervisor", "employee"] },
  { id: "attendance", title: "Asistencias", href: "/admin/asistencias", roles: ["owner", "admin", "supervisor", "employee"] },
  { id: "reports", title: "Límites de reportes", href: "/admin/reportes", roles: ["owner", "admin"] },
];

export function availableHelpDiagnostics(access: HelpAccess) {
  return catalog.flatMap(({ id, title, href, roles }) => {
    const roleAllowed = roles.includes(access.role);
    const routeAllowed = id === "qr_credential" && access.role === "employee"
      ? access.allowedRoutes.includes("/mi-qr")
      : id === "attendance"
        ? access.allowedRoutes.some((route) => ["/admin/asistencias", "/scanner", "/mi-qr"].includes(route))
        : id === "permissions"
          ? access.role !== "public"
          : access.allowedRoutes.includes(href);
    if (!roleAllowed || !routeAllowed) return [];
    const authorizedHref = id === "qr_credential" && access.role === "employee"
      ? "/mi-qr"
      : id === "permissions" && !access.allowedRoutes.includes(href)
        ? authorizedHelpHref(access)
        : href;
    return [{ id, title, href: authorizedHref }];
  });
}

function result(id: HelpDiagnosticId, status: HelpDiagnostic["status"], summary: string, steps: string[], href: string, cause?: string): HelpDiagnostic {
  const title = catalog.find((item) => item.id === id)?.title ?? "Diagnóstico";
  return { id, title, status, summary, ...(cause ? { cause } : {}), steps, href };
}

function unavailable(id: HelpDiagnosticId, href: string) {
  return result(id, "unavailable", "No se pudo comprobar esta información con los permisos o datos disponibles. No se infiere que exista un problema.", ["Vuelve a intentarlo. Si continúa, solicita a una persona administradora que revise el acceso al módulo."], href);
}

function hasRoute(context: HelpDiagnosticContext, href: string) {
  return context.access.allowedRoutes.includes(href);
}

function authorizedHelpHref(access: HelpAccess) {
  const preferred = ["/admin/configuracion#avanzada", "/scanner", "/mi-qr", "/admin", "/login"];
  return preferred.find((route) => access.allowedRoutes.includes(route)) ?? "/login";
}

export async function runHelpDiagnostic(
  context: HelpDiagnosticContext,
  id: HelpDiagnosticId,
  employeeId?: string,
): Promise<HelpDiagnostic> {
  const href = catalog.find((item) => item.id === id)?.href ?? "/admin";
  if (!context.authenticated || !context.supabase || !context.userId || !context.companyId || !context.role) {
    return unavailable(id, href);
  }
  const supabase = context.supabase;
  const companyId = context.companyId;

  if (id === "permissions") {
    const routes = context.access.allowedRoutes.filter((route) => route.startsWith("/admin") || route === "/scanner" || route === "/mi-qr");
    const href = authorizedHelpHref(context.access);
    return routes.length
      ? result(id, "ok", `La sesión actual tiene acceso efectivo a ${routes.length} área(s) disponibles. La autorización se resolvió en el servidor.`, ["Abre únicamente un módulo incluido en el menú autorizado."], href)
      : result(id, "issue", "La sesión no tiene un módulo privado autorizado en el contexto actual.", ["Solicita a una persona administradora que revise el permiso necesario y, para usar el escáner, la autorización del dispositivo."], href, "El servidor no encontró rutas privadas habilitadas para la membresía activa.");
  }

  if (id === "reports") {
    if (!hasRoute(context, "/admin/reportes")) return unavailable(id, href);
    return result(id, "ok", `Los reportes limitan cada periodo a ${MAX_DAYS} días y el conjunto de jornadas a ${MAX_ROWS} filas. El servidor informa cuando se alcanza el límite; los resultados limitados se identifican y no deben interpretarse como historial completo.`, ["Acota las fechas a un periodo menor.", "Si necesitas toda la cobertura histórica, divide la consulta en periodos sin solapamiento y conserva cada archivo."], href);
  }

  if (id === "qr_credential") {
    if (context.role === "employee") {
      const own = await resolveOwnHistoryScope();
      if (!own.ok) return unavailable(id, "/mi-qr");
      const { data, error } = await own.supabase.rpc("get_own_employee_credential_status", {
        p_company_id: own.companyId, p_employee_id: own.employeeId,
      });
      if (error || !data || typeof data !== "object") return unavailable(id, "/mi-qr");
      const credentialStatus = (data as { status?: unknown }).status;
      if (credentialStatus === "active") return result(id, "ok", "La credencial QR propia aparece activa según el servidor.", ["Si el escáner no la reconoce, abre Mi QR y vuelve a mostrar la credencial vigente."], "/mi-qr");
      if (credentialStatus === "not_issued" || credentialStatus === "revoked") return result(id, "issue", credentialStatus === "revoked" ? "El servidor confirma que la credencial propia está revocada." : "El servidor confirma que todavía no se ha emitido una credencial QR propia.", ["Solicita a una persona administradora que emita o renueve tu QR.", "Después vuelve a ejecutar este diagnóstico."], "/mi-qr", "El estado devuelto por la RPC de credencial no es activo.");
      return unavailable(id, "/mi-qr");
    }
    if (!hasRoute(context, "/admin/empleados")) return unavailable(id, href);
    if (!employeeId) return { ...result(id, "needs_input", "Para comprobar una credencial concreta, selecciona primero el empleado. No se consultó ninguna credencial.", ["Abre el expediente del empleado desde Empleados.", "Vuelve al asistente y selecciona Credencial QR."], href), clarification: "¿De qué empleado quieres comprobar el QR?" };
    const permission = await supabase.rpc("current_user_has_company_permission", { p_company_id: companyId, p_permission: "employees.manage" });
    if (permission.error || permission.data !== true) return unavailable(id, href);
    const visibleEmployee = await supabase.from("employees").select("id").eq("company_id", companyId).eq("id", employeeId).maybeSingle();
    if (visibleEmployee.error) return unavailable(id, href);
    if (!visibleEmployee.data) return result(id, "unavailable", "El empleado no está disponible dentro del alcance autorizado de esta sesión.", ["Verifica que el expediente pertenezca a una sucursal autorizada y siga accesible."], href);
    const { data, error } = await supabase.rpc("get_employee_credential_status", { p_company_id: companyId, p_employee_id: employeeId });
    if (error || !data || typeof data !== "object") return unavailable(id, href);
    const status = data as { employeeActive?: unknown; qrStatus?: unknown };
    if (status.qrStatus === "active" && status.employeeActive === true) return result(id, "ok", "El servidor confirma que la credencial está activa para un empleado activo.", ["Si persiste el problema de lectura, vuelve a mostrar o imprimir el QR desde el expediente."], href);
    return result(id, "issue", status.employeeActive !== true ? "El perfil del empleado está inactivo." : status.qrStatus === "revoked" ? "La credencial QR está revocada." : "El servidor confirma que no hay una credencial QR activa.", ["Revisa el estado del empleado y emite una credencial nueva desde su expediente, si corresponde.", "Vuelve a ejecutar el diagnóstico después del cambio."], href, "La RPC administrativa confirmó un estado no activo.");
  }

  if (id === "attendance") {
    if (context.role === "employee") {
      const own = await resolveOwnHistoryScope();
      if (!own.ok) return unavailable(id, "/mi-qr");
      const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const query = await own.supabase.from("attendance_sessions").select("id", { count: "exact", head: true })
        .eq("company_id", own.companyId).eq("employee_id", own.employeeId).gte("started_at", since);
      if (query.error || query.count === null) return unavailable(id, "/mi-qr");
      return result(id, "ok", `El servidor permite consultar tu historial y muestra ${query.count} jornada(s) iniciada(s) en los últimos siete días.`, ["Consulta el detalle en Mi QR. Cero jornadas no demuestra por sí solo una falla: puede que no haya registros en el periodo."], "/mi-qr");
    }
    if (context.role === "supervisor") {
      if (!hasRoute(context, "/scanner")) return unavailable(id, "/scanner");
      const count = context.supervisorBranchIds?.length ?? 0;
      return result(id, "ok", `El contexto autorizado del escáner cubre ${count} sucursal(es). No se consultaron jornadas ni datos de empleados.`, ["Selecciona una sucursal disponible en el escáner.", "Para revisar historial, solicita el permiso de consulta de asistencias si corresponde."], "/scanner");
    }
    if (!hasRoute(context, "/admin/asistencias")) return unavailable(id, "/admin/asistencias");
    const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
    const query = await supabase.from("attendance_sessions").select("id", { count: "exact", head: true })
      .eq("company_id", companyId).gte("started_at", since);
    if (query.error || query.count === null) return unavailable(id, href);
    return result(id, "ok", `El servidor muestra ${query.count} jornada(s) iniciada(s) en los últimos siete días dentro del alcance autorizado.`, ["Abre Asistencias para consultar registros y filtros.", "Cero jornadas no demuestra por sí solo una falla: puede que no haya registros en el periodo."], href);
  }

  if (id === "employees") {
    if (!hasRoute(context, "/admin/empleados")) return unavailable(id, href);
    const [active, inactive, withoutBranch] = await Promise.all([
      supabase.from("employees").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("active", true),
      supabase.from("employees").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("active", false),
      supabase.from("employees").select("id", { count: "exact", head: true }).eq("company_id", companyId).is("branch_id", null),
    ]);
    if ([active, inactive, withoutBranch].some((item) => item.error || item.count === null)) return unavailable(id, href);
    const count = active.count! + inactive.count!;
    const issue = count === 0 || (active.count! > 0 && withoutBranch.count! > 0);
    return { ...result(id, issue ? "issue" : "ok", `${active.count} activo(s), ${inactive.count} inactivo(s) y ${withoutBranch.count} empleado(s) activo(s) sin sucursal visible.`, issue ? ["Revisa la ficha del empleado y la sucursal asignada.", "Corrige la configuración desde Empleados y vuelve a ejecutar el diagnóstico."] : ["Los conteos corresponden únicamente a perfiles visibles para tu sesión.", "Abre Empleados para revisar un expediente específico."], href, issue ? "El conteo no encontró empleados activos o detectó perfiles activos sin sucursal." : undefined), details: { activeEmployees: active.count!, inactiveEmployees: inactive.count!, employeesWithoutBranch: withoutBranch.count! } };
  }

  if (id === "branches") {
    if (!hasRoute(context, "/admin/configuracion")) return unavailable(id, href);
    const [active, inactive] = await Promise.all([
      supabase.from("branches").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("active", true),
      supabase.from("branches").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("active", false),
    ]);
    if (active.error || inactive.error || active.count === null || inactive.count === null) return unavailable(id, href);
    return { ...result(id, active.count === 0 ? "issue" : "ok", `${active.count} sucursal(es) activa(s) y ${inactive.count} inactiva(s).`, active.count === 0 ? ["Activa una sucursal desde Configuración si la empresa debe registrar asistencias.", "Vuelve a ejecutar el diagnóstico después de guardar."] : ["La configuración incluye sucursales activas.", "Abre Configuración para revisar su estado."], href, active.count === 0 ? "No se encontraron sucursales activas visibles para esta empresa." : undefined), details: { activeBranches: active.count!, inactiveBranches: inactive.count! } };
  }

  if (id === "schedules") {
    if (!hasRoute(context, "/admin/horarios")) return unavailable(id, href);
    const [templates, assignments] = await Promise.all([
      supabase.from("schedule_templates").select("id", { count: "exact", head: true }).eq("company_id", companyId).eq("active", true),
      supabase.from("schedule_assignments").select("id", { count: "exact", head: true }).eq("company_id", companyId),
    ]);
    if (templates.error || assignments.error || templates.count === null || assignments.count === null) return unavailable(id, href);
    const issue = templates.count === 0 || assignments.count === 0;
    return { ...result(id, issue ? "issue" : "ok", `Se encontraron ${templates.count} plantilla(s) activa(s) y ${assignments.count} asignación(es) de horario conservada(s).`, issue ? ["Revisa que exista una plantilla activa y una asignación para las jornadas esperadas.", "Los registros históricos no se reconstruyen con el horario actual.", "Vuelve a ejecutar el diagnóstico después de guardar."] : ["Hay plantillas y asignaciones visibles; este conteo no valida el horario de una fecha o empleado concreto.", "Abre Horarios para revisar vigencias y asignaciones."], href, issue ? "La consulta no encontró plantillas activas o asignaciones conservadas." : undefined), details: { activeSchedules: templates.count!, scheduleAssignments: assignments.count! } };
  }

  if (id === "terminals") {
    if (!hasRoute(context, "/admin/supervisores")) return unavailable(id, href);
    const { data, error } = await supabase.rpc("list_autonomous_attendance_terminals", { p_company_id: companyId });
    if (error || !Array.isArray(data)) return unavailable(id, href);
    const active = data.filter((terminal) => terminal && typeof terminal === "object" && (terminal as { active?: unknown }).active === true).length;
    const revoked = data.length - active;
    return { ...result(id, "ok", `${active} terminal(es) autorizada(s) y ${revoked} revocada(s) dentro del alcance de administración.`, ["La terminal autónoma es opcional; cero terminales no indica una falla si no se usa autoservicio.", "Abre Dispositivos para consultar metadatos o revocar una terminal."], href), details: { activeTerminals: active, revokedTerminals: revoked } };
  }

  return unavailable(id, href);
}

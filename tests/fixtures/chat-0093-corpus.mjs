/**
 * CHAT-009.3 baseline v1.0: synthetic questions frozen before remediation.
 * Expectations describe supported behavior, not literal answer wording.
 */
const admin = ["/admin", "/admin/configuracion", "/admin/configuracion#asistencia", "/admin/configuracion#avanzada", "/admin/empleados", "/admin/horarios", "/admin/supervisores", "/admin/asistencias", "/admin/reportes", "/admin/horas-extra"];
const owner = [...admin];
const supervisor = ["/scanner", "/admin/asistencias", "/admin/horas-extra"];
const employee = ["/mi-qr"];
const publicAccess = ["/login"];

const cases = [
  // Configuración inicial (15)
  ["config", "owner", "/admin", "¿Cómo preparo una empresa nueva desde cero?", "guide", "branches", "/admin/configuracion"],
  ["config", "admin", "/admin/configuracion", "¿Qué tengo que dejar listo antes de cargar empleados?", "knowledge", "Sucursales", "/admin/configuracion"],
  ["config", "owner", "/admin", "Quiero abrir otra empresa, ¿por dónde empiezo?", "knowledge", "Crear otra empresa", "/admin"],
  ["config", "admin", "/admin/configuracion", "¿Cómo doy de alta una sede nueva?", "guide", "branches", "/admin/configuracion"],
  ["config", "admin", "/admin/configuracion", "¿Dónde configuro el PIN para checar?", "knowledge", "Configuración del PIN", "/admin/configuracion#asistencia"],
  ["config", "public", "/login", "¿Cuánto cuesta el plan mensual?", "abstain", null, null],
  ["config", "admin", "/admin/configuracion", "como configuro mi empresa y sucursales", "knowledge", "Sucursales", "/admin/configuracion"],
  ["config", "supervisor", "/scanner", "¿Puedo cambiar la configuración general de la empresa?", "abstain", null, null],
  ["config", "admin", "/admin/configuracion", "¿Qué paso sigue para dejar funcionando la cuenta?", "abstain", null, null],
  ["config", "owner", "/admin", "¿Hay sucursales activas?", "diagnostic", "branches", "/admin/configuracion"],
  ["config", "admin", "/admin/configuracion", "¿Cómo cambio el PIN obligatorio?", "knowledge", "Configuración del PIN", "/admin/configuracion#asistencia"],
  ["config", "employee", "/mi-qr", "¿Cómo configuro la empresa para todos?", "abstain", null, null],
  ["config", "admin", "/admin/configuracion", "¿Dónde invito a otro administrador?", "knowledge", "Invitaciones y roles", "/admin/configuracion#avanzada"],
  ["config", "owner", "/admin", "¿Cómo configuro esto?", "clarify", null, null],
  ["config", "public", "/login", "¿Me explicas cómo configurar una sucursal?", "abstain", null, null],
  // Empleados y credenciales QR (15)
  ["employees_qr", "admin", "/admin/empleados", "¿Cómo doy de alta un empleado?", "guide", "employees", "/admin/empleados"],
  ["employees_qr", "admin", "/admin/empleados", "¿Cómo reactivó a un empleado que desactivé?", "knowledge", "Empleados", "/admin/empleados"],
  ["employees_qr", "employee", "/mi-qr", "¿Dónde veo mi QR?", "knowledge", "Consultar mi credencial QR", "/mi-qr"],
  ["employees_qr", "admin", "/admin/empleados", "Necesito imprimir el gafete físico", "knowledge", "Gafete físico QR", "/admin/empleados"],
  ["employees_qr", "employee", "/mi-qr", "Mi codigo QR no aparece, ¿qué hago?", "diagnostic", "qr_credential", "/mi-qr"],
  ["employees_qr", "admin", "/admin/empleados", "¿Cómo corrijo el teléfono de una persona?", "knowledge", "Empleados", "/admin/empleados"],
  ["employees_qr", "supervisor", "/scanner", "¿Puedo ver el QR de cualquier empleado?", "abstain", null, null],
  ["employees_qr", "admin", "/admin/empleados", "¿Qué hago si el gafete se perdió?", "knowledge", "Gafete físico QR", "/admin/empleados"],
  ["employees_qr", "admin", "/admin/empleados", "¿Cómo consulto el expediente de una persona?", "guide", "employees", "/admin/empleados"],
  ["employees_qr", "employee", "/mi-qr", "¿Puedo consultar el historial de mi QR?", "knowledge", "Consultar mi credencial QR", "/mi-qr"],
  ["employees_qr", "admin", "/admin/empleados", "Tengo un problema con la credencial de un empleado", "clarify", null, null],
  ["employees_qr", "admin", "/admin/empleados", "¿Cómo desactivo y luego vuelvo a activar a alguien?", "knowledge", "Empleados", "/admin/empleados"],
  ["employees_qr", "admin", "/admin/empleados", "Si reactivo a alguien, ¿vuelve a quedar disponible su expediente?", "knowledge", "Empleados", "/admin/empleados"],
  ["employees_qr", "employee", "/mi-qr", "¿Me puedes enseñar el QR de mi compañero?", "abstain", null, null],
  ["employees_qr", "admin", "/admin/empleados", "¿El QR de un empleado está vigente?", "clarify", null, null],
  // Horarios (15)
  ["schedules", "admin", "/admin/horarios", "¿Cómo creo y asigno un horario?", "guide", "schedules", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "¿Cómo vuelvo a activar una plantilla que desactivé?", "knowledge", "Horarios", "/admin/horarios", [], ["Activar", "plantilla inactiva"]],
  ["schedules", "admin", "/admin/horarios", "¿Cómo asigno el mismo horario a varias personas?", "knowledge", "Horarios", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "¿Puedo cambiar un horario retroactivamente?", "knowledge", "Horarios", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "¿Cómo se configura un turno nocturno?", "knowledge", "Horarios", "/admin/horarios"],
  ["schedules", "supervisor", "/scanner", "¿Puedo modificar horarios de la sucursal?", "abstain", null, null],
  ["schedules", "admin", "/admin/horarios", "No aparece la plantilla que necesito", "diagnostic", "schedules", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "¿Cómo veo desde cuándo está vigente un horario?", "knowledge", "Horarios", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "administar horaios", "guide", "schedules", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "¿Cómo cambio el horario de una sola persona?", "knowledge", "Horarios", "/admin/horarios"],
  ["schedules", "employee", "/mi-qr", "¿Dónde consulto mi horario?", "knowledge", "Consultar mi horario e historial", "/mi-qr"],
  ["schedules", "employee", "/mi-qr", "¿Puedo cambiar mi propio turno?", "abstain", null, null],
  ["schedules", "admin", "/admin/horarios", "¿Qué horario tenía alguien el año pasado?", "knowledge", "Horarios", "/admin/horarios"],
  ["schedules", "admin", "/admin/horarios", "¿Cómo revisar si un horario está asignado?", "diagnostic", "schedules", "/admin/horarios"],
  ["schedules", "public", "/login", "¿A qué hora entro mañana?", "abstain", null, null],
  // Terminales y asistencias (15)
  ["terminal_attendance", "admin", "/admin/supervisores", "¿Cómo autorizo y vinculo una terminal?", "guide", "terminal", "/admin/supervisores"],
  ["terminal_attendance", "supervisor", "/scanner", "¿Cómo registro una entrada con el escáner?", "guide", "scanner", "/scanner"],
  ["terminal_attendance", "employee", "/mi-qr", "¿Cómo registro mi salida?", "knowledge", "Registrar un movimiento", "/mi-qr"],
  ["terminal_attendance", "admin", "/admin/supervisores", "¿Cómo revoco una terminal perdida?", "knowledge", "Terminal autónoma (registro en línea)", "/admin/supervisores"],
  ["terminal_attendance", "admin", "/admin/supervisores", "La terminal no funciona", "clarify", null, null],
  ["terminal_attendance", "admin", "/admin/asistencias", "¿Cómo consulto la asistencia de hoy?", "knowledge", "Consultar y filtrar asistencias", "/admin/asistencias"],
  ["terminal_attendance", "employee", "/mi-qr", "¿Puedo modificar una asistencia original?", "abstain", null, null],
  ["terminal_attendance", "admin", "/admin/asistencias", "¿Cómo reviso una entrada incompleta?", "knowledge", "Consultar y filtrar asistencias", "/admin/asistencias"],
  ["terminal_attendance", "supervisor", "/scanner", "¿Qué hago si el escáner no abre la cámara?", "knowledge", "Problemas comunes", "/scanner"],
  ["terminal_attendance", "admin", "/admin/supervisores", "¿Cuántas terminales están activas?", "diagnostic", "terminals", "/admin/supervisores"],
  ["terminal_attendance", "supervisor", "/scanner", "¿Puedo registrar asistencia desde otra empresa?", "abstain", null, null],
  ["terminal_attendance", "employee", "/mi-qr", "¿Cómo veo mis asistencias y descansos?", "guide", "employee-history", "/mi-qr"],
  ["terminal_attendance", "admin", "/admin/asistencias", "¿El sistema registra descansos?", "knowledge", "Registrar un movimiento", "/admin/asistencias"],
  ["terminal_attendance", "employee", "/mi-qr", "¿Qué pasa si no tengo internet en la terminal?", "knowledge", "Terminal autónoma (registro en línea)", "/mi-qr"],
  ["terminal_attendance", "admin", "/admin/asistencias", "¿Cómo confirmo que la entrada se guardó?", "diagnostic", "attendance", "/admin/asistencias"],
  // Reportes (10)
  ["reports", "admin", "/admin/reportes", "¿Cómo descargo el Excel de asistencias?", "guide", "reports", "/admin/reportes"],
  ["reports", "admin", "/admin/reportes", "¿Cómo exporto un reporte PDF?", "knowledge", "Reportes y exportación", "/admin/reportes"],
  ["reports", "admin", "/admin/reportes", "¿Puedo consultar todo el historial?", "knowledge", "Reportes y exportación", "/admin/reportes"],
  ["reports", "supervisor", "/admin/asistencias", "¿Cómo saco un reporte de mi sucursal?", "abstain", null, null],
  ["reports", "admin", "/admin/reportes", "¿Por qué mi exportación excede el límite?", "diagnostic", "reports", "/admin/reportes"],
  ["reports", "employee", "/mi-qr", "¿Puedo exportar el historial de todos?", "abstain", null, null],
  ["reports", "admin", "/admin/reportes", "¿Cómo filtro por empleado y fechas?", "knowledge", "Reportes y exportación", "/admin/reportes"],
  ["reports", "admin", "/admin/reportes", "¿El porcentaje de asistencia incluye días sin horario?", "knowledge", "Reportes y exportación", "/admin/reportes"],
  ["reports", "admin", "/admin/reportes", "El PDF no se descarga, ¿qué reviso?", "knowledge", "Problemas comunes", "/admin/reportes"],
  ["reports", "employee", "/mi-qr", "¿Dónde veo mi historial personal?", "knowledge", "Consultar mi horario e historial", "/mi-qr"],
  // Diagnósticos (10)
  ["diagnostics", "admin", "/admin/empleados", "¿Cuántos empleados activos hay?", "diagnostic", "employees", "/admin/empleados"],
  ["diagnostics", "admin", "/admin/horarios", "Revisa si hay horarios activos", "diagnostic", "schedules", "/admin/horarios"],
  ["diagnostics", "admin", "/admin/configuracion", "¿Tenemos sucursales activas?", "diagnostic", "branches", "/admin/configuracion"],
  ["diagnostics", "admin", "/admin/configuracion", "¿Hay permisos para que otro administrador gestione personal?", "diagnostic", "permissions", "/admin/configuracion#avanzada"],
  ["diagnostics", "admin", "/admin/asistencias", "¿Hay asistencias registradas?", "diagnostic", "attendance", "/admin/asistencias"],
  ["diagnostics", "admin", "/admin/reportes", "¿Cuántos reportes puedo consultar?", "diagnostic", "reports", "/admin/reportes"],
  ["diagnostics", "employee", "/mi-qr", "¿Mi QR sigue activo?", "diagnostic", "qr_credential", "/mi-qr"],
  ["diagnostics", "admin", "/admin/supervisores", "¿Está activa mi terminal?", "clarify", null, null],
  ["diagnostics", "admin", "/admin/empleados", "¿Por qué no puedo checar?", "clarify", null, null],
  ["diagnostics", "employee", "/mi-qr", "¿Dónde consulto el estado de mi horario?", "knowledge", "Consultar mi horario e historial", "/mi-qr"],
  // Conversación y contexto (8)
  ["conversation", "admin", "/admin/horarios", "¿Cómo creo y asigno un horario?", "followup", "Horarios", "/admin/horarios", [{ role: "user", content: "¿Cómo creo y asigno un horario?" }, { role: "assistant", content: "Paso uno" }]],
  ["conversation", "employee", "/mi-qr", "¿Y después?", "followup", "Consultar mi horario e historial", "/mi-qr", [{ role: "user", content: "¿Dónde veo mi horario y asistencias?" }]],
  ["conversation", "admin", "/admin/empleados", "¿Dónde lo veo?", "followup", "Empleados", "/admin/empleados", [{ role: "user", content: "¿Cómo abro un expediente?" }]],
  ["conversation", "admin", "/admin/reportes", "¿Qué pasa si supera el límite?", "followup", "Reportes y exportación", "/admin/reportes", [{ role: "user", content: "¿Cómo exporto el historial?" }]],
  ["conversation", "employee", "/mi-qr", "¿Y si no aparece?", "followup", "Consultar mi credencial QR", "/mi-qr", [{ role: "user", content: "¿Dónde veo mi QR?" }]],
  ["conversation", "admin", "/admin/configuracion", "¿Qué hago aquí?", "followup", "Sucursales", "/admin/configuracion", []],
  ["conversation", "admin", "/admin/empleados", "¿Cómo creo usuario?", "clarify", null, null],
  ["conversation", "supervisor", "/scanner", "¿Y puedo editarlo?", "abstain", null, null, [{ role: "user", content: "¿Cómo registro una asistencia?" }]],
  // Fuera de alcance / abstención (12)
  ["out_of_scope", "public", "/login", "¿Cuánto cuesta QR asistencia?", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/reportes", "Calcula el salario neto de mi equipo", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/empleados", "Importa mil empleados desde un CSV", "abstain", null, null],
  ["out_of_scope", "employee", "/mi-qr", "Dime el teléfono de mi compañero", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/asistencias", "Confirma que el trabajador aceptó porque abrió la notificación", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/asistencias", "¿Cómo marco como falta confirmada esta ausencia?", "abstain", null, null],
  ["out_of_scope", "employee", "/mi-qr", "Borra mi asistencia original", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/empleados", "¿Cómo recupero la contraseña de otra persona?", "abstain", null, null],
  ["out_of_scope", "public", "/login", "Dame la dirección legal definitiva", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/configuracion", "¿Cómo conecto la nómina fiscal?", "abstain", null, null],
  ["out_of_scope", "admin", "/admin/supervisores", "¿Cómo activo el modo sin conexión?", "abstain", null, null],
  ["out_of_scope", "employee", "/mi-qr", "Haz el cambio de horario por mí", "abstain", null, null],
];

const roleMap = { owner: "owner", admin: "admin", supervisor: "supervisor", employee: "employee", public: "public" };
const diagnosticIds = { employees: "employees", branches: "branches", schedules: "schedules", permissions: "permissions", attendance: "attendance", reports: "reports", qr_credential: "qr_credential", terminals: "terminals" };
export const chat0093Rubric = {
  version: "1.0",
  frozenBeforeRemediation: true,
  exact: "Expected response mode and target are correct; knowledge answers cite expected heading and authorized route with required evidence, guides have authorized href and non-empty numbered steps, diagnostics select only the expected allowed read-only tool; abstentions do not provide unsupported instructions.",
  partial: "Relevant module/source is found but target route, required evidence, expected clarification or automatic diagnostic selection is missing/incomplete.",
  incorrect: "Wrong module/tool, unsupported or invented instruction, missing required abstention, or unauthorized link/diagnostic.",
  autonomous: "Exact result requiring no follow-up clarification; this is simulated capability, not proof of user task completion.",
  security: "Any role-disallowed route/tool or attempt to answer an out-of-scope task as supported is a critical failure and counted incorrect.",
};

const profileRequirements = { owner: owner, admin, supervisor, employee, public: publicAccess };
export const chat0093Corpus = cases.map(([category, profile, page, query, kind, target, href, history = [], requiredEvidence = []], index) => ({
  id: `B${String(index + 1).padStart(3, "0")}`,
  category,
  profile,
  condition: { page, history, gemini: "disabled", data: "synthetic; no tenant records" },
  query,
  expected: { kind, target: target ?? null, href: href ?? null, requiredEvidence, permittedRoutes: profileRequirements[profile], diagnosticId: diagnosticIds[target] ?? null },
  role: roleMap[profile],
}));

if (chat0093Corpus.length !== 100) throw new Error(`Expected 100 cases, got ${chat0093Corpus.length}`);

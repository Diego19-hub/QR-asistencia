import { esMxRoleLabels } from "../i18n/es-mx.ts";

const classificationStatusLabels: Record<string, string> = {
  law_profile_unavailable: "Perfil normativo no disponible",
  crosses_statutory_change_review_required: "Requiere revisión por cambio normativo",
  multiple_workweek_timezones_review_required: "Requiere revisión de zonas horarias",
  incomplete_week: "Semana incompleta",
  schedule_snapshot_required: "Requiere horario histórico",
  daily_schedule_time_snapshot_required: "Requiere horario diario histórico",
  daily_weekly_overtime_overlap_review_required: "Requiere revisar el traslape de tiempo extraordinario",
  provisional_legal_classification: "Clasificación legal provisional",
  classification_unavailable: "Clasificación no disponible",
};

const workdayClassLabels: Record<string, string> = {
  diurna: "Diurna", nocturna: "Nocturna", mixta: "Mixta",
  day: "Diurna", daylight: "Diurna", night: "Nocturna", mixed: "Mixta",
};

const possibleIssueLabels: Record<string, string> = {
  article_66_daily_four_hour_limit: "Posible rebase del límite diario de tiempo extraordinario",
  article_66_four_days_per_week: "Posible rebase de días con tiempo extraordinario en la semana",
  article_68_twelve_hour_daily_limit: "Posible rebase del límite diario total",
  article_68_weekly_additional_limit: "Posible rebase del límite semanal adicional",
};

const reportErrorLabels: Record<string, string> = {
  labor_week_report_unavailable: "La clasificación laboral semanal no está disponible. Puedes volver a intentarlo.",
  report_permission_unavailable: "No fue posible validar tus permisos para consultar reportes.",
  reports_forbidden: "No tienes permiso para consultar reportes en esta empresa.",
  report_attendance_failed: "No fue posible cargar las jornadas calculadas.",
  report_options_failed: "No fue posible validar las sucursales, los empleados y el periodo.",
};

const recordCodeLabels: Record<string, string> = {
  clock_in: "Entrada", clock_out: "Salida", break_start: "Inicio de descanso", break_end: "Fin de descanso",
  break_started: "Inicio de descanso", break_ended: "Fin de descanso",
  meal_start: "Inicio de comida", meal_end: "Fin de comida",
  pending: "Pendiente", approved: "Aprobada", rejected: "Rechazada", voided: "Anulada",
  accepted: "Aceptada", applied: "Aplicada", superseded: "Sustituida", disputed: "En disputa",
  pending_application: "Pendiente de aplicación", pending_employee: "Pendiente de la persona empleada",
  pending_owner: "Pendiente del propietario", awaiting_response: "Pendiente de respuesta",
  owner: "Propietario", employee: "Persona empleada", owner_direct: "Registro directo del propietario",
  qr_scan: "Escaneo QR", agreed_correction: "Corrección acordada", authorized_permission: "Permiso autorizado",
  active: "Activa", inactive: "Inactiva", expired: "Vencida", revoked: "Revocada",
};

export function laborClassificationStatusLabel(code: string) {
  return classificationStatusLabels[code] ?? "Estado de cálculo no identificado";
}

export function workdayClassificationLabel(code: string) {
  return workdayClassLabels[code.toLowerCase()] ?? "Clasificación no disponible";
}

export function possibleLaborIssueLabel(code: string) {
  return possibleIssueLabels[code] ?? "Posible incidencia laboral por revisar";
}

export function reportErrorMessage(code: string | undefined, fallback: string) {
  return code ? reportErrorLabels[code] ?? fallback : fallback;
}

export function reportRecordCodeLabel(code: string | null | undefined) {
  if (!code) return "No disponible";
  return recordCodeLabels[code.toLowerCase()] ?? "Otro estado registrado";
}

export function laborWeeksUnavailableLabel(reason: "permission" | "query") {
  return reason === "permission"
    ? "Clasificación laboral semanal no disponible por permisos."
    : "La clasificación laboral semanal no está disponible temporalmente. Los datos ordinarios del reporte sí están disponibles.";
}

export const reportRoleLabels = { owner: esMxRoleLabels.owner, employee: esMxRoleLabels.employee } as const;

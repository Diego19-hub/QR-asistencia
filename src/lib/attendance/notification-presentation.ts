export type AttendanceNotificationEvent =
  | "request_created" | "request_reviewed" | "dispute_opened" | "dispute_statement_added"
  | "agreement_accepted" | "agreement_rejected" | "correction_applied" | "proposal_superseded"
  | "owner_direct_recorded" | "owner_direct_acknowledged" | "overtime_authorized" | "overtime_reviewed";
export type NotificationViewerRole = "owner" | "admin" | "supervisor" | "employee" | "unknown";
export type NotificationResponse = { party: "owner" | "employee"; decision: "accepted" | "rejected" };

export function presentAttendanceNotification(input: {
  event: AttendanceNotificationEvent;
  role: NotificationViewerRole;
  responses: NotificationResponse[];
  applied: boolean;
  superseded: boolean;
}) {
  const viewerParty = input.role === "owner" || input.role === "employee" ? input.role : null;
  const isParty = viewerParty !== null;
  const viewerResponded = viewerParty !== null && input.responses.some((response) => response.party === viewerParty);
  const hasRejection = input.responses.some((response) => response.decision === "rejected");
  let status: string;
  if (input.event === "owner_direct_recorded") status = input.role === "employee" ? "Pendiente de tu conformidad" : "Registro directo informado";
  else if (input.event === "owner_direct_acknowledged") status = "La persona empleada confirmó la asistencia";
  else if (input.event === "overtime_authorized") status = "Horas extra autorizadas por anticipado";
  else if (input.event === "overtime_reviewed") status = "Tiempo trabajado revisado";
  else if (input.event === "proposal_superseded" || input.superseded) status = "Versión sustituida";
  else if (input.applied || input.event === "correction_applied") status = "Corrección aplicada";
  else if (hasRejection || input.event === "agreement_rejected") status = "Propuesta rechazada";
  else if (input.event === "request_reviewed") status = "Revisión administrativa · sin aplicación";
  else if (input.event === "dispute_opened" || input.event === "dispute_statement_added") status = "Disputa · historial actualizado";
  else if (input.event === "request_created" && input.responses.length === 0) status = "Propuesta informativa · sin respuesta bilateral";
  else if (input.responses.some((response) => response.party === "owner" && response.decision === "accepted")
    && input.responses.some((response) => response.party === "employee" && response.decision === "accepted")) status = "Acuerdo pendiente de aplicación";
  else if (input.event === "agreement_accepted") status = viewerResponded ? "Tu respuesta está registrada" : isParty ? "Requiere tu respuesta" : "Acuerdo en seguimiento";
  else status = "Pendiente de respuesta";

  const actionRequired = (input.event === "owner_direct_recorded" && input.role === "employee")
    || (isParty && !viewerResponded && !hasRejection && !input.applied && !input.superseded
      && (input.event === "agreement_accepted" || (input.event === "request_created" && input.responses.length > 0)));
  const title: Record<AttendanceNotificationEvent, string> = {
    request_created: "Nueva propuesta de corrección",
    request_reviewed: "Revisión administrativa registrada",
    dispute_opened: "Se abrió una disputa laboral",
    dispute_statement_added: "Se actualizó el historial de disputa",
    agreement_accepted: "Se registró una aceptación expresa",
    agreement_rejected: "Se registró un rechazo motivado",
    correction_applied: "La corrección fue aplicada",
    proposal_superseded: "Una propuesta posterior sustituyó esta versión",
    owner_direct_recorded: "Nueva asistencia registrada por el propietario",
    owner_direct_acknowledged: "La persona empleada confirmó la asistencia",
    overtime_authorized: "Horas extra autorizadas",
    overtime_reviewed: "Revisión de horas extra completada",
  };
  return {
    title: title[input.event], status, actionRequired,
    responder: actionRequired ? "Te corresponde responder" : "Solo informativa",
    linkLabel: actionRequired ? "Revisar y responder" : "Abrir jornada",
  };
}

export function dedupeAttendanceNotifications<T extends { id: string }>(items: T[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    if (seen.has(item.id)) return false;
    seen.add(item.id);
    return true;
  });
}

export function markAttendanceNotificationRead<T extends { id: string; read_at: string | null }, P extends { items: T[]; unreadCount: number }>(
  payload: P,
  id: string,
  readAt: string,
): P {
  const wasUnread = payload.items.some((item) => item.id === id && item.read_at === null);
  if (!wasUnread) return payload;
  return {
    ...payload,
    items: payload.items.map((item) => item.id === id ? { ...item, read_at: readAt } : item),
    unreadCount: Math.max(0, payload.unreadCount - 1),
  };
}

export function getAttendanceNotificationHref(input: {
  employee: boolean; companyId: string; adjustmentId?: string | null;
  sessionId?: string | null; employeeId?: string; branchId?: string; localWorkDate?: string; overtime?: boolean;
}) {
  if (input.overtime) return input.employee ? "/mi-qr?tab=horas-extra" : "/admin/horas-extra";
  if (input.sessionId && input.employee) {
    const query = new URLSearchParams({ tab: "historial" });
    if (input.employeeId) query.set("employeeId", input.employeeId);
    return `/mi-qr?${query.toString()}#attendance-session-${encodeURIComponent(input.sessionId)}`;
  }
  if (input.sessionId && !input.employee && input.localWorkDate && input.branchId && input.employeeId) {
    const query = new URLSearchParams({ companyId: input.companyId, from: input.localWorkDate, to: input.localWorkDate, branchId: input.branchId, employeeId: input.employeeId });
    return `/admin/asistencias?${query.toString()}`;
  }
  if (!input.adjustmentId) return input.employee ? "/mi-qr?tab=historial" : `/admin/asistencias?companyId=${encodeURIComponent(input.companyId)}`;
  return input.employee
    ? `/mi-qr?tab=correcciones&adjustmentId=${encodeURIComponent(input.adjustmentId)}#employee-adjustments-title`
    : `/admin/asistencias?companyId=${encodeURIComponent(input.companyId)}&notificationAdjustment=${encodeURIComponent(input.adjustmentId)}#attendance-corrections-title`;
}

export function isCurrentAgreementSnapshot(input: {
  actualVersion: number;
  actualHash: string;
  expectedVersion: number;
  expectedHash: string;
  superseded: boolean;
  applied: boolean;
  disputed: boolean;
  responses: NotificationResponse[];
  viewer: "owner" | "employee";
}) {
  return input.actualVersion === input.expectedVersion && input.actualHash === input.expectedHash
    && !input.superseded && !input.applied && !input.disputed
    && !input.responses.some((response) => response.party === input.viewer);
}

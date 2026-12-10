export type AttendanceNotificationEvent =
  | "request_created" | "request_reviewed" | "dispute_opened" | "dispute_statement_added"
  | "agreement_accepted" | "agreement_rejected" | "correction_applied" | "proposal_superseded";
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
  if (input.event === "proposal_superseded" || input.superseded) status = "Versión sustituida";
  else if (input.applied || input.event === "correction_applied") status = "Corrección aplicada";
  else if (hasRejection || input.event === "agreement_rejected") status = "Propuesta rechazada";
  else if (input.event === "request_reviewed") status = "Revisión administrativa · sin aplicación";
  else if (input.event === "dispute_opened" || input.event === "dispute_statement_added") status = "Disputa · historial actualizado";
  else if (input.event === "request_created" && input.responses.length === 0) status = "Propuesta informativa · sin respuesta bilateral";
  else if (input.responses.some((response) => response.party === "owner" && response.decision === "accepted")
    && input.responses.some((response) => response.party === "employee" && response.decision === "accepted")) status = "Acuerdo pendiente de aplicación";
  else if (input.event === "agreement_accepted") status = viewerResponded ? "Tu respuesta está registrada" : isParty ? "Requiere tu respuesta" : "Acuerdo en seguimiento";
  else status = "Pendiente de respuesta";

  const actionRequired = isParty && !viewerResponded && !hasRejection && !input.applied && !input.superseded
    && (input.event === "agreement_accepted" || (input.event === "request_created" && input.responses.length > 0));
  const title: Record<AttendanceNotificationEvent, string> = {
    request_created: "Nueva propuesta de corrección",
    request_reviewed: "Revisión administrativa registrada",
    dispute_opened: "Se abrió una disputa laboral",
    dispute_statement_added: "Se actualizó el historial de disputa",
    agreement_accepted: "Se registró una aceptación expresa",
    agreement_rejected: "Se registró un rechazo motivado",
    correction_applied: "La corrección fue aplicada",
    proposal_superseded: "Una propuesta posterior sustituyó esta versión",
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

export function getAttendanceNotificationHref(input: { employee: boolean; companyId: string; adjustmentId: string }) {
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

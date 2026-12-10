export type AgreementParty = "employee" | "owner" | "supervisor" | "unsupported";
export type AgreementDecision = "accepted" | "rejected";
export type AgreementResponse = { party: "employee" | "owner"; decision: AgreementDecision; reason?: string | null };

export type AgreementPresentationInput = {
  viewer: AgreementParty;
  proposer: AgreementParty;
  responses: AgreementResponse[];
  disputed: boolean;
  applied: boolean;
  superseded: boolean;
};

export type AgreementState = "superseded" | "applied_superseded" | "disputed" | "applied" | "rejected" | "pending_employee" | "pending_owner" | "pending_application" | "awaiting_response" | "ineligible";

export function agreementOutcomeMessage(decision: AgreementDecision, result: { applied?: boolean; resolutionId?: string | null; pendingReason?: string | null }) {
  if (result.applied) return `Acuerdo bilateral aplicado como resolución laboral versionada ${result.resolutionId ?? ""}. Los movimientos originales permanecen intactos.`;
  if (decision === "rejected") return "Rechazo motivado registrado. La propuesta no se aplicó; cualquier cambio requiere una nueva versión y aceptación de ambas partes.";
  const pendingMessages: Record<string, string> = {
    waiting_for_other_party: "Tu aceptación quedó registrada. Falta la respuesta expresa de la otra parte.",
    application_disabled: "El acuerdo quedó registrado, pero la aplicación automática está deshabilitada en el servidor. No se modificó la jornada efectiva.",
    evidence_insufficient: "Ambas partes respondieron, pero la evidencia o secuencia no permite aplicar esta propuesta. La jornada efectiva sigue igual.",
    disputed: "Hay una disputa abierta para esta jornada. El acuerdo no se aplicó y requiere resolución independiente.",
    superseded: "Esta versión fue sustituida por una propuesta posterior y no se aplicó.",
    stale_base: "La propuesta se basa en una versión anterior. La jornada efectiva no cambió; revisa la versión vigente.",
    application_blocked: "Ambas partes respondieron, pero existe un impedimento de integridad para crear la resolución. La jornada efectiva no cambió; requiere revisión del soporte.",
    feature_disabled_or_waiting_for_other_party: "La aceptación quedó registrada, pero falta la respuesta de la otra parte o la aplicación automática está deshabilitada.",
  };
  return pendingMessages[result.pendingReason ?? ""] ?? "Aceptación expresa registrada. La jornada efectiva no cambió porque la propuesta aún no cumple las condiciones de aplicación.";
}

export function getAgreementState(input: AgreementPresentationInput): AgreementState {
  if (input.disputed) return "disputed";
  if (input.applied && input.superseded) return "applied_superseded";
  if (input.superseded) return "superseded";
  if (input.applied) return "applied";
  if (input.responses.some((response) => response.decision === "rejected")) return "rejected";
  if (input.proposer !== "employee" && input.proposer !== "owner") return "ineligible";
  const other: "employee" | "owner" = input.proposer === "employee" ? "owner" : "employee";
  if (input.responses.some((response) => response.party === other && response.decision === "accepted")) return "pending_application";
  return other === "employee" ? "pending_employee" : "pending_owner";
}

export function getAgreementActions(input: AgreementPresentationInput) {
  const state = getAgreementState(input);
  const isParty = input.viewer === "employee" || input.viewer === "owner";
  const responseParty = input.viewer === "employee" || input.viewer === "owner";
  const hasResponded = responseParty && input.responses.some((response) => response.party === input.viewer);
  const canRespond = isParty && !hasResponded && !input.disputed && !input.applied && !input.superseded
    && (state === "pending_employee" || state === "pending_owner")
    && input.viewer !== input.proposer;
  return {
    state,
    canAccept: canRespond,
    canReject: canRespond,
    canProposeAnother: isParty && (state === "rejected" || state === "applied"),
  };
}

export function effectiveMinutes(events: Array<{ event_type: string; occurred_at: string; counts_as_work?: boolean }>, breaks: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean }>) {
  const start = events.find((event) => event.event_type === "clock_in")?.occurred_at;
  const end = [...events].reverse().find((event) => event.event_type === "clock_out")?.occurred_at;
  const from = start ? Date.parse(start) : Number.NaN;
  const to = end ? Date.parse(end) : Number.NaN;
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from) return null;
  const eventBreaks: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean }> = [];
  for (let index = 0; index < events.length; index++) {
    const startBreak = events[index];
    if (startBreak.event_type !== "break_start") continue;
    const endBreak = events.slice(index + 1).find((event) => event.event_type === "break_end");
    eventBreaks.push({ started_at: startBreak.occurred_at, ended_at: endBreak?.occurred_at ?? null, counts_as_work: startBreak.counts_as_work });
  }
  const breakValues = breaks.length ? breaks : eventBreaks;
  const nonWorkBreaks = breakValues.reduce((total, item) => {
    const a = Date.parse(item.started_at);
    const b = item.ended_at ? Date.parse(item.ended_at) : Number.NaN;
    return item.counts_as_work || !Number.isFinite(a) || !Number.isFinite(b) || b <= a ? total : total + b - a;
  }, 0);
  return Math.max(0, Math.round((to - from - nonWorkBreaks) / 60_000));
}

export function durationLabel(minutes: number | null) {
  return minutes === null ? "No disponible" : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

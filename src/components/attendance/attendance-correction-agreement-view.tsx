"use client";

import { durationLabel, effectiveMinutes, getAgreementActions, type AgreementParty, type AgreementResponse } from "@/lib/attendance/correction-agreement-presentation";

type EventValue = { event_type: string; occurred_at: string; counts_as_work?: boolean };
type BreakValue = { started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean };
type Props = {
  viewer: AgreementParty;
  proposer: AgreementParty;
  version: number;
  responses: AgreementResponse[];
  applied: boolean;
  superseded?: boolean;
  disputed: boolean;
  originalEvents: EventValue[];
  originalBreaks?: BreakValue[];
  currentEvents?: EventValue[] | null;
  currentBreaks?: BreakValue[] | null;
  proposedEvents: EventValue[];
  proposalAvailable?: boolean;
  employee: string;
  workDate: string;
  branch: string;
  author: string;
  reason: string;
  onAccept?: () => void;
  onReject?: () => void;
  onProposeAnother?: () => void;
  busy?: boolean;
};

const eventNames: Record<string, string> = { clock_in: "Entrada", break_start: "Inicio de descanso", break_end: "Fin de descanso", clock_out: "Salida" };
const stateNames: Record<string, string> = {
  superseded: "Versión sustituida", applied_superseded: "Aplicada · versión posterior registrada", disputed: "Disputa abierta", applied: "Acuerdo aplicado",
  rejected: "Propuesta rechazada", pending_employee: "Pendiente de respuesta del empleado",
  pending_owner: "Pendiente de respuesta de la persona propietaria", pending_application: "Acuerdo aceptado · pendiente de aplicación",
  awaiting_response: "Pendiente de respuesta", ineligible: "Sin acuerdo bilateral disponible",
};
const formatTime = (value: string) => value && !Number.isNaN(Date.parse(value))
  ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)) : "No disponible";

export function AttendanceCorrectionAgreementView(props: Props) {
  const actions = getAgreementActions({ viewer: props.viewer, proposer: props.proposer, responses: props.responses, disputed: props.disputed, applied: props.applied, superseded: props.superseded ?? false });
  const allowActions = props.proposalAvailable !== false;
  const currentEvents = props.currentEvents ?? props.originalEvents;
  const nextStep = actions.state === "pending_owner" && props.viewer === "owner"
    ? "Te corresponde revisar esta propuesta y aceptarla o rechazarla con un motivo."
    : actions.state === "pending_employee" && props.viewer === "employee"
      ? "Te corresponde revisar esta propuesta y aceptarla o rechazarla con un motivo."
      : actions.state === "pending_owner"
        ? "La persona propietaria debe responder."
        : actions.state === "pending_employee"
          ? "La persona empleada debe responder."
          : actions.state === "pending_application"
            ? "Ambas partes aceptaron; la resolución aún está pendiente."
            : null;
  const stateTone = actions.state === "applied" || actions.state === "applied_superseded" ? "border-emerald-200 bg-emerald-50 text-emerald-900"
    : actions.state === "disputed" || actions.state === "superseded" || actions.state === "rejected" ? "border-amber-200 bg-amber-50 text-amber-950"
      : "border-blue-200 bg-blue-50 text-blue-950";

  return <section aria-label={`Acuerdo de corrección versión ${props.version}`} className="mt-4 space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-3 sm:p-4">
    <header className="flex flex-wrap items-start justify-between gap-2">
      <div><h4 className="font-bold text-slate-950">Propuesta v{props.version}</h4><p className="mt-1 text-xs text-slate-600">{props.employee} · {props.workDate} · {props.branch}</p><p className="mt-1 text-xs text-slate-600">Propuesta por {props.author}</p></div>
      <span className={`rounded-full border px-2.5 py-1.5 text-xs font-semibold ${stateTone}`}>{stateNames[actions.state]}</span>
    </header>
    <p className="rounded-xl border border-white bg-white p-3 text-sm text-slate-700"><strong>Motivo:</strong> {props.reason || "Sin motivo disponible"}</p>
    {nextStep ? <p role="status" className="rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm font-medium text-blue-950">{nextStep}</p> : null}
    <div className={`grid min-w-0 gap-3 ${props.currentEvents ? "sm:grid-cols-2 xl:grid-cols-3" : "sm:grid-cols-2"}`}>
      <Timeline title="Evidencia original" events={props.originalEvents} breaks={props.originalBreaks ?? []} />
      {props.currentEvents ? <Timeline title="Jornada efectiva vigente" events={props.currentEvents} breaks={props.currentBreaks ?? []} /> : null}
      <Timeline title={props.applied && !props.currentEvents ? "Proyección laboral aplicada" : "Horario propuesto"} events={props.proposedEvents} breaks={[]} changedAgainst={currentEvents} unavailable={props.proposalAvailable === false} />
    </div>
    <div className="rounded-xl border border-white bg-white p-3">
      <h5 className="text-xs font-bold text-slate-800">Respuestas expresas</h5>
      <div className="mt-2 grid gap-1 text-xs sm:grid-cols-2">
        {(["employee", "owner"] as const).map((party) => {
          const response = props.responses.find((entry) => entry.party === party);
          const isProposer = props.proposer === party;
          const waitingForParty = (actions.state === "pending_employee" && party === "employee") || (actions.state === "pending_owner" && party === "owner");
          return <p key={party} className="text-slate-600">{party === "employee" ? "Persona empleada" : "Persona propietaria"}: {response ? response.decision === "accepted" ? "confirmó esta versión" : `rechazó con motivo${response.reason ? `: ${response.reason}` : ""}` : isProposer ? "presentó la propuesta" : waitingForParty ? "debe responder" : "sin respuesta registrada"}</p>;
        })}
      </div>
      {actions.state === "pending_application" ? <p className="mt-2 text-xs font-semibold text-amber-900">Ambas partes la aceptaron, pero aún no hay una resolución aplicada.</p> : null}
    </div>
    {actions.canAccept || actions.canReject || actions.canProposeAnother ? <div className="flex flex-wrap gap-2" aria-label="Acciones de la propuesta">
      {allowActions && actions.canAccept && props.onAccept ? <button type="button" disabled={props.busy} onClick={props.onAccept} className="min-h-11 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white disabled:opacity-50">Aceptar horario</button> : null}
      {allowActions && actions.canProposeAnother && props.onProposeAnother ? <button type="button" disabled={props.busy} onClick={props.onProposeAnother} className="min-h-11 rounded-xl border border-blue-300 bg-white px-4 text-sm font-semibold text-blue-950 disabled:opacity-50">Proponer otro horario</button> : null}
      {allowActions && actions.canReject && props.onReject ? <button type="button" disabled={props.busy} onClick={props.onReject} className="min-h-11 rounded-xl border border-rose-300 bg-white px-4 text-sm font-semibold text-rose-900 disabled:opacity-50">Rechazar con motivo</button> : null}
    </div> : null}
  </section>;
}

function Timeline({ title, events, breaks, changedAgainst, unavailable = false }: { title: string; events: EventValue[]; breaks: BreakValue[]; changedAgainst?: EventValue[]; unavailable?: boolean }) {
  const eventBreaks = events.flatMap((event, index) => {
    if (event.event_type !== "break_start") return [];
    const matchingEnd = events.slice(index + 1).find((candidate) => candidate.event_type === "break_end");
    return [{ started_at: event.occurred_at, ended_at: matchingEnd?.occurred_at ?? null, counts_as_work: event.counts_as_work }];
  });
  const displayedBreaks = breaks.length ? breaks : eventBreaks;
  const minutes = effectiveMinutes(events, breaks);
  return <section className="rounded-xl border border-slate-200 bg-white p-3" aria-label={title}>
    <h5 className="text-xs font-bold text-slate-800">{title}</h5>
    {unavailable ? <p className="mt-2 text-sm text-amber-900">El detalle de esta propuesta no está disponible.</p> : events.length ? <ol className="mt-2 space-y-2">{events.map((event, index) => {
      const changed = changedAgainst ? changedAgainst[index]?.event_type !== event.event_type || changedAgainst[index]?.occurred_at !== event.occurred_at : false;
      return <li key={`${event.event_type}-${index}`} className={`flex flex-wrap items-center justify-between gap-2 text-sm ${changed ? "font-semibold text-blue-950" : "text-slate-700"}`}><span>{eventNames[event.event_type] ?? event.event_type}{changed ? <span className="ml-1.5 rounded-md bg-blue-50 px-1.5 py-0.5 text-xs text-blue-950">Modificado</span> : null}</span><time className="whitespace-nowrap tabular-nums">{formatTime(event.occurred_at)}</time></li>;
    })}</ol> : <p className="mt-2 text-xs text-slate-500">Sin movimientos disponibles.</p>}
    {displayedBreaks.length ? <ul className="mt-3 space-y-2 border-t border-slate-100 pt-3">{displayedBreaks.map((item, index) => <li key={`${item.started_at}-${index}`} className="text-xs leading-5 text-slate-700">Descanso {formatTime(item.started_at)} – {item.ended_at ? formatTime(item.ended_at) : "incompleto"} · {item.counts_as_work ? "cuenta como trabajo" : "no laborado"}</li>)}</ul> : null}
    <p className="mt-3 border-t border-slate-100 pt-3 text-sm font-semibold text-slate-900">Tiempo efectivo estimado: {durationLabel(minutes)}</p>
  </section>;
}

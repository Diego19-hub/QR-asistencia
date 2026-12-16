"use client";

import { useReducer, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, Check, Send } from "lucide-react";
import { AttendanceCorrectionEventsEditor, type CorrectionEvent, type CorrectionEventType, type CorrectionScenario } from "@/components/attendance/attendance-correction-events-editor";
import { mergeCorrectionBreaks } from "@/lib/attendance/correction-local-time";
import { createEmployeeCorrectionWizard, employeeAdjustmentPayload, employeeCorrectionWizardReducer } from "@/lib/attendance/employee-correction-wizard";

const eventLabels: Record<CorrectionEventType, string> = { clock_in: "Entrada", break_start: "Inicio del descanso", break_end: "Fin del descanso", clock_out: "Salida" };
const scenarioLabels: Record<CorrectionScenario, string> = {
  forgot_clock_out: "Falta la salida",
  forgot_clock_in: "Falta la entrada",
  forgot_both_movements: "Faltan entrada y salida",
  correct_clock_in_out: "Los horarios son incorrectos",
  no_recorded_day: "No aparece ninguna jornada",
};
const scenarios: CorrectionScenario[] = ["forgot_clock_in", "forgot_clock_out", "forgot_both_movements", "correct_clock_in_out"];
function previewTime(value: string, timezone: string) {
  if (!value || Number.isNaN(Date.parse(value))) return "Hora pendiente";
  return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value));
}
function isComplete(proposal: CorrectionEvent[]) {
  return proposal.length >= 2 && proposal.every((event) => /(?:Z|[+-]\d{2}:\d{2})$/.test(event.occurred_at) && !Number.isNaN(Date.parse(event.occurred_at)));
}

type Props = { sessionId: string; events: Array<{ event_type: string; occurred_at: string }>; originalEvents?: Array<{ event_type: string; occurred_at: string }>; originalBreaks?: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean }>; effectiveBreaks?: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean }>; timezone: string; workDate: string; previousWorkMinutes?: number | null; previousPresenceMinutes?: number | null; previousUnconfirmed?: boolean; scheduledMinutes?: number | null; correctionApplied?: boolean };

export function EmployeeSessionCorrectionForm({ sessionId, events, originalEvents = [], originalBreaks = [], effectiveBreaks = [], timezone, workDate, previousWorkMinutes = null, previousPresenceMinutes = null, previousUnconfirmed = false, scheduledMinutes = null, correctionApplied = false }: Props) {
  const [open, setOpen] = useState(false);
  const [wizard, dispatch] = useReducer(employeeCorrectionWizardReducer, events, (source) => createEmployeeCorrectionWizard(mergeCorrectionBreaks(source.map((event) => ({ event_type: event.event_type as CorrectionEventType, occurred_at: event.occurred_at })), effectiveBreaks)));
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function updateProposal(next: CorrectionEvent[]) { dispatch({ type: "change-proposal", proposal: next }); setRequestId(""); }
  function moveNext() {
    setError("");
    if (wizard.step === 2 && (!isComplete(wizard.proposal) || wizard.reason.trim().length < 5)) { setError("Completa los movimientos y escribe un motivo de al menos 5 caracteres."); return; }
    dispatch({ type: "next" });
  }

  async function submit() {
    setError(""); setMessage("");
    if (!wizard.confirmed) { setError("Confirma que revisaste la propuesta antes de enviarla."); return; }
    if (!isComplete(wizard.proposal) || wizard.reason.trim().length < 5) { dispatch({ type: "back" }); setError("Revisa los movimientos y el motivo antes de enviar."); return; }
    const id = requestId || crypto.randomUUID(); setRequestId(id); setBusy(true);
    try {
      const response = await fetch("/api/employee/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(employeeAdjustmentPayload(id, sessionId, wizard.reason, wizard.proposal)),
      });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "No fue posible registrar la solicitud.");
      setMessage("Solicitud enviada para revisión. Los movimientos originales siguen intactos y no se aplicaron cambios laborales.");
      dispatch({ type: "reset", events: mergeCorrectionBreaks(events.map((event) => ({ event_type: event.event_type as CorrectionEventType, occurred_at: event.occurred_at })), effectiveBreaks) });
      setRequestId(""); setOpen(false);
    } catch (cause) {
      dispatch({ type: "back" });
      setError(cause instanceof Error ? cause.message : "No fue posible registrar la solicitud.");
    } finally { setBusy(false); }
  }

  const steps = ["El problema", "Los detalles", "Revisar"];
  return <section id={`employee-correction-${sessionId}`} className="mt-4 border-t border-slate-100 pt-3">
    <button type="button" aria-expanded={open} onClick={() => { setOpen((value) => !value); setError(""); }} className="inline-flex min-h-11 items-center rounded-lg border border-slate-200 px-3 text-sm font-semibold text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
      {open ? "Cerrar solicitud" : correctionApplied ? "Proponer una nueva corrección" : "Solicitar corrección"}
    </button>
    {message ? <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-sm leading-5 text-emerald-950">{message} <Link className="font-semibold underline" href="/mi-qr?tab=correcciones">Consultar solicitudes</Link></p> : null}
    {open ? <div className="mt-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="mb-5">
        <ol aria-label="Etapas de la solicitud" className="grid grid-cols-3 gap-2">
          {steps.map((label, index) => { const number = index + 1; const current = wizard.step === number; const done = wizard.step > number; return <li key={label} aria-current={current ? "step" : undefined} className={`rounded-xl px-2 py-2 text-center text-xs font-semibold sm:px-3 ${current ? "bg-blue-900 text-white" : done ? "bg-emerald-50 text-emerald-900" : "bg-slate-100 text-slate-500"}`}><span className="mr-1">{done ? "✓" : number}</span>{label}</li>; })}
        </ol>
        <p className="mt-3 text-xs text-slate-600">La solicitud propone una corrección; no cambia por sí sola la asistencia. {correctionApplied ? "Se usa la proyección laboral vigente como referencia." : "Los registros originales se conservan."}</p>
      </div>

      {wizard.step === 1 ? <section aria-labelledby={`correction-step-title-${sessionId}`}>
        <h3 id={`correction-step-title-${sessionId}`} className="text-base font-bold text-slate-900">¿Qué pasó con esta jornada?</h3>
        <div role="group" aria-label="Problema de asistencia" className="mt-3 grid gap-2 sm:grid-cols-2">
          {scenarios.map((item) => <button key={item} type="button" aria-pressed={wizard.scenario === item} onClick={() => { dispatch({ type: "select-scenario", scenario: item }); setRequestId(""); setError(""); }} className={`min-h-12 rounded-xl border px-3 py-3 text-left text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${wizard.scenario === item ? "border-blue-800 bg-blue-50 text-blue-950 ring-1 ring-blue-800" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
            <span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full border text-xs">{wizard.scenario === item ? "✓" : ""}</span>{scenarioLabels[item]}
          </button>)}
        </div>
        <p className="mt-3 text-xs text-slate-600">Detectamos los movimientos que ya existen y precargamos los horarios disponibles. Puedes corregirlos en el siguiente paso.</p>
        <p className="mt-3 rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-950">¿Trabajaste un día que no aparece en tu historial? <Link href="#employee-unrecorded-correction" className="font-semibold underline">Solicita una jornada sin registro</Link>. Ahí podrás elegir la fecha y describir la evidencia disponible.</p>
      </section> : null}

      <div hidden={wizard.step !== 2} aria-hidden={wizard.step !== 2}>
        <h3 className="mb-3 text-base font-bold text-slate-900">Completa solo lo necesario</h3>
        <AttendanceCorrectionEventsEditor events={wizard.proposal} onChange={updateProposal} idPrefix={sessionId} resetKey={wizard.scenario} timeZone={timezone} workDate={workDate} scenario={wizard.scenario} onScenarioChange={(scenario) => dispatch({ type: "select-scenario", scenario })} originalEvents={originalEvents} originalBreaks={originalBreaks} previousWorkMinutes={previousWorkMinutes} previousPresenceMinutes={previousPresenceMinutes} previousUnconfirmed={previousUnconfirmed} scheduledMinutes={scheduledMinutes} allowNoRecord={false} showScenario={false} scheduleReferenceUrl={`/api/employee/adjustments/context?workDate=${encodeURIComponent(workDate)}`} enablePreparationModes />
        <label className="mt-4 block text-sm font-semibold text-slate-800">¿Qué debemos saber? <span className="font-normal text-slate-500">(obligatorio)</span><textarea minLength={5} maxLength={2000} value={wizard.reason} onChange={(event) => { dispatch({ type: "change-reason", reason: event.target.value }); setRequestId(""); }} className="mt-1 min-h-24 w-full rounded-xl border border-slate-300 bg-white p-3 text-base font-normal text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100" placeholder="Describe qué movimiento falta o qué horario debe revisarse." /></label>
      </div>

      {wizard.step === 3 ? <section aria-labelledby={`correction-review-title-${sessionId}`}>
        <h3 id={`correction-review-title-${sessionId}`} className="text-base font-bold text-slate-900">Compara el registro y tu propuesta</h3>
        <p className="mt-1 text-sm text-slate-600">{scenarioLabels[wizard.scenario]} · {workDate}</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <section className="rounded-xl border border-slate-200 p-3"><h4 className="text-xs font-bold text-slate-800">Registro original</h4>{originalEvents.length ? <ol className="mt-2 space-y-2">{originalEvents.map((event, index) => <li key={`${event.event_type}-${index}`} className="flex justify-between gap-2 text-xs text-slate-600"><span>{eventLabels[event.event_type as CorrectionEventType] ?? "Movimiento"}</span><time>{previewTime(event.occurred_at, timezone)}</time></li>)}</ol> : <p className="mt-2 text-xs text-slate-500">No hay movimientos originales.</p>}</section>
          <section className="rounded-xl border border-blue-200 bg-blue-50/50 p-3"><h4 className="text-xs font-bold text-blue-950">Lo que propones</h4><ol aria-label="Movimientos propuestos" className="mt-2 space-y-2">{wizard.proposal.map((event, index) => <li key={`${event.event_type}-${index}`} className="flex justify-between gap-2 text-xs text-slate-800"><span>{eventLabels[event.event_type]}</span><time>{previewTime(event.occurred_at, timezone)}</time></li>)}</ol></section>
        </div>
        <div className="mt-3 rounded-xl border border-slate-200 p-3"><p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Motivo</p><p className="mt-1 whitespace-pre-wrap text-sm text-slate-800">{wizard.reason}</p></div>
        <label className="mt-4 flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-blue-200 bg-blue-50 p-3 text-sm leading-5 text-blue-950"><input type="checkbox" checked={wizard.confirmed} onChange={(event) => dispatch({ type: "confirm", confirmed: event.target.checked })} className="mt-1 h-4 w-4 shrink-0 accent-blue-800" />Revisé la propuesta. Los movimientos originales se conservan y ambas partes deben aceptarla para aplicarla.</label>
      </section> : null}

      {error ? <p role="alert" className="mt-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
      <div className="mt-5 flex flex-col-reverse gap-2 border-t border-slate-100 pt-4 sm:flex-row sm:items-center sm:justify-between">
        {wizard.step > 1 ? <button type="button" disabled={busy} onClick={() => { dispatch({ type: "back" }); setError(""); }} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-700"><ArrowLeft size={16} />Atrás</button> : <span className="hidden sm:block" />}
        {wizard.step < 3 ? <button type="button" onClick={moveNext} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#14264a] px-5 text-sm font-semibold text-white">Continuar<ArrowRight size={16} /></button> : <button type="button" disabled={busy || !wizard.confirmed || !isComplete(wizard.proposal)} onClick={() => void submit()} className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#14264a] px-5 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{busy ? "Enviando…" : <><Check size={16} /><Send size={15} />Enviar solicitud</>}</button>}
      </div>
    </div> : null}
  </section>;
}

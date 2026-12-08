"use client";

import { useState } from "react";
import Link from "next/link";
import { Send } from "lucide-react";
import { AttendanceCorrectionEventsEditor, type CorrectionEvent, type CorrectionEventType, type CorrectionScenario } from "@/components/attendance/attendance-correction-events-editor";
import { mergeCorrectionBreaks } from "@/lib/attendance/correction-local-time";

type Props = { sessionId: string; events: Array<{ event_type: string; occurred_at: string }>; originalEvents?: Array<{ event_type: string; occurred_at: string }>; originalBreaks?: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean }>; effectiveBreaks?: Array<{ started_at: string; ended_at: string | null; counts_as_work?: boolean; is_incomplete?: boolean }>; timezone: string; workDate: string; previousWorkMinutes?: number | null; previousPresenceMinutes?: number | null; previousUnconfirmed?: boolean; scheduledMinutes?: number | null; correctionApplied?: boolean };

export function EmployeeSessionCorrectionForm({ sessionId, events, originalEvents = [], originalBreaks = [], effectiveBreaks = [], timezone, workDate, previousWorkMinutes = null, previousPresenceMinutes = null, previousUnconfirmed = false, scheduledMinutes = null, correctionApplied = false }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [proposal, setProposal] = useState<CorrectionEvent[]>(() => mergeCorrectionBreaks(events.map((event) => ({
    event_type: event.event_type as CorrectionEventType,
    occurred_at: event.occurred_at,
  })), effectiveBreaks));
  const [scenario, setScenario] = useState<CorrectionScenario>(() => !events.some((event) => event.event_type === "clock_in")
    ? "forgot_clock_in" : !events.some((event) => event.event_type === "clock_out") ? "forgot_clock_out" : "correct_clock_in_out");
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function updateProposal(next: CorrectionEvent[]) {
    setProposal(next);
    setRequestId("");
  }

  async function submit() {
    setError(""); setMessage("");
    if (proposal.length === 0 || !proposal.every((event) => /(?:Z|[+-]\d{2}:\d{2})$/.test(event.occurred_at) && !Number.isNaN(Date.parse(event.occurred_at)))) { setError("Completa fechas y horas válidas para cada movimiento propuesto."); return; }
    if (!window.confirm("Enviar esta solicitud conserva intactos los movimientos originales. No aplica cambios laborales.")) return;
    const id = requestId || crypto.randomUUID();
    setRequestId(id);
    setBusy(true);
    try {
      const response = await fetch("/api/employee/adjustments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: id, sessionId, reason, proposedEvents: proposal.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })) }),
      });
      const result = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "No fue posible registrar la solicitud.");
      setMessage("Solicitud registrada para revisión. La clasificación se calculó en el servidor; la solicitud no cambia la asistencia ni ha sido aplicada.");
      setReason("");
      setRequestId("");
      setOpen(false);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "No fue posible registrar la solicitud.");
    } finally { setBusy(false); }
  }

  return <section className="mt-4 border-t border-slate-100 pt-3">
    <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-blue-900 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">
      {open ? "Cerrar solicitud" : correctionApplied ? "Proponer una nueva versión de corrección" : "Solicitar revisión de esta jornada"}
    </button>
    {message ? <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs leading-5 text-emerald-950">{message} <Link className="font-semibold underline" href="/mi-qr?tab=correcciones">Consultar solicitudes</Link></p> : null}
    {error ? <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">{error}</p> : null}
    {open ? <div className="mt-3 space-y-3 rounded-xl bg-slate-50 p-3 sm:p-4">
      <p className="text-xs leading-5 text-slate-700">Indica las horas que recuerdas y explica qué ocurrió. La propuesta no se aplica automáticamente. {correctionApplied ? "El formulario parte de la proyección aplicada más reciente." : "La evidencia original permanece intacta."}</p>
      <AttendanceCorrectionEventsEditor events={proposal} onChange={updateProposal} idPrefix={sessionId} resetKey={scenario} timeZone={timezone} workDate={workDate} scenario={scenario} onScenarioChange={setScenario} originalEvents={originalEvents} originalBreaks={originalBreaks} previousWorkMinutes={previousWorkMinutes} previousPresenceMinutes={previousPresenceMinutes} previousUnconfirmed={previousUnconfirmed} scheduledMinutes={scheduledMinutes} allowNoRecord={false} />
      <label className="block text-xs font-semibold text-slate-700">Motivo obligatorio<textarea minLength={5} maxLength={2000} value={reason} onChange={(event) => { setReason(event.target.value); setRequestId(""); }} className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 bg-white p-2 text-sm" placeholder="Describe qué movimiento falta o está incorrecto." /></label>
      <button type="button" disabled={busy || reason.trim().length < 5 || proposal.length === 0 || !proposal.every((event) => /(?:Z|[+-]\d{2}:\d{2})$/.test(event.occurred_at) && !Number.isNaN(Date.parse(event.occurred_at)))} onClick={() => void submit()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#14264a] px-4 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Enviando…" : <><Send size={14} />Enviar solicitud</>}</button>
    </div> : null}
  </section>;
}

"use client";

import { useRef, useState } from "react";
import { Send } from "lucide-react";
import { AttendanceCorrectionEventsEditor, type CorrectionEvent, type CorrectionScenario } from "@/components/attendance/attendance-correction-events-editor";
import type { CorrectionScheduleReference } from "@/lib/attendance/correction-preparation";

export function EmployeeUnrecordedCorrectionForm({ today, timezone }: { today: string; timezone: string }) {
  const [open, setOpen] = useState(false);
  const [workDate, setWorkDate] = useState("");
  const [reason, setReason] = useState("");
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [events, setEvents] = useState<CorrectionEvent[]>([
    { event_type: "clock_in", occurred_at: "" },
    { event_type: "clock_out", occurred_at: "" },
  ]);
  const [scenario, setScenario] = useState<CorrectionScenario>("no_recorded_day");
  const [laborTimezone, setLaborTimezone] = useState(timezone);
  const [scheduleReference, setScheduleReference] = useState<CorrectionScheduleReference | null>(null);
  const [timezoneSource, setTimezoneSource] = useState<"historical_assignment" | "current_branch_unverified">("current_branch_unverified");
  const [contextLoading, setContextLoading] = useState(false);
  const [contextError, setContextError] = useState("");
  const contextRequest = useRef(0);
  const [requestId, setRequestId] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const activeTimezone = workDate ? laborTimezone : timezone;

  function updateEvents(next: CorrectionEvent[]) { setEvents(next); setRequestId(""); }

  async function loadLaborContext(date: string) {
    const request = ++contextRequest.current;
    if (!date) { setContextError(""); setContextLoading(false); setTimezoneSource("current_branch_unverified"); setScheduleReference(null); return; }
    setContextLoading(true); setContextError(""); setScheduleReference(null);
    try {
      const response = await fetch(`/api/employee/adjustments/context?workDate=${encodeURIComponent(date)}`, { cache: "no-store" });
      const body = await response.json() as { timezone?: string; timezoneSource?: "historical_assignment" | "current_branch_unverified"; scheduleReference?: CorrectionScheduleReference | null; error?: { message?: string } };
      if (!response.ok || !body.timezone) throw new Error(body.error?.message ?? "No fue posible cargar la zona horaria laboral.");
      if (request === contextRequest.current) { setLaborTimezone(body.timezone); setTimezoneSource(body.timezoneSource ?? "current_branch_unverified"); setScheduleReference(body.scheduleReference ?? null); }
    } catch (cause) {
      if (request === contextRequest.current) setContextError(cause instanceof Error ? cause.message : "No fue posible cargar la zona horaria laboral.");
    } finally {
      if (request === contextRequest.current) setContextLoading(false);
    }
  }

  function changeWorkDate(date: string) { setWorkDate(date); setRequestId(""); void loadLaborContext(date); }

  async function submit() {
    setError(""); setMessage("");
    if (!workDate || reason.trim().length < 5 || events.length < 2 || events.length > 20 || !events.every((event) => /(?:Z|[+-]\d{2}:\d{2})$/.test(event.occurred_at) && !Number.isNaN(Date.parse(event.occurred_at))) || contextLoading || contextError) {
      setError("Indica fecha laboral, motivo y una secuencia de entrada y salida."); return;
    }
    if (!window.confirm("Esta solicitud declara una jornada sin registros originales. Solo se considerará después del acuerdo expreso de la persona propietaria y no crea eventos QR.")) return;
    const id = requestId || crypto.randomUUID(); setRequestId(id); setBusy(true);
    try {
      const response = await fetch("/api/employee/adjustments", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sourceKind: "no_original_session", requestId: id, workDate, reason, evidenceSummary: evidenceSummary.trim() || null, proposedEvents: events }),
      });
      const result = await response.json() as { error?: { message?: string }; item?: { timezoneSource?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "No fue posible registrar la solicitud.");
      const timezoneNote = result.item?.timezoneSource === "historical_assignment"
        ? " Se usó la zona horaria de la asignación histórica."
        : " La zona horaria de la sucursal actual no está verificada para esa fecha; se muestra esa limitación a ambas partes.";
      setMessage(`Solicitud registrada como jornada declarada sin evidencia original. No se incorporará al historial laboral hasta el acuerdo expreso de ambas partes.${timezoneNote}`);
      setOpen(true); setWorkDate(""); setReason(""); setEvidenceSummary(""); setRequestId("");
      setEvents([{ event_type: "clock_in", occurred_at: "" }, { event_type: "clock_out", occurred_at: "" }]);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible registrar la solicitud."); }
    finally { setBusy(false); }
  }

  return <details id="employee-unrecorded-correction" className="rounded-xl border border-amber-200 bg-amber-50/60 p-4" open={open} onToggle={(event) => setOpen(event.currentTarget.open)}>
    <summary className="cursor-pointer text-sm font-semibold text-amber-950">Solicitar una jornada de un día sin registro original</summary>
    {message ? <p role="status" className="mt-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-950">{message}</p> : null}
    {error ? <p role="alert" className="mt-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-900">{error}</p> : null}
    <div className="mt-3 space-y-3">
      <p className="text-xs leading-5 text-slate-700">No hay sesión ni escaneos conservados para el día. Indica los movimientos que recuerdas; no se inferirán del horario ni se mostrarán como asistencia confirmada.</p>
      <label className="block text-xs font-semibold text-slate-700">Fecha laboral<input type="date" max={today} value={workDate} onChange={(event) => changeWorkDate(event.target.value)} className="mt-1 h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm sm:max-w-xs" /></label>
      {contextLoading ? <p role="status" className="text-xs text-slate-600">Consultando zona horaria laboral…</p> : null}
      {contextError ? <p role="alert" className="text-xs text-rose-700">{contextError}</p> : null}
      {!contextLoading && !contextError && workDate && timezoneSource !== "historical_assignment" ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">No se conservó una asignación histórica para esta fecha. La hora se interpretará con la zona actual de la sucursal ({activeTimezone}), sin afirmar que esté verificada para ese día.</p> : null}
      <AttendanceCorrectionEventsEditor events={events} onChange={updateEvents} idPrefix="employee-no-source" resetKey={`${workDate}:${activeTimezone}`} timeZone={activeTimezone} workDate={workDate || today} scenario={scenario} onScenarioChange={setScenario} originalEvents={[]} allowNoRecord showScenario={false} disabled={contextLoading || Boolean(contextError)} scheduleReferenceData={scheduleReference} enablePreparationModes />
      <label className="block text-xs font-semibold text-slate-700">Motivo obligatorio<textarea minLength={5} maxLength={2000} value={reason} onChange={(event) => { setReason(event.target.value); setRequestId(""); }} className="mt-1 min-h-20 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm" /></label>
      <label className="block text-xs font-semibold text-slate-700">Evidencia disponible (opcional)<textarea maxLength={2000} value={evidenceSummary} onChange={(event) => { setEvidenceSummary(event.target.value); setRequestId(""); }} className="mt-1 min-h-16 w-full rounded-lg border border-slate-300 bg-white p-3 text-sm" placeholder="Describe únicamente referencias disponibles." /></label>
      <button type="button" disabled={busy || contextLoading || Boolean(contextError) || !workDate || reason.trim().length < 5 || !events.every((event) => /(?:Z|[+-]\d{2}:\d{2})$/.test(event.occurred_at) && !Number.isNaN(Date.parse(event.occurred_at)))} onClick={() => void submit()} className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-[#14264a] px-4 text-xs font-semibold text-white disabled:opacity-50">{busy ? "Enviando…" : <><Send size={14} />Enviar para acuerdo</>}</button>
    </div>
  </details>;
}

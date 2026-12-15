"use client";

import { useEffect, useMemo, useState } from "react";
import { Send } from "lucide-react";
import { AttendanceCorrectionEventsEditor, type CorrectionEvent, type CorrectionScenario } from "@/components/attendance/attendance-correction-events-editor";

type Branch = { id: string; name: string; timezone: string };
type Employee = { id: string; employee_number: string; first_name: string; last_name: string };
type Session = {
  session_id: string; local_work_date: string; timezone: string; status: string; started_at: string; ended_at: string | null;
  scheduled_minutes: number | null; effective_work_minutes: number | null; presence_minutes: number | null; pending_review: boolean;
  applied_resolution_id: string | null; effective_events: CorrectionEvent[] | null; effective_breaks: Array<{ started_at: string; ended_at: string | null; counts_as_work: boolean; is_incomplete: boolean }> | null;
  origin_kind: string; events: Array<{ event_type: string; occurred_at: string; sequence_no: number }>;
  breaks: Array<{ started_at: string; ended_at: string | null; counts_as_work: boolean; is_incomplete: boolean }>;
};
type StatusItem = { id: string; employeeName: string; employeeNumber: string; branchName: string; workDate: string; sourceKind: string; status: string; proposerParty: string; proposalVersion: number; employeeDecision: string | null; ownerDecision: string | null; disputed: boolean; applied: boolean; superseded: boolean; impactClassification: string | null };
type Payload = { branches: Branch[]; employees?: Employee[]; sessions?: Session[]; items: StatusItem[]; pagination: { page: number; pages: number; total: number }; error?: { message?: string } };
const field = "mt-1 h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-2 focus:ring-blue-100";
const scenario: CorrectionScenario = "correct_clock_in_out";

function statusText(item: StatusItem) {
  if (item.applied) return "Aplicada por acuerdo bilateral";
  if (item.disputed) return "En disputa · sin aplicación";
  if (item.superseded) return "Versión sustituida · requiere una propuesta vigente";
  if (item.status === "rejected" || item.ownerDecision === "rejected" || item.employeeDecision === "rejected") return "Rechazada · requiere nueva versión";
  if (item.status === "voided") return "Anulada";
  if (item.ownerDecision === "accepted" && item.employeeDecision === "accepted") return "Acuerdo registrado · aplicación sujeta a controles vigentes";
  const waiting = item.proposerParty === "supervisor" ? "La persona propietaria y la persona empleada deben aceptar esta misma versión" : "Pendiente de aceptación expresa bilateral";
  return `Pendiente · ${waiting}`;
}

export function SupervisorAttendanceCorrections() {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [branchId, setBranchId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [search, setSearch] = useState("");
  const [sessionId, setSessionId] = useState("");
  const [noOriginal, setNoOriginal] = useState(false);
  const [workDate, setWorkDate] = useState("");
  const [timezone, setTimezone] = useState("");
  const [timezoneSource, setTimezoneSource] = useState("");
  const [events, setEvents] = useState<CorrectionEvent[]>([]);
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const selectedSession = payload?.sessions?.find((item) => item.session_id === sessionId) ?? null;
  const filteredEmployees = useMemo(() => payload?.employees ?? [], [payload?.employees]);
  const formDate = selectedSession?.local_work_date ?? workDate;
  const formTimezone = selectedSession?.timezone ?? timezone;
  const originalEvents = selectedSession?.events ?? [];
  const originalBreaks = selectedSession?.breaks ?? [];

  useEffect(() => {
    const controller = new AbortController();
    const params = new URLSearchParams();
    if (branchId) params.set("branchId", branchId);
    if (employeeId) params.set("employeeId", employeeId);
    if (search.trim()) params.set("search", search.trim());
    void fetch(`/api/supervisor/attendance-adjustments?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as Payload;
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar las correcciones autorizadas.");
        if (!controller.signal.aborted) {
          setPayload(body);
          if (!branchId && body.branches.length === 1) setBranchId(body.branches[0].id);
          setError("");
        }
      }).catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No fue posible cargar las correcciones."); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [branchId, employeeId, search, refresh]);

  const employeeSelected = filteredEmployees.find((employee) => employee.id === employeeId);
  const sessions = payload?.sessions ?? [];

  function resetProposalContext() {
    setSessionId(""); setNoOriginal(false); setWorkDate(""); setTimezone(""); setTimezoneSource(""); setEvents([]); setRequestId("");
  }

  async function loadDateContext(date: string) {
    setWorkDate(date); setRequestId(""); setTimezone(""); setTimezoneSource("");
    if (!date || !branchId || !employeeId) return;
    const params = new URLSearchParams({ branchId, employeeId, workDate: date });
    try {
      const response = await fetch(`/api/supervisor/attendance-adjustments/context?${params}`, { cache: "no-store" });
      const body = await response.json() as { timezone?: string; timezoneSource?: string; error?: { message?: string } };
      if (!response.ok || !body.timezone) throw new Error(body.error?.message ?? "No fue posible verificar la zona horaria laboral.");
      setTimezone(body.timezone); setTimezoneSource(body.timezoneSource ?? ""); setError("");
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible cargar la zona horaria."); }
  }

  async function submit() {
    setError(""); setMessage("");
    if (!employeeId || !reason.trim() || reason.trim().length < 5 || !formDate || !formTimezone || events.length < 2
      || !events.every((item) => item.occurred_at && !Number.isNaN(Date.parse(item.occurred_at)))) {
      setError("Completa empleado, fecha laboral, motivo y los movimientos propuestos."); return;
    }
    const confirmation = noOriginal
      ? "Esta propuesta declara una jornada sin evidencia QR original. No se incorporará al historial hasta que la persona propietaria y la persona empleada acepten la misma versión. ¿Continuar?"
      : "Esta propuesta no modifica los registros originales ni aplica horas laborales. La persona propietaria y la persona empleada deben aceptar expresamente la misma versión. ¿Continuar?";
    if (!window.confirm(confirmation)) return;
    const id = requestId || crypto.randomUUID(); setRequestId(id); setBusy(true);
    try {
      const body = noOriginal
        ? { sourceKind: "no_original_session", requestId: id, employeeId, branchId, workDate: formDate, reason, proposedEvents: events.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })), evidenceSummary: timezoneSource === "historical_assignment" ? "Zona horaria verificada en asignación histórica." : "Zona horaria de sucursal vigente; no verificada históricamente." }
        : { sourceKind: "recorded_session", requestId: id, sessionId, reason, proposedEvents: events.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })) };
      const response = await fetch("/api/supervisor/attendance-adjustments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const result = await response.json() as { error?: { message?: string }; item?: { id?: string; proposer_party?: string; proposerParty?: string; duplicate?: boolean }; correctionApplied?: boolean };
      if (!response.ok) throw new Error(result.error?.message ?? "No fue posible registrar la propuesta.");
      if (result.correctionApplied !== false) throw new Error("La respuesta no confirmó que la propuesta permanece sin aplicar.");
      if ((result.item?.proposer_party ?? result.item?.proposerParty) !== "supervisor") throw new Error("El servidor no identificó al Supervisor como autor de la propuesta.");
      setMessage("Propuesta registrada. Se notificó a la persona propietaria; la persona empleada y la persona propietaria deben aceptar expresamente esta misma versión. No se aplicó ningún cambio.");
      setReason(""); setRequestId(""); setEvents([]); setSessionId(""); setWorkDate(""); setNoOriginal(false); setLoading(true); setRefresh((value) => value + 1);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible registrar la propuesta."); }
    finally { setBusy(false); }
  }

  return <section aria-labelledby="supervisor-corrections-heading" className="mx-auto mt-4 w-full max-w-5xl px-3 pb-6 sm:px-5">
    <details className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <summary className="cursor-pointer list-none rounded-2xl px-4 py-3 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-700 sm:px-5">
        <span className="flex items-center justify-between gap-3"><span><span id="supervisor-corrections-heading" className="block text-sm font-bold text-slate-900">Solicitudes de corrección</span><span className="mt-1 block text-xs text-slate-500">Propuestas dentro de tus sucursales autorizadas. El escáner permanece arriba.</span></span><span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-900">{payload?.pagination.total ?? 0}</span></span>
      </summary>
      <div className="space-y-4 border-t border-slate-100 p-3 sm:p-5">
        {error ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
        {message ? <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-950">{message}</p> : null}
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-semibold text-slate-600">Sucursal autorizada<select aria-label="Sucursal de corrección" value={branchId} onChange={(event) => { setBranchId(event.target.value); setEmployeeId(""); setSearch(""); setLoading(true); resetProposalContext(); }} className={field}><option value="">Selecciona sucursal</option>{payload?.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Buscar empleado<input aria-label="Buscar empleado para corrección" value={search} onChange={(event) => { setSearch(event.target.value); setEmployeeId(""); setLoading(true); resetProposalContext(); }} disabled={!branchId} className={field} placeholder="Nombre o número" /></label>
          <label className="text-xs font-semibold text-slate-600">Empleado<select aria-label="Empleado para corrección" value={employeeId} onChange={(event) => { setEmployeeId(event.target.value); setLoading(true); resetProposalContext(); }} disabled={!branchId} className={field}><option value="">Selecciona empleado</option>{filteredEmployees.map((employee) => <option key={employee.id} value={employee.id}>{employee.employee_number} · {employee.first_name} {employee.last_name}</option>)}</select></label>
          <label className="text-xs font-semibold text-slate-600">Jornada registrada<select aria-label="Jornada para corregir" value={sessionId} onChange={(event) => { const id = event.target.value; setSessionId(id); setNoOriginal(false); setRequestId(""); const selected = sessions.find((item) => item.session_id === id); setEvents(selected ? (selected.effective_events?.length ? selected.effective_events : selected.events.map(({ event_type, occurred_at }) => ({ event_type: event_type as CorrectionEvent["event_type"], occurred_at }))) : []); setWorkDate(selected?.local_work_date ?? ""); }} disabled={!employeeId || sessions.length === 0} className={field}><option value="">{employeeId ? "Sin seleccionar · jornada sin registro" : "Selecciona primero un empleado"}</option>{sessions.map((session) => <option key={session.session_id} value={session.session_id}>{session.local_work_date} · {session.status === "closed" ? "Finalizada" : session.status === "pending_review" ? "Pendiente de revisión" : "Abierta"}{session.applied_resolution_id ? " · con proyección" : ""}</option>)}</select></label>
        </div>
        {employeeId && !sessionId ? <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3 sm:p-4">
          <label className="inline-flex min-h-10 items-center gap-2 text-sm font-semibold text-amber-950"><input type="checkbox" checked={noOriginal} onChange={(event) => { setNoOriginal(event.target.checked); setRequestId(""); setSessionId(""); setEvents(event.target.checked ? [{ event_type: "clock_in", occurred_at: "" }, { event_type: "clock_out", occurred_at: "" }] : []); }} /> Proponer jornada de un día sin sesión original</label>
          {noOriginal ? <><label className="block text-xs font-semibold text-slate-700">Fecha laboral<input aria-label="Fecha laboral propuesta" type="date" value={workDate} onChange={(event) => void loadDateContext(event.target.value)} className={`${field} sm:max-w-xs`} /></label>{timezoneSource && timezoneSource !== "historical_assignment" ? <p role="status" className="text-xs leading-5 text-amber-950">La zona horaria vigente de la sucursal ({timezone}) no está verificada históricamente para esta fecha.</p> : null}</> : null}
        </div> : null}
        {employeeId && (sessionId || noOriginal) && formTimezone ? <div className="space-y-3 rounded-xl bg-slate-50 p-3 sm:p-4">
          <h3 id="supervisor-corrections-proposal-heading" className="text-sm font-bold text-slate-900">Propuesta para {employeeSelected ? `${employeeSelected.first_name} ${employeeSelected.last_name}` : "el empleado"}</h3>
          <p className="text-xs leading-5 text-slate-600">Autoría: Supervisor. Zona laboral: {formTimezone}. La propuesta no registra aceptaciones y no cambia el resultado laboral vigente.</p>
          <AttendanceCorrectionEventsEditor events={events} onChange={(next) => { setEvents(next); setRequestId(""); }} idPrefix={`supervisor-${employeeId}`} resetKey={`${sessionId}:${workDate}:${formTimezone}`} timeZone={formTimezone} workDate={formDate} scenario={noOriginal ? "no_recorded_day" : scenario} onScenarioChange={() => {}} originalEvents={originalEvents} originalBreaks={selectedSession?.applied_resolution_id ? (selectedSession.effective_breaks ?? []) : originalBreaks} previousWorkMinutes={selectedSession?.effective_work_minutes ?? null} previousPresenceMinutes={selectedSession?.presence_minutes ?? null} scheduledMinutes={selectedSession?.scheduled_minutes ?? null} allowNoRecord={noOriginal} showScenario={false} />
          <label className="block text-xs font-semibold text-slate-700">Motivo obligatorio<textarea aria-label="Motivo de propuesta del Supervisor" minLength={5} maxLength={2000} value={reason} onChange={(event) => { setReason(event.target.value); setRequestId(""); }} className="mt-1 min-h-20 w-full rounded-xl border border-slate-300 bg-white p-3 text-sm" /></label>
          <button type="button" disabled={busy || loading || reason.trim().length < 5 || events.length < 2 || !events.every((item) => item.occurred_at && !Number.isNaN(Date.parse(item.occurred_at)))} onClick={() => void submit()} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-[#14264a] px-4 text-sm font-semibold text-white disabled:opacity-50">{busy ? "Enviando…" : <><Send size={15} />Proponer corrección</>}</button>
        </div> : null}
        <div className="space-y-2" aria-label="Estados de correcciones" aria-live="polite"><h3 className="text-sm font-bold text-slate-900">Solicitudes en sucursales autorizadas</h3>{loading ? <p className="text-sm text-slate-500">Consultando estados…</p> : !payload?.items.length ? <p className="rounded-xl border border-dashed border-slate-300 p-4 text-sm text-slate-500">No hay solicitudes en el alcance seleccionado.</p> : payload.items.map((item) => <article key={item.id} className="rounded-xl border border-slate-200 p-3"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="text-sm font-semibold text-slate-900">{item.employeeNumber} · {item.employeeName}</p><p className="mt-1 text-xs text-slate-500">{item.branchName} · {item.workDate} · versión {item.proposalVersion}</p></div><span className={`rounded-full px-2.5 py-1 text-xs font-semibold ${item.applied ? "bg-emerald-50 text-emerald-800" : item.disputed ? "bg-amber-50 text-amber-900" : item.superseded ? "bg-slate-200 text-slate-800" : "bg-slate-100 text-slate-700"}`}>{item.applied ? "Aplicada" : item.disputed ? "En disputa" : item.superseded ? "Sustituida" : item.status === "rejected" || item.ownerDecision === "rejected" || item.employeeDecision === "rejected" ? "Rechazada" : "Pendiente"}</span></div><p className="mt-2 text-xs leading-5 text-slate-600">{statusText(item)} · Proponente: {item.proposerParty === "supervisor" ? "Supervisor" : item.proposerParty === "owner" ? "Persona propietaria" : "Persona empleada"}</p><p className="mt-1 text-[11px] text-slate-500">Impacto calculado por el servidor: {item.impactClassification ?? "No disponible"}. La lectura de esta lista no es aceptación ni consentimiento.</p></article>)}</div>
      </div>
    </details>
  </section>;
}

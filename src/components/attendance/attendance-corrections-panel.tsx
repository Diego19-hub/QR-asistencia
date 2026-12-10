"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, LoaderCircle, Plus, RefreshCw, ShieldAlert } from "lucide-react";
import { formatInTimeZone } from "@/lib/datetime";
import { AttendanceCorrectionEventsEditor, type CorrectionEvent, type CorrectionScenario } from "@/components/attendance/attendance-correction-events-editor";
import { AttendanceCorrectionAgreementView } from "@/components/attendance/attendance-correction-agreement-view";
import { mergeCorrectionBreaks } from "@/lib/attendance/correction-local-time";
import { isCurrentAgreementSnapshot } from "@/lib/attendance/notification-presentation";
import type { CorrectionScheduleReference } from "@/lib/attendance/correction-preparation";

type Branch = { id: string; name: string; timezone: string };
type SessionOption = { session_id: string; employee_id: string; branchId: string; local_work_date: string; timezone: string; branchTimezone: string; branchName: string; employee: { name: string } };
type Detail = {
  adjustmentId: string; reviewStatus: string; correctionApplied: false; reason: string; proposedEvents: Array<{ event_type: string; occurred_at: string }> | null; proposalDetailsAvailable: boolean;
  impactClassification: string; impactReasons: string[]; impactRulesVersion: string; requestedAt: string;
  evidence: { request_status_at_dispute?: string; original_values?: { source_evidence?: { events?: Array<Record<string, unknown>>; breaks?: Array<Record<string, unknown>> }; session?: Record<string, unknown>; events?: Array<Record<string, unknown>>; breaks?: Array<Record<string, unknown>>; totals?: Record<string, unknown> }; proposed_events?: unknown };
  dispute: null | { id: string; status: string; createdAt: string };
  statements: Array<{ id: string; kind: string; statement: string; createdAt: string }>;
};
type Item = {
  id: string; session_id: string; source_kind?: "recorded_session" | "no_original_session"; status: string; impact_classification: string; impact_reasons: string[]; created_at: string;
  proposal_version: number; proposal_hash: string; proposer_party: "employee" | "owner" | "supervisor" | "unsupported";
  based_on_resolution_id: string | null;
  responses: Array<{ party: "employee" | "owner"; decision: "accepted" | "rejected"; reason: string | null; created_at: string }>;
  resolution: null | { id: string; resolution_version: number; applied_at: string; impact_classification: string };
  superseded?: boolean;
  reviewed_at: string | null; review_note: string | null; employee: { id: string; name: string; number: string }; session: { local_work_date: string; branch_id: string; timezone: string; origin_kind?: string; correction_evidence_summary?: string | null };
  detail: Detail | null;
};
type ListPayload = { items: Item[]; page: number; pageSize: number; total: number; pages: number; error?: { message?: string } };
type SessionBreak = { started_at: string; ended_at: string | null; counts_as_work: boolean; is_incomplete?: boolean };
type SessionDetail = { session?: { local_work_date: string; timezone: string; status: string }; totals?: { effective_work_minutes: number | null; presence_minutes: number | null; scheduled_minutes: number | null; effective_events: CorrectionEvent[]; effective_breaks: SessionBreak[] }; events: Array<{ event_type: string; occurred_at: string }>; breaks?: SessionBreak[]; effectiveEvents?: CorrectionEvent[]; effectiveBreaks?: SessionBreak[]; error?: { message?: string } };
type Props = { companyId: string; branches: Branch[]; sessions: SessionOption[] };

const field = "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 shadow-sm focus:border-blue-600 focus:outline-none focus:ring-2 focus:ring-blue-100";
const impactLabels: Record<string, string> = { favorable: "Favorable", neutral: "Neutral", perjudicial: "Perjudicial", indeterminada: "Indeterminada" };
const statusLabels: Record<string, string> = { pending: "Pendiente de revisión", approved: "Revisión favorable · no aplicada", rejected: "Revisión desfavorable · no aplicada", voided: "Anulada" };
const eventLabels: Record<string, string> = { clock_in: "Entrada", break_start: "Inicio de descanso", break_end: "Fin de descanso", clock_out: "Salida" };
const safeImpact = (value: string) => impactLabels[value] ?? "Indeterminada";
function when(value: string) { return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }

export function AttendanceCorrectionsPanel({ companyId, branches, sessions }: Props) {
  const searchParams = useSearchParams();
  const notificationAdjustment = searchParams.get("notificationAdjustment");
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState("all");
  const [impact, setImpact] = useState("all");
  const [branchId, setBranchId] = useState("");
  const [employeeId, setEmployeeId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [payload, setPayload] = useState<ListPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [selectedSession, setSelectedSession] = useState("");
  const [counterSessionOption, setCounterSessionOption] = useState<SessionOption | null>(null);
  const [sourceKind, setSourceKind] = useState<"recorded_session" | "no_original_session">("recorded_session");
  const [scenario, setScenario] = useState<CorrectionScenario>("correct_clock_in_out");
  const [noSourceEmployee, setNoSourceEmployee] = useState("");
  const [noSourceBranch, setNoSourceBranch] = useState("");
  const [noSourceDate, setNoSourceDate] = useState("");
  const [noSourceTimezone, setNoSourceTimezone] = useState("");
  const [noSourceTimezoneSource, setNoSourceTimezoneSource] = useState("");
  const [noSourceScheduleReference, setNoSourceScheduleReference] = useState<CorrectionScheduleReference | null>(null);
  const [noSourceContextLoading, setNoSourceContextLoading] = useState(false);
  const [noSourceContextError, setNoSourceContextError] = useState("");
  const noSourceContextRequest = useRef(0);
  const proposalPanel = useRef<HTMLDetailsElement>(null);
  const [evidenceSummary, setEvidenceSummary] = useState("");
  const [reason, setReason] = useState("");
  const [proposal, setProposal] = useState<CorrectionEvent[]>([]);
  const [proposalOriginalEvents, setProposalOriginalEvents] = useState<CorrectionEvent[]>([]);
  const [proposalOriginalBreaks, setProposalOriginalBreaks] = useState<SessionBreak[]>([]);
  const [proposalSessionTimezone, setProposalSessionTimezone] = useState("");
  const [proposalSessionDate, setProposalSessionDate] = useState("");
  const [proposalPreviousWorkMinutes, setProposalPreviousWorkMinutes] = useState<number | null>(null);
  const [proposalPreviousPresenceMinutes, setProposalPreviousPresenceMinutes] = useState<number | null>(null);
  const [proposalScheduledMinutes, setProposalScheduledMinutes] = useState<number | null>(null);
  const [proposalUnconfirmed, setProposalUnconfirmed] = useState(false);
  const [proposalRequestId, setProposalRequestId] = useState("");
  const [proposalBusy, setProposalBusy] = useState(false);
  const [proposalReloadKey, setProposalReloadKey] = useState(0);
  const [proposalError, setProposalError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewingId, setReviewingId] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const listCompanyId = notificationAdjustment ? searchParams.get("companyId") || companyId : companyId;
  const selectedSessionOption = sessions.find((item) => item.session_id === selectedSession)
    ?? (counterSessionOption?.session_id === selectedSession ? counterSessionOption : undefined);
  const proposalTimezone = sourceKind === "no_original_session"
    ? noSourceTimezone || branches.find((branch) => branch.id === noSourceBranch)?.timezone || "America/Mexico_City"
    : proposalSessionTimezone || selectedSessionOption?.timezone || selectedSessionOption?.branchTimezone || "America/Mexico_City";
  const proposalWorkDate = sourceKind === "no_original_session" ? noSourceDate : proposalSessionDate || selectedSessionOption?.local_work_date || "";
  const proposalComplete = proposal.length > 0 && proposal.every((item) => /(?:Z|[+-]\d{2}:\d{2})$/.test(item.occurred_at) && !Number.isNaN(Date.parse(item.occurred_at)));
  const scheduleReferenceParams = new URLSearchParams({ companyId, workDate: proposalWorkDate });
  if (sourceKind === "no_original_session") {
    if (noSourceEmployee) scheduleReferenceParams.set("employeeId", noSourceEmployee);
    if (noSourceBranch) scheduleReferenceParams.set("branchId", noSourceBranch);
  } else if (selectedSessionOption) {
    scheduleReferenceParams.set("employeeId", selectedSessionOption.employee_id);
    scheduleReferenceParams.set("branchId", selectedSessionOption.branchId);
  }
  const scheduleReferenceUrl = proposalWorkDate && scheduleReferenceParams.has("employeeId")
    ? sourceKind === "recorded_session" || scheduleReferenceParams.has("branchId") ? `/api/attendance/adjustments/context?${scheduleReferenceParams}` : "" : "";

  async function loadNoSourceContext(employee: string, branch: string, date: string) {
    const request = ++noSourceContextRequest.current;
    if (!employee || !branch || !date) { setNoSourceContextLoading(false); setNoSourceContextError(""); setNoSourceTimezone(""); setNoSourceTimezoneSource(""); setNoSourceScheduleReference(null); return; }
    setNoSourceContextLoading(true); setNoSourceContextError(""); setNoSourceScheduleReference(null);
    const params = new URLSearchParams({ companyId, employeeId: employee, branchId: branch, workDate: date });
    try {
      const response = await fetch(`/api/attendance/adjustments/context?${params}`, { cache: "no-store" });
      const body = await response.json() as { timezone?: string; timezoneSource?: string; scheduleReference?: CorrectionScheduleReference | null; error?: { message?: string } };
      if (!response.ok || !body.timezone) throw new Error(body.error?.message ?? "No fue posible determinar la zona horaria laboral.");
      if (request === noSourceContextRequest.current) { setNoSourceTimezone(body.timezone); setNoSourceTimezoneSource(body.timezoneSource ?? ""); setNoSourceScheduleReference(body.scheduleReference ?? null); }
    } catch (cause) {
      if (request === noSourceContextRequest.current) setNoSourceContextError(cause instanceof Error ? cause.message : "No fue posible determinar la zona horaria laboral.");
    } finally {
      if (request === noSourceContextRequest.current) setNoSourceContextLoading(false);
    }
  }

  const query = useMemo(() => {
    const params = new URLSearchParams({ companyId: listCompanyId, page: String(page), pageSize: "20", status, impact });
    if (notificationAdjustment) params.set("adjustmentId", notificationAdjustment);
    if (branchId) params.set("branchId", branchId);
    if (employeeId) params.set("employeeId", employeeId);
    if (from) params.set("from", from);
    if (to) params.set("to", to);
    return `/api/attendance/adjustments?${params}`;
  }, [branchId, employeeId, from, impact, listCompanyId, notificationAdjustment, page, status, to]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setError("");
      void fetch(query, { cache: "no-store", signal: controller.signal }).then(async (response) => {
        const body = await response.json() as ListPayload;
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar las solicitudes.");
        if (!controller.signal.aborted) setPayload(body);
      }).catch((reasonValue: unknown) => {
        if (!controller.signal.aborted) setError(reasonValue instanceof Error ? reasonValue.message : "No fue posible cargar las solicitudes.");
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query, refresh]);

  useEffect(() => {
    if (!selectedSession) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setProposalBusy(true); setProposalError(""); setProposal([]); setProposalOriginalEvents([]); setProposalOriginalBreaks([]);
      void fetch(`/api/attendance/${encodeURIComponent(selectedSession)}?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const body = await response.json() as SessionDetail;
          if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar la evidencia de la jornada.");
          const originalEvents = (body.events ?? []).map(({ event_type, occurred_at }) => ({ event_type: event_type as CorrectionEvent["event_type"], occurred_at }));
          const events = body.totals?.effective_events ?? body.effectiveEvents ?? originalEvents;
          const effectiveBreaks = body.totals?.effective_breaks ?? body.effectiveBreaks ?? body.breaks ?? [];
          if (!controller.signal.aborted) {
            const prepared = mergeCorrectionBreaks(events, effectiveBreaks);
            const missingClockIn = !prepared.some((item) => item.event_type === "clock_in");
            const missingClockOut = !prepared.some((item) => item.event_type === "clock_out");
            if (missingClockIn) prepared.unshift({ event_type: "clock_in", occurred_at: "" });
            if (missingClockOut) prepared.push({ event_type: "clock_out", occurred_at: "" });
            setScenario(missingClockIn ? "forgot_clock_in" : missingClockOut ? "forgot_clock_out" : "correct_clock_in_out");
            setProposal(prepared); setProposalOriginalEvents(originalEvents); setProposalOriginalBreaks(body.breaks ?? []);
            setProposalSessionTimezone(body.session?.timezone ?? sessions.find((item) => item.session_id === selectedSession)?.timezone ?? "");
            setProposalSessionDate(body.session?.local_work_date ?? sessions.find((item) => item.session_id === selectedSession)?.local_work_date ?? "");
            setProposalPreviousWorkMinutes(body.totals?.effective_work_minutes ?? null);
            setProposalPreviousPresenceMinutes(body.totals?.presence_minutes ?? null);
            setProposalScheduledMinutes(body.totals?.scheduled_minutes ?? null);
            setProposalUnconfirmed(body.session?.status !== "closed");
          }
        }).catch((reasonValue: unknown) => {
          if (!controller.signal.aborted) setProposalError(reasonValue instanceof Error ? reasonValue.message : "No fue posible consultar la evidencia.");
        }).finally(() => { if (!controller.signal.aborted) setProposalBusy(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [companyId, selectedSession, sessions, proposalReloadKey]);

  async function createAdjustment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNotice(""); setProposalError("");
    if (sourceKind === "recorded_session" && !proposalComplete) { setProposalError("Completa fechas y horas válidas para cada movimiento propuesto."); return; }
    if (sourceKind === "no_original_session" && (!noSourceEmployee || !noSourceBranch || !noSourceDate || proposal.length < 2 || proposal.length > 20 || !proposalComplete || noSourceContextLoading || noSourceContextError)) { setProposalError("Selecciona empleado, sucursal, fecha laboral y completa los movimientos propuestos."); return; }
    if (proposal.length > 512 || !proposal.every((item) => /(?:Z|[+-]\d{2}:\d{2})$/.test(item.occurred_at) && !Number.isNaN(Date.parse(item.occurred_at)))) {
      setProposalError("Completa la fecha y hora de cada movimiento propuesto."); return;
    }
    if (!window.confirm("¿Enviar esta propuesta para revisión? Los registros originales permanecerán intactos y la propuesta no se aplicará sin el acuerdo laboral correspondiente.")) return;
    const requestId = proposalRequestId || crypto.randomUUID();
    setProposalRequestId(requestId);
    const response = await fetch(`/api/attendance/adjustments?companyId=${encodeURIComponent(companyId)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sourceKind === "no_original_session"
        ? { requestId, sourceKind, employeeId: noSourceEmployee, branchId: noSourceBranch, workDate: noSourceDate, evidenceSummary: evidenceSummary || null, reason, proposedEvents: proposal.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })) }
        : { requestId, sessionId: selectedSession, reason, proposedEvents: proposal.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })) }),
    });
    const body = await response.json() as { item?: { impact_classification: string }; error?: { message?: string } };
    if (!response.ok) { setProposalError(body.error?.message ?? "No fue posible crear la solicitud."); return; }
    setNotice(`Solicitud creada. Clasificación del servidor: ${safeImpact(body.item?.impact_classification ?? "indeterminada")}. La corrección no se ha aplicado.`);
    setSelectedSession(""); setReason(""); setProposal([]); setProposalRequestId(""); setNoSourceEmployee(""); setNoSourceDate(""); setEvidenceSummary(""); setPage(1); setRefresh((value) => value + 1);
  }

  async function respond(item: Item, decision: "accepted" | "rejected") {
    setReviewingId(item.id); setError(""); setNotice("");
    try {
      const latestResponse = await fetch(`/api/attendance/adjustments?companyId=${encodeURIComponent(listCompanyId)}&adjustmentId=${encodeURIComponent(item.id)}&page=1&pageSize=1`, { cache: "no-store" });
      const latestBody = await latestResponse.json() as ListPayload;
      const latest = latestBody.items?.[0];
      const current = latest ? isCurrentAgreementSnapshot({ actualVersion: latest.proposal_version, actualHash: latest.proposal_hash,
        expectedVersion: item.proposal_version, expectedHash: item.proposal_hash, superseded: Boolean(latest.superseded),
        applied: Boolean(latest.resolution), disputed: Boolean(latest.detail?.dispute), responses: latest.responses, viewer: "owner" }) : false;
      if (!latestResponse.ok || !latest || !current) {
        setError("La propuesta cambió o ya no admite respuesta. Se actualizó el estado; revisa la versión vigente.");
        setRefresh((value) => value + 1); setReviewingId(""); return;
      }
    } catch {
      setError("No fue posible actualizar el estado de la propuesta. No se envió ninguna respuesta.");
      setReviewingId(""); return;
    }
    const rejectionReason = decision === "rejected" ? window.prompt("Explica el motivo del rechazo (mínimo 5 caracteres):")?.trim() : null;
    if (decision === "rejected" && (!rejectionReason || rejectionReason.length < 5)) { setReviewingId(""); return; }
    const prompt = decision === "accepted"
      ? "¿Aceptar expresamente esta versión de la propuesta? Si la otra parte ya aceptó, podrá generar una nueva proyección laboral."
      : "¿Registrar el rechazo motivado de esta versión? Para proponer cambios será necesaria una nueva solicitud.";
    if (!window.confirm(prompt)) { setReviewingId(""); return; }
    const response = await fetch(`/api/attendance/adjustments/${encodeURIComponent(item.id)}/agreement`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ proposalVersion: item.proposal_version, proposalHash: item.proposal_hash, decision, reason: rejectionReason, idempotencyKey: crypto.randomUUID() }),
    });
    const body = await response.json() as { applied?: boolean; resolutionId?: string | null; error?: { message?: string } };
    setReviewingId("");
    if (!response.ok) { setError(body.error?.message ?? "No fue posible registrar el acuerdo."); return; }
    setNotice(body.applied ? `Acuerdo aplicado como resolución versionada ${body.resolutionId ?? ""}. Los movimientos originales permanecen inmutables.`
      : decision === "rejected" ? "Rechazo motivado registrado. La propuesta no se aplicó." : "Aceptación expresa registrada. Sigue pendiente la respuesta requerida o el control de activación; no se aplicó ningún cambio laboral.");
    setRefresh((value) => value + 1);
  }

  function prepareAnother(item: Item) {
    if (item.source_kind !== "recorded_session") return;
    if ((reason.trim() || proposal.some((event) => event.occurred_at)) && !window.confirm("Abrir esta jornada reemplazará el borrador actual del formulario. ¿Continuar?")) return;
    const branch = branches.find((entry) => entry.id === item.session.branch_id);
    setCounterSessionOption({ session_id: item.session_id, employee_id: item.employee.id, branchId: item.session.branch_id, local_work_date: item.session.local_work_date, timezone: item.session.timezone, branchTimezone: branch?.timezone ?? item.session.timezone, branchName: branch?.name ?? "Sucursal autorizada", employee: { name: item.employee.name } });
    setSourceKind("recorded_session"); setSelectedSession(item.session_id); setScenario("correct_clock_in_out");
    setProposalRequestId(""); setReason(""); setProposalError("");
    setProposalReloadKey((value) => value + 1);
    proposalPanel.current?.setAttribute("open", "");
    proposalPanel.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  async function review(item: Item, approve: boolean) {
    setReviewingId(item.id); setError(""); setNotice("");
    const response = await fetch(`/api/attendance/adjustments/${encodeURIComponent(item.id)}/review?companyId=${encodeURIComponent(companyId)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ approve, note: reviewNote }),
    });
    const body = await response.json() as { error?: { message?: string } };
    setReviewingId("");
    if (!response.ok) { setError(body.error?.message ?? "No fue posible registrar la revisión."); return; }
    setReviewNote(""); setNotice(`Revisión registrada: ${approve ? "favorable" : "desfavorable"}. No se modificó ni aplicó el resultado laboral.`); setRefresh((value) => value + 1);
  }

  return <section aria-labelledby="attendance-corrections-title" className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-bold uppercase tracking-[.14em] text-blue-700">Solo lectura de evidencia original</p><h2 id="attendance-corrections-title" className="mt-1 text-lg font-bold text-slate-950">Correcciones y disputas</h2><p className="mt-1 text-xs text-slate-600">Una revisión administrativa nunca aplica una propuesta ni cierra una disputa.</p></div><button type="button" onClick={() => setRefresh((value) => value + 1)} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold" aria-label="Actualizar solicitudes"><RefreshCw size={14} />Actualizar</button></header>
    {notice ? <p role="status" className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">{notice}</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">{error}</p> : null}
    <details ref={proposalPanel} className="group rounded-2xl border border-blue-200 bg-blue-50/40 p-4 open:bg-blue-50/70 sm:p-5">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 text-sm font-semibold text-blue-950 marker:hidden"><span className="flex items-center gap-2"><Plus size={17} />Preparar propuesta desde una jornada</span><span className="text-xs font-medium text-blue-800">Abrir o cerrar</span></summary>
      <form onSubmit={createAdjustment} className="mt-4 grid gap-3 lg:grid-cols-2">
        {sourceKind === "recorded_session" ? <><label className="text-xs font-semibold text-slate-700">Jornada autorizada<select required value={selectedSession} onChange={(event) => { setCounterSessionOption(null); setSelectedSession(event.target.value); setProposalRequestId(""); setProposalOriginalEvents([]); setProposalOriginalBreaks([]); setProposalPreviousWorkMinutes(null); setProposalPreviousPresenceMinutes(null); setProposalScheduledMinutes(null); }} className={`${field} mt-1`}><option value="">Selecciona una jornada visible</option>{sessions.map((item) => <option key={item.session_id} value={item.session_id}>{item.local_work_date} · {item.employee.name} · {item.branchName}</option>)}{counterSessionOption && !sessions.some((item) => item.session_id === counterSessionOption.session_id) ? <option value={counterSessionOption.session_id}>{counterSessionOption.local_work_date} · {counterSessionOption.employee.name} · {counterSessionOption.branchName}</option> : null}</select><span className="mt-1 block font-normal text-slate-500">Se usa solo una jornada del alcance actual. Los datos laborales se vuelven a validar al guardar.</span></label>{selectedSessionOption ? <section aria-label="Jornada seleccionada" className="rounded-xl border border-slate-200 bg-white p-3 text-xs sm:p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-bold text-slate-900">{selectedSessionOption.employee.name}</h3><p className="mt-1 text-slate-600">{selectedSessionOption.employee_id} · {selectedSessionOption.local_work_date} · {selectedSessionOption.branchName}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 font-semibold text-slate-700">{proposalBusy ? "Cargando evidencia" : "Jornada seleccionada"}</span></div><p className="mt-3 border-t border-slate-100 pt-3 font-semibold text-slate-700">Movimientos originales conservados</p>{proposalOriginalEvents.length ? <ol className="mt-2 grid gap-1 sm:grid-cols-2">{proposalOriginalEvents.map((item,index)=><li key={`${item.event_type}-${index}`} className="text-slate-600">{eventLabels[item.event_type] ?? "Movimiento"} · {formatInTimeZone(item.occurred_at, selectedSessionOption.timezone)}</li>)}</ol> : <p className="mt-1 text-slate-500">{proposalBusy ? "Consultando registros…" : "No hay movimientos originales disponibles."}</p>}</section> : null}</> : <>
          <label className="text-xs font-semibold text-slate-700">Sucursal autorizada<select required value={noSourceBranch} onChange={(event) => { const branch = event.target.value; setNoSourceBranch(branch); setNoSourceEmployee(""); setProposalRequestId(""); void loadNoSourceContext("", branch, noSourceDate); }} className={`${field} mt-1`}><option value="">Selecciona sucursal</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
          <EmployeeAdjustmentFilter companyId={companyId} branchId={noSourceBranch} selectedEmployeeId={noSourceEmployee} idSuffix="new-case" onSelect={(id) => { setNoSourceEmployee(id); setProposalRequestId(""); void loadNoSourceContext(id, noSourceBranch, noSourceDate); }} />
          <label className="text-xs font-semibold text-slate-700">Fecha laboral<input required type="date" value={noSourceDate} onChange={(event) => { const date = event.target.value; setNoSourceDate(date); setProposalRequestId(""); void loadNoSourceContext(noSourceEmployee, noSourceBranch, date); }} className={`${field} mt-1`} /></label>
          {noSourceContextLoading ? <p role="status" className="text-xs text-slate-600">Consultando asignación y zona horaria laboral…</p> : null}
          {noSourceContextError ? <p role="alert" className="text-xs text-rose-700">{noSourceContextError}</p> : null}
          {!noSourceContextLoading && !noSourceContextError && noSourceTimezoneSource && noSourceTimezoneSource !== "historical_assignment" ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-950">No hay zona histórica verificable para esta fecha. Se interpreta con la zona actual de la sucursal ({noSourceTimezone}).</p> : null}
          <label className="text-xs font-semibold text-slate-700">Evidencia disponible (opcional)<textarea maxLength={2000} value={evidenceSummary} onChange={(event) => { setEvidenceSummary(event.target.value); setProposalRequestId(""); }} className="mt-1 min-h-20 w-full rounded-lg border border-slate-200 p-3 text-xs" placeholder="Describe referencias disponibles. No se fabricarán eventos de escaneo." /></label>
          <p className="text-xs text-amber-900 lg:col-span-2">No existe sesión ni movimiento original. La propuesta quedará identificada como jornada declarada sin evidencia de escaneo y no afectará cálculos hasta el acuerdo expreso de ambas partes.</p>
        </>}
        <label className="text-xs font-semibold text-slate-700">Motivo obligatorio<textarea required minLength={5} maxLength={2000} value={reason} onChange={(event) => { setReason(event.target.value); setProposalRequestId(""); }} className="mt-1 min-h-24 w-full rounded-lg border border-slate-200 p-3 text-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" /></label>
        <div className="lg:col-span-2"><AttendanceCorrectionEventsEditor events={proposal} onChange={(events) => { setProposal(events); setProposalRequestId(""); }} idPrefix="admin-adjustment" resetKey={`${scenario}:${selectedSession}:${proposalWorkDate}`} timeZone={proposalTimezone} workDate={proposalWorkDate} scenario={scenario} onScenarioChange={(next) => { setScenario(next); setSourceKind(next === "no_recorded_day" ? "no_original_session" : "recorded_session"); setProposalRequestId(""); if (next === "no_recorded_day") { setSelectedSession(""); setProposalOriginalEvents([]); setProposalOriginalBreaks([]); setProposalSessionTimezone(""); setProposalSessionDate(""); setProposalPreviousWorkMinutes(null); setProposalPreviousPresenceMinutes(null); setProposalScheduledMinutes(null); setProposal([{ event_type: "clock_in", occurred_at: "" }, { event_type: "clock_out", occurred_at: "" }]); } else if (scenario === "no_recorded_day") { setProposal([]); setSelectedSession(""); } }} originalEvents={proposalOriginalEvents} originalBreaks={proposalOriginalBreaks} previousWorkMinutes={proposalPreviousWorkMinutes} previousPresenceMinutes={proposalPreviousPresenceMinutes} previousUnconfirmed={proposalUnconfirmed} scheduledMinutes={proposalScheduledMinutes} disabled={(sourceKind === "recorded_session" && !selectedSession) || proposalBusy || (sourceKind === "no_original_session" && (noSourceContextLoading || Boolean(noSourceContextError)))} allowNoRecord scheduleReferenceUrl={scheduleReferenceUrl} scheduleReferenceData={sourceKind === "no_original_session" ? noSourceScheduleReference : undefined} enablePreparationModes /></div>
        {proposalBusy ? <p role="status" className="text-xs text-slate-600"><LoaderCircle className="mr-1 inline animate-spin" size={14} />Cargando evidencia original…</p> : null}
        {proposalError ? <p role="alert" className="text-xs text-rose-700 lg:col-span-2">{proposalError}</p> : null}
        <div className="flex flex-col-reverse gap-2 border-t border-slate-200 pt-3 sm:flex-row sm:justify-end lg:col-span-2"><button type="button" onClick={(event) => { const details=event.currentTarget.closest("details"); if (details) details.open=false; }} className="min-h-11 rounded-xl border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700">Cerrar panel</button><button type="submit" disabled={(sourceKind === "recorded_session" ? !selectedSession : !noSourceEmployee || !noSourceBranch || !noSourceDate || noSourceContextLoading || Boolean(noSourceContextError)) || proposalBusy || !proposalComplete} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-[#14264a] px-5 text-sm font-semibold text-white shadow-sm hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50">{proposalBusy ? "Cargando jornada…" : "Revisar y enviar propuesta"}</button></div>
      </form>
    </details>

    <form onSubmit={(event) => { event.preventDefault(); setPage(1); setRefresh((value) => value + 1); }} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <EmployeeAdjustmentFilter companyId={companyId} branchId={branchId} selectedEmployeeId={employeeId} onSelect={(id) => { setEmployeeId(id); setPage(1); }} />
      <label className="text-xs font-semibold text-slate-700">Sucursal<select aria-label="Filtrar solicitudes por sucursal" value={branchId} onChange={(event) => { setBranchId(event.target.value); setEmployeeId(""); setPage(1); }} className={field}><option value="">Todas</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-700">Desde<input aria-label="Desde fecha de solicitud" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} className={field} /></label>
      <label className="text-xs font-semibold text-slate-700">Hasta<input aria-label="Hasta fecha de solicitud" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} className={field} /></label>
      <label className="text-xs font-semibold text-slate-700">Impacto<select aria-label="Filtrar solicitudes por impacto" value={impact} onChange={(event) => { setImpact(event.target.value); setPage(1); }} className={field}><option value="all">Todos</option>{Object.entries(impactLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="text-xs font-semibold text-slate-700">Estado<select aria-label="Filtrar solicitudes por estado" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className={field}><option value="all">Todos</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </form>
    {loading ? <p role="status" aria-busy="true" className="py-6 text-center text-sm text-slate-500"><LoaderCircle className="mr-2 inline animate-spin" size={16} />Cargando solicitudes…</p> : error ? null : !payload?.items.length ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No hay solicitudes en este alcance y con estos filtros.</p> : <div className="space-y-3">
      {payload.items.map((item) => <article key={item.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-base font-bold text-slate-950">{item.employee.name} · {item.employee.number}</h3><p className="mt-1 text-sm text-slate-700">Jornada {item.session.local_work_date} · Solicitud {when(item.created_at)}</p>{item.source_kind === "no_original_session" ? <p className="mt-1 text-sm font-semibold text-amber-950">Jornada declarada mediante corrección · no existen movimientos originales de QR</p> : null}</div><div className="flex flex-wrap gap-2"><span className="rounded-full border border-blue-200 bg-blue-50 px-2.5 py-1 text-xs font-semibold text-blue-950">{statusLabels[item.status] ?? item.status}</span><span className="rounded-full border border-slate-300 bg-white px-2.5 py-1 text-xs font-semibold text-slate-800">Impacto: {safeImpact(item.impact_classification)}</span></div></div>
        {item.detail ? <AttendanceCorrectionAgreementView viewer="owner" proposer={item.proposer_party} version={item.proposal_version} responses={item.responses} applied={Boolean(item.resolution)} superseded={item.superseded} disputed={Boolean(item.detail.dispute)} originalEvents={asEvents(item.detail.evidence.original_values?.source_evidence?.events ?? item.detail.evidence.original_values?.events ?? [])} originalBreaks={asBreaks(item.detail.evidence.original_values?.source_evidence?.breaks ?? item.detail.evidence.original_values?.breaks ?? [])} currentEvents={item.based_on_resolution_id ? asEvents(item.detail.evidence.original_values?.events ?? []) : null} currentBreaks={item.based_on_resolution_id ? asBreaks(item.detail.evidence.original_values?.breaks ?? []) : null} proposedEvents={(item.detail.proposedEvents ?? []).map((entry) => ({ event_type: entry.event_type, occurred_at: entry.occurred_at }))} proposalAvailable={item.detail.proposalDetailsAvailable} employee={`${item.employee.name} · ${item.employee.number}`} workDate={item.session.local_work_date} branch={branches.find((branch) => branch.id === item.session.branch_id)?.name ?? "Sucursal autorizada"} author={item.proposer_party === "owner" ? "Owner" : item.proposer_party === "employee" ? "Empleado" : item.proposer_party === "supervisor" ? "Supervisor" : "No disponible"} reason={item.detail.reason} onAccept={() => void respond(item, "accepted")} onReject={() => void respond(item, "rejected")} onProposeAnother={item.source_kind === "recorded_session" ? () => prepareAnother(item) : undefined} busy={reviewingId === item.id} /> : null}
        {!item.detail ? <div className="mt-3 rounded-lg bg-slate-50 p-3 text-xs text-slate-600">No fue posible cargar la comparación autorizada de esta versión.</div> : null}
        <ol aria-label="Historial cronológico de actuaciones" className="mt-3 space-y-2 border-l-2 border-slate-200 pl-3 text-xs"><li><time>{when(item.created_at)}</time> · Solicitud presentada.</li>{item.reviewed_at ? <li><time>{when(item.reviewed_at)}</time> · Revisión {item.status === "approved" ? "favorable" : "desfavorable"}{item.review_note ? `: ${item.review_note}` : ""}. No aplicada.</li> : null}{item.detail?.dispute ? <><li><time>{when(item.detail.dispute.createdAt)}</time> · El trabajador abrió una disputa. Estado: abierta.</li>{item.detail.statements.map((statement) => <li key={statement.id}><time>{when(statement.createdAt)}</time> · {statement.kind === "initial" ? "Inconformidad" : "Aclaración"}: {statement.statement}</li>)}</> : null}</ol>
        {item.detail?.dispute ? <p className="mt-2 inline-flex items-center gap-2 text-[11px] font-semibold text-amber-900"><ShieldAlert size={14} />Disputa abierta · no puede cerrarse desde esta interfaz.</p> : null}
        {item.resolution ? <p className="mt-2 text-xs text-emerald-900">Aplicada {when(item.resolution.applied_at)} · resolución v{item.resolution.resolution_version}. Los eventos originales se conservan.</p> : null}
        {item.status === "pending" ? <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-end"><label className="flex-1 text-xs font-semibold text-slate-700">Nota de revisión administrativa (no aplica)<input value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={1000} className={field} /></label><button type="button" disabled={reviewingId === item.id} onClick={() => void review(item, true)} className="min-h-11 rounded-xl bg-emerald-800 px-4 text-sm font-semibold text-white disabled:opacity-50">Registrar revisión favorable · no aplica</button><button type="button" disabled={reviewingId === item.id} onClick={() => void review(item, false)} className="min-h-11 rounded-xl border border-rose-300 bg-white px-4 text-sm font-semibold text-rose-900 disabled:opacity-50">Registrar revisión desfavorable · no aplica</button>{reviewingId === item.id ? <LoaderCircle className="animate-spin" size={16} aria-label="Guardando respuesta" /> : null}</div> : null}
      </article>)}
      <nav aria-label="Paginación de solicitudes" className="flex items-center justify-between"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40"><ChevronLeft size={15} />Anterior</button><span aria-live="polite" className="text-xs text-slate-500">Página {page} de {payload.pages} · {payload.total} solicitudes</span><button type="button" disabled={page >= payload.pages || loading} onClick={() => setPage((value) => value + 1)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Siguiente<ChevronRight size={15} /></button></nav>
    </div>}
    <p role="note" className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] leading-5 text-slate-600">La aprobación de una solicitud no implica consentimiento ni modifica los registros originales o resultados laborales. La falta de respuesta tampoco implica consentimiento.</p>
  </section>;
}

type EmployeePickerResponse = {
  items: Array<{ id: string; employee_number: string; first_name: string; last_name: string }>;
  pagination: { page: number; pages: number; total: number };
  error?: { message?: string };
};

function EmployeeAdjustmentFilter({ companyId, branchId, selectedEmployeeId, onSelect, idSuffix = "filter" }: {
  companyId: string; branchId: string; selectedEmployeeId: string; onSelect: (id: string) => void; idSuffix?: string;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [result, setResult] = useState<EmployeePickerResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true); setError("");
      const params = new URLSearchParams({ companyId, picker: "true", page: String(page), pageSize: "20", search, active: "all" });
      if (branchId) params.set("branchId", branchId);
      void fetch(`/api/employees?${params}`, { cache: "no-store", signal: controller.signal }).then(async (response) => {
        const body = await response.json() as EmployeePickerResponse;
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible buscar empleados.");
        if (!controller.signal.aborted) setResult(body);
      }).catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : "No fue posible buscar empleados.");
      }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [branchId, companyId, page, search]);

  return <div className="space-y-1 text-[11px] font-semibold text-slate-600">
    <label htmlFor={`adjustment-employee-search-${idSuffix}`}>Empleado</label>
    <input id={`adjustment-employee-search-${idSuffix}`} aria-label="Buscar empleado para filtrar solicitudes" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Buscar por nombre o número" className={field} />
    <select aria-label="Filtrar solicitudes por empleado" value={selectedEmployeeId} onChange={(event) => onSelect(event.target.value)} className={field}>
      <option value="">Todos los empleados</option>
      {(result?.items ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.employee_number} · {employee.first_name} {employee.last_name}</option>)}
      {selectedEmployeeId && !result?.items.some((item) => item.id === selectedEmployeeId) ? <option value={selectedEmployeeId}>Empleado seleccionado</option> : null}
    </select>
    <div className="flex items-center justify-between font-normal text-slate-500"><span role={error ? "alert" : "status"}>{error || (loading ? "Buscando…" : `${result?.pagination.total ?? 0} resultados`)}</span><span className="inline-flex gap-1"><button type="button" aria-label="Página anterior de empleados" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40">Anterior</button><button type="button" aria-label="Página siguiente de empleados" disabled={page >= (result?.pagination.pages ?? 1) || loading} onClick={() => setPage((value) => value + 1)} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40">Siguiente</button></span></div>
  </div>;
}

function asEvents(values: Array<Record<string, unknown>>) { return values.map((value) => ({ event_type: String(value.event_type ?? ""), occurred_at: String(value.occurred_at ?? ""), counts_as_work: value.counts_as_work === true })); }
function asBreaks(values: Array<Record<string, unknown>>) { return values.map((value) => ({ started_at: String(value.started_at ?? ""), ended_at: value.ended_at == null ? null : String(value.ended_at), counts_as_work: value.counts_as_work === true, is_incomplete: value.is_incomplete === true })); }

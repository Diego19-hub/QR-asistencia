"use client";

import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, LoaderCircle, Plus, RefreshCw, ShieldAlert } from "lucide-react";

type Branch = { id: string; name: string };
type SessionOption = { session_id: string; employee_id: string; local_work_date: string; branchName: string; employee: { name: string } };
type Detail = {
  adjustmentId: string; reviewStatus: string; correctionApplied: false; reason: string; proposedEvents: Array<{ event_type: string; occurred_at: string }> | null; proposalDetailsAvailable: boolean;
  impactClassification: string; impactReasons: string[]; impactRulesVersion: string; requestedAt: string;
  evidence: { request_status_at_dispute?: string; original_values?: { session?: Record<string, unknown>; events?: Array<Record<string, unknown>>; breaks?: Array<Record<string, unknown>>; totals?: Record<string, unknown> }; proposed_events?: unknown };
  dispute: null | { id: string; status: string; createdAt: string };
  statements: Array<{ id: string; kind: string; statement: string; createdAt: string }>;
};
type Item = {
  id: string; session_id: string; status: string; impact_classification: string; impact_reasons: string[]; created_at: string;
  reviewed_at: string | null; review_note: string | null; employee: { id: string; name: string; number: string }; session: { local_work_date: string; branch_id: string };
  detail: Detail | null;
};
type ListPayload = { items: Item[]; page: number; pageSize: number; total: number; pages: number; error?: { message?: string } };
type SessionDetail = { events: Array<{ event_type: string; occurred_at: string }>; error?: { message?: string } };
type Props = { companyId: string; branches: Branch[]; sessions: SessionOption[] };

const field = "h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700 focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100";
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
  const [reason, setReason] = useState("");
  const [proposal, setProposal] = useState("[]");
  const [proposalBusy, setProposalBusy] = useState(false);
  const [proposalError, setProposalError] = useState("");
  const [notice, setNotice] = useState("");
  const [reviewingId, setReviewingId] = useState("");
  const [reviewNote, setReviewNote] = useState("");
  const listCompanyId = notificationAdjustment ? searchParams.get("companyId") || companyId : companyId;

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
      setProposalBusy(true); setProposalError(""); setProposal("[]");
      void fetch(`/api/attendance/${encodeURIComponent(selectedSession)}?companyId=${encodeURIComponent(companyId)}`, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const body = await response.json() as SessionDetail;
          if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar la evidencia de la jornada.");
          const events = (body.events ?? []).map(({ event_type, occurred_at }) => ({ event_type, occurred_at }));
          if (!controller.signal.aborted) setProposal(JSON.stringify(events, null, 2));
        }).catch((reasonValue: unknown) => {
          if (!controller.signal.aborted) setProposalError(reasonValue instanceof Error ? reasonValue.message : "No fue posible consultar la evidencia.");
        }).finally(() => { if (!controller.signal.aborted) setProposalBusy(false); });
    }, 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [companyId, selectedSession]);

  async function createAdjustment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setNotice(""); setProposalError("");
    let proposedEvents: unknown;
    try { proposedEvents = JSON.parse(proposal); } catch { setProposalError("La propuesta debe ser JSON válido."); return; }
    if (!Array.isArray(proposedEvents)) { setProposalError("La propuesta debe ser una lista de movimientos."); return; }
    const response = await fetch(`/api/attendance/adjustments?companyId=${encodeURIComponent(companyId)}`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId: selectedSession, reason, proposedEvents }),
    });
    const body = await response.json() as { item?: { impact_classification: string }; error?: { message?: string } };
    if (!response.ok) { setProposalError(body.error?.message ?? "No fue posible crear la solicitud."); return; }
    setNotice(`Solicitud creada. Clasificación del servidor: ${safeImpact(body.item?.impact_classification ?? "indeterminada")}. La corrección no se ha aplicado.`);
    setSelectedSession(""); setReason(""); setProposal("[]"); setPage(1); setRefresh((value) => value + 1);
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
    <details className="rounded-xl border border-blue-100 bg-blue-50/40 p-4">
      <summary className="flex cursor-pointer list-none items-center gap-2 text-sm font-semibold text-blue-950"><Plus size={16} />Crear solicitud de corrección</summary>
      <form onSubmit={createAdjustment} className="mt-4 grid gap-3 lg:grid-cols-2">
        <label className="text-xs font-semibold text-slate-700">Jornada autorizada<select required value={selectedSession} onChange={(event) => setSelectedSession(event.target.value)} className={`${field} mt-1`}><option value="">Selecciona una jornada visible</option>{sessions.map((item) => <option key={item.session_id} value={item.session_id}>{item.local_work_date} · {item.employee.name} · {item.branchName}</option>)}</select><span className="mt-1 block font-normal text-slate-500">La identidad del empleado y la evidencia se derivan de la jornada seleccionada.</span></label>
        <label className="text-xs font-semibold text-slate-700">Motivo obligatorio<textarea required minLength={5} maxLength={2000} value={reason} onChange={(event) => setReason(event.target.value)} className="mt-1 min-h-24 w-full rounded-lg border border-slate-200 p-3 text-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" /></label>
        <label className="text-xs font-semibold text-slate-700 lg:col-span-2">Propuesta de movimientos en JSON<textarea required value={proposal} onChange={(event) => setProposal(event.target.value)} spellCheck={false} className="mt-1 min-h-36 w-full rounded-lg border border-slate-200 p-3 font-mono text-xs focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" aria-describedby="proposal-help" /><span id="proposal-help" className="mt-1 block font-normal text-slate-500">Se precarga desde los eventos originales al seleccionar una jornada. El impacto siempre se calcula en servidor.</span></label>
        {proposalBusy ? <p role="status" className="text-xs text-slate-600"><LoaderCircle className="mr-1 inline animate-spin" size={14} />Cargando evidencia original…</p> : null}
        {proposalError ? <p role="alert" className="text-xs text-rose-700 lg:col-span-2">{proposalError}</p> : null}
        <button type="submit" disabled={!selectedSession || proposalBusy} className="min-h-10 rounded-lg bg-[#14264a] px-4 text-xs font-semibold text-white disabled:opacity-50 lg:col-span-2">Registrar solicitud</button>
      </form>
    </details>

    <form onSubmit={(event) => { event.preventDefault(); setPage(1); setRefresh((value) => value + 1); }} className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
      <EmployeeAdjustmentFilter companyId={companyId} branchId={branchId} selectedEmployeeId={employeeId} onSelect={(id) => { setEmployeeId(id); setPage(1); }} />
      <label className="text-[11px] font-semibold text-slate-600">Sucursal<select aria-label="Filtrar solicitudes por sucursal" value={branchId} onChange={(event) => { setBranchId(event.target.value); setEmployeeId(""); setPage(1); }} className={field}><option value="">Todas</option>{branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
      <label className="text-[11px] font-semibold text-slate-600">Desde<input aria-label="Desde fecha de solicitud" type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} className={field} /></label>
      <label className="text-[11px] font-semibold text-slate-600">Hasta<input aria-label="Hasta fecha de solicitud" type="date" value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} className={field} /></label>
      <label className="text-[11px] font-semibold text-slate-600">Impacto<select aria-label="Filtrar solicitudes por impacto" value={impact} onChange={(event) => { setImpact(event.target.value); setPage(1); }} className={field}><option value="all">Todos</option>{Object.entries(impactLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
      <label className="text-[11px] font-semibold text-slate-600">Estado<select aria-label="Filtrar solicitudes por estado" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} className={field}><option value="all">Todos</option>{Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
    </form>
    {loading ? <p role="status" aria-busy="true" className="py-6 text-center text-sm text-slate-500"><LoaderCircle className="mr-2 inline animate-spin" size={16} />Cargando solicitudes…</p> : error ? null : !payload?.items.length ? <p className="rounded-xl border border-dashed border-slate-300 p-8 text-center text-sm text-slate-500">No hay solicitudes en este alcance y con estos filtros.</p> : <div className="space-y-3">
      {payload.items.map((item) => <article key={item.id} className="rounded-xl border border-slate-200 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="text-sm font-bold text-slate-900">{item.employee.name} · {item.employee.number}</h3><p className="mt-1 text-xs text-slate-500">Jornada {item.session.local_work_date} · Solicitud {when(item.created_at)}</p></div><div className="flex flex-wrap gap-2"><span className="rounded-full bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-900">{statusLabels[item.status] ?? item.status}</span><span className="rounded-full border border-slate-200 px-2.5 py-1 text-[11px] font-semibold">Impacto: {safeImpact(item.impact_classification)}</span></div></div>
        <div className="mt-3 grid gap-3 md:grid-cols-2"><div className="rounded-lg bg-slate-50 p-3"><h4 className="text-xs font-bold">Evidencia original</h4><p className="mt-1 text-xs text-slate-600">{item.detail?.reason ?? "Sin motivo disponible"}</p><EventList label="Movimientos originales" events={(item.detail?.evidence.original_values?.events ?? []).map((event) => ({ event_type: String(event.event_type ?? ""), occurred_at: String(event.occurred_at ?? "") }))} /></div><div className="rounded-lg bg-blue-50/60 p-3"><h4 className="text-xs font-bold">Propuesta · impacto {safeImpact(item.impact_classification)}</h4>{item.detail?.proposalDetailsAvailable ? <EventList label="Movimientos propuestos" events={item.detail.proposedEvents ?? []} /> : <p className="mt-2 text-xs text-amber-800">La propuesta contiene campos no interpretables y su detalle está oculto; la clasificación queda indeterminada.</p>}<p className="mt-2 text-[11px] text-slate-600">Reglas {item.detail?.impactRulesVersion ?? "no disponibles"} · No aplicada al resultado laboral.</p></div></div>
        <ol aria-label="Historial cronológico de actuaciones" className="mt-3 space-y-2 border-l-2 border-slate-200 pl-3 text-xs"><li><time>{when(item.created_at)}</time> · Solicitud presentada.</li>{item.reviewed_at ? <li><time>{when(item.reviewed_at)}</time> · Revisión {item.status === "approved" ? "favorable" : "desfavorable"}{item.review_note ? `: ${item.review_note}` : ""}. No aplicada.</li> : null}{item.detail?.dispute ? <><li><time>{when(item.detail.dispute.createdAt)}</time> · El trabajador abrió una disputa. Estado: abierta.</li>{item.detail.statements.map((statement) => <li key={statement.id}><time>{when(statement.createdAt)}</time> · {statement.kind === "initial" ? "Inconformidad" : "Aclaración"}: {statement.statement}</li>)}</> : null}</ol>
        {item.detail?.dispute ? <p className="mt-2 inline-flex items-center gap-2 text-[11px] font-semibold text-amber-900"><ShieldAlert size={14} />Disputa abierta · no puede cerrarse desde esta interfaz.</p> : null}
        {item.status === "pending" ? <div className="mt-3 flex flex-col gap-2 border-t border-slate-100 pt-3 sm:flex-row sm:items-end"><label className="flex-1 text-[11px] font-semibold text-slate-600">Nota de revisión<input value={reviewNote} onChange={(event) => setReviewNote(event.target.value)} maxLength={1000} className={field} /></label><button type="button" disabled={reviewingId === item.id} onClick={() => void review(item, true)} className="min-h-10 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Registrar revisión favorable</button><button type="button" disabled={reviewingId === item.id} onClick={() => void review(item, false)} className="min-h-10 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-800 disabled:opacity-50">Registrar desfavorable</button>{reviewingId === item.id ? <LoaderCircle className="animate-spin" size={16} aria-label="Guardando revisión" /> : null}</div> : null}
      </article>)}
      <nav aria-label="Paginación de solicitudes" className="flex items-center justify-between"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40"><ChevronLeft size={15} />Anterior</button><span aria-live="polite" className="text-xs text-slate-500">Página {page} de {payload.pages} · {payload.total} solicitudes</span><button type="button" disabled={page >= payload.pages || loading} onClick={() => setPage((value) => value + 1)} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Siguiente<ChevronRight size={15} /></button></nav>
    </div>}
    <p className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-5 text-amber-950">El silencio, la falta de respuesta o una aprobación administrativa no significan consentimiento. “Aprobada” solo describe la revisión de la solicitud: los eventos originales y los resultados laborales continúan intactos.</p>
  </section>;
}

type EmployeePickerResponse = {
  items: Array<{ id: string; employee_number: string; first_name: string; last_name: string }>;
  pagination: { page: number; pages: number; total: number };
  error?: { message?: string };
};

function EmployeeAdjustmentFilter({ companyId, branchId, selectedEmployeeId, onSelect }: {
  companyId: string; branchId: string; selectedEmployeeId: string; onSelect: (id: string) => void;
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
    <label htmlFor="adjustment-employee-search">Empleado</label>
    <input id="adjustment-employee-search" aria-label="Buscar empleado para filtrar solicitudes" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Buscar por nombre o número" className={field} />
    <select aria-label="Filtrar solicitudes por empleado" value={selectedEmployeeId} onChange={(event) => onSelect(event.target.value)} className={field}>
      <option value="">Todos los empleados</option>
      {(result?.items ?? []).map((employee) => <option key={employee.id} value={employee.id}>{employee.employee_number} · {employee.first_name} {employee.last_name}</option>)}
      {selectedEmployeeId && !result?.items.some((item) => item.id === selectedEmployeeId) ? <option value={selectedEmployeeId}>Empleado seleccionado</option> : null}
    </select>
    <div className="flex items-center justify-between font-normal text-slate-500"><span role={error ? "alert" : "status"}>{error || (loading ? "Buscando…" : `${result?.pagination.total ?? 0} resultados`)}</span><span className="inline-flex gap-1"><button type="button" aria-label="Página anterior de empleados" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40">Anterior</button><button type="button" aria-label="Página siguiente de empleados" disabled={page >= (result?.pagination.pages ?? 1) || loading} onClick={() => setPage((value) => value + 1)} className="rounded border border-slate-200 px-2 py-1 disabled:opacity-40">Siguiente</button></span></div>
  </div>;
}

function EventList({ label, events }: { label: string; events: Array<{ event_type: string; occurred_at: string }> }) {
  return <div className="mt-3"><h5 className="text-[11px] font-semibold text-slate-700">{label}</h5>{events.length ? <ul className="mt-1 space-y-1">{events.map((event, index) => <li key={`${event.event_type}-${event.occurred_at}-${index}`} className="flex flex-wrap justify-between gap-2 text-[11px] text-slate-600"><span>{eventLabels[event.event_type] ?? event.event_type}</span><time>{event.occurred_at ? when(event.occurred_at) : "Fecha no disponible"}</time></li>)}</ul> : <p className="mt-1 text-[11px] text-slate-500">Sin eventos conservados.</p>}</div>;
}

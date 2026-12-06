"use client";

import { useCallback, useEffect, useState } from "react";
import { LoaderCircle, MessageSquareWarning, RefreshCw, Send } from "lucide-react";

type Props = { companyId: string; targetAdjustmentId?: string | null };
type Statement = { id: string; kind: string; statement: string; createdAt: string };
type Adjustment = {
  adjustmentId: string; reviewStatus: string; correctionApplied: false; reason: string; reasonTruncated: boolean;
  proposedEvents: Array<{ event_type: string; occurred_at: string }> | null; proposalDetailsAvailable: boolean;
  impactClassification: string; impactReasons: string[]; impactRulesVersion: string; requestedAt: string;
  evidence: { request_status_at_dispute?: string; original_values?: { source_kind?: string; session?: Record<string, unknown>; events?: Array<Record<string, unknown>>; breaks?: Array<Record<string, unknown>>; totals?: Record<string, unknown> } };
  dispute: null | { id: string; status: string; createdAt: string };
  statements: Statement[];
  review?: { status: string; reviewedAt: string | null; reviewNote: string | null };
  agreement?: {
    proposalVersion: number; proposalHash: string; proposerParty: "employee" | "owner" | "unsupported";
    basedOnResolutionId: string | null;
    responses: Array<{ party: "employee" | "owner"; decision: "accepted" | "rejected"; reason: string | null; createdAt: string }>;
    resolution: null | { id: string; version: number; appliedAt: string; impact: string };
  };
};
type Payload = { items: Adjustment[]; total: number; page: number; pages: number; error?: { message?: string } };

const eventNames: Record<string, string> = { clock_in: "Entrada", break_start: "Inicio de descanso", break_end: "Fin de descanso", clock_out: "Salida" };
const impactNames: Record<string, string> = { favorable: "Favorable", neutral: "Neutral", perjudicial: "Perjudicial", indeterminada: "Indeterminada" };
function timestamp(value: string) { return new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short" }).format(new Date(value)); }

export function EmployeeAdjustments({ companyId, targetAdjustmentId }: Props) {
  const [payload, setPayload] = useState<Payload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [page, setPage] = useState(1);
  const [activeId, setActiveId] = useState("");
  const [statement, setStatement] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");

  const reload = useCallback(async (signal?: AbortSignal) => {
    setLoading(true); setError("");
    try {
      const response = targetAdjustmentId
        ? await fetch(`/api/attendance/disputes?adjustmentId=${encodeURIComponent(targetAdjustmentId)}`, { cache: "no-store", signal })
        : await fetch(`/api/employee/adjustments?companyId=${encodeURIComponent(companyId)}&page=${page}`, { cache: "no-store", signal });
      let payloadValue: Payload;
      if (targetAdjustmentId) {
        const body = await response.json() as { item?: Adjustment; error?: { message?: string } };
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar la solicitud autorizada.");
        payloadValue = { items: body.item ? [{ ...body.item, review: undefined }] : [], total: body.item ? 1 : 0, page: 1, pages: 1 };
      } else {
        const body = await response.json() as Payload;
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar tus solicitudes.");
        payloadValue = body;
      }
      if (!signal?.aborted) setPayload(payloadValue);
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      setError(reason instanceof Error ? reason.message : "No fue posible cargar tus solicitudes.");
    } finally { if (!signal?.aborted) setLoading(false); }
  }, [companyId, page, targetAdjustmentId]);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => void reload(controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [reload, refresh]);

  async function submit(adjustment: Adjustment) {
    setBusy(true); setNotice(""); setActionError("");
    const isClarification = Boolean(adjustment.dispute);
    const confirmed = window.confirm(isClarification
      ? "¿Enviar esta aclaración? Se agregará al historial y no se podrá editar ni eliminar."
      : "¿Enviar esta inconformidad? Quedará inmutable. El silencio nunca se interpreta como consentimiento.");
    if (!confirmed) { setBusy(false); return; }
    const requestId = crypto.randomUUID();
    const url = isClarification
      ? `/api/attendance/disputes/${encodeURIComponent(adjustment.dispute!.id)}/statements`
      : "/api/attendance/disputes";
    const body = isClarification
      ? { requestId, statement }
      : { adjustmentId: adjustment.adjustmentId, requestId, statement };
    const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const result = await response.json() as { error?: { message?: string } };
    setBusy(false);
    if (response.status === 409 && !isClarification) {
      setNotice("La solicitud ya tiene una disputa. Se actualizó el historial para mostrarla.");
      setStatement(""); setActiveId(""); setPage(1); setRefresh((value) => value + 1); return;
    }
    if (!response.ok) { setActionError(result.error?.message ?? "No fue posible enviar la declaración."); return; }
    setNotice(isClarification ? "Aclaración enviada y agregada al historial inmutable." : "Inconformidad enviada. La disputa permanece abierta; no modifica tu asistencia ni significa consentimiento a la propuesta.");
    setStatement(""); setActiveId(""); setPage(1); setRefresh((value) => value + 1);
  }

  async function respondToProposal(adjustment: Adjustment, decision: "accepted" | "rejected") {
    const agreement = adjustment.agreement;
    if (!agreement) return;
    const rejectionReason = decision === "rejected" ? window.prompt("Explica el motivo del rechazo (mínimo 5 caracteres):")?.trim() : null;
    if (decision === "rejected" && (!rejectionReason || rejectionReason.length < 5)) return;
    const confirmation = decision === "accepted"
      ? `¿Aceptar expresamente la propuesta del Owner, versión ${agreement.proposalVersion}? La aceptación se vincula a esta versión exacta.`
      : `¿Rechazar con motivo la propuesta, versión ${agreement.proposalVersion}? Se conservará el registro y no se aplicará.`;
    if (!window.confirm(confirmation)) return;
    setBusy(true); setActionError(""); setNotice("");
    try {
      const response = await fetch(`/api/attendance/adjustments/${encodeURIComponent(adjustment.adjustmentId)}/agreement`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposalVersion: agreement.proposalVersion, proposalHash: agreement.proposalHash,
          decision, reason: rejectionReason, idempotencyKey: crypto.randomUUID() }),
      });
      const result = await response.json() as { applied?: boolean; resolutionId?: string | null; error?: { message?: string } };
      if (!response.ok) throw new Error(result.error?.message ?? "No fue posible registrar tu respuesta.");
      setNotice(result.applied ? `Acuerdo aplicado como resolución laboral versionada ${result.resolutionId ?? ""}. Los eventos originales no cambiaron.`
        : decision === "accepted" ? "Aceptación registrada para esta versión. Si falta la respuesta del Owner o la activación técnica, no se aplica todavía." : "Rechazo motivado registrado. La propuesta no fue aplicada.");
      setRefresh((value) => value + 1);
    } catch (cause) {
      setActionError(cause instanceof Error ? cause.message : "No fue posible registrar tu respuesta.");
    } finally { setBusy(false); }
  }

  return <section aria-labelledby="employee-adjustments-title" className="space-y-4">
    <header className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Tus datos · solo lectura</p><h2 id="employee-adjustments-title" className="mt-1 text-lg font-bold">Solicitudes y disputas</h2><p className="mt-1 text-sm text-slate-600">Consulta la evidencia original, la propuesta y su impacto. Una aprobación administrativa no significa que se aplicó.</p></div><button type="button" aria-label="Actualizar solicitudes" onClick={() => setRefresh((value) => value + 1)} disabled={loading} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-200 px-3 text-xs font-semibold"><RefreshCw size={14} className={loading ? "animate-spin" : ""} />Actualizar</button></header>
    {notice ? <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">{notice}</p> : null}
    {error ? <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><p>{error}</p><button type="button" onClick={() => setRefresh((value) => value + 1)} className="mt-2 inline-flex min-h-9 items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold"><RefreshCw size={13} />Reintentar</button></div> : null}
    {loading ? <p role="status" aria-busy="true" className="rounded-2xl bg-white p-8 text-center text-sm text-slate-500"><LoaderCircle className="mr-2 inline animate-spin" size={16} />Cargando tus solicitudes…</p> : null}
    {!loading && !error && !payload?.items.length ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-9 text-center"><MessageSquareWarning className="mx-auto text-slate-400" size={24} /><p className="mt-3 text-sm font-semibold text-slate-800">No hay solicitudes vinculadas a tu historial.</p><p className="mt-1 text-xs text-slate-500">Cuando exista una solicitud, podrás consultar la evidencia y expresar tu inconformidad.</p></div> : null}
    <div className="space-y-3">{(payload?.items ?? []).map((item) => {
      const originalEvents = item.evidence.original_values?.events ?? [];
      const noOriginalSession = item.evidence.original_values?.source_kind === "no_original_session";
      const proposedEvents = item.proposedEvents ?? [];
      return <article key={item.adjustmentId} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="font-bold text-slate-950">Solicitud del {timestamp(item.requestedAt)}</h3><p className="mt-1 text-xs text-slate-600">Estado vigente: {item.reviewStatus === "approved" ? "Revisión administrativa favorable · no aplicada" : item.reviewStatus === "rejected" ? "Revisión administrativa desfavorable · no aplicada" : item.reviewStatus === "pending" ? "Pendiente de revisión" : item.reviewStatus}</p></div><span className="rounded-full border border-slate-300 px-3 py-1.5 text-xs font-semibold">Impacto: {impactNames[item.impactClassification] ?? "Indeterminada"}</span></div>
        <p className="mt-3 rounded-lg bg-slate-50 p-3 text-sm text-slate-700"><strong>Motivo:</strong> {item.reason}{item.reasonTruncated ? "…" : ""}</p>
        {item.agreement ? <div className="mt-3 rounded-lg border border-slate-200 p-3 text-xs"><p className="font-semibold text-slate-800">Acuerdo bilateral · propuesta v{item.agreement.proposalVersion}</p>{item.agreement.resolution ? <p className="mt-1 font-semibold text-emerald-800">Corrección aplicada · resolución v{item.agreement.resolution.version} · {timestamp(item.agreement.resolution.appliedAt)}</p> : <p className="mt-1 text-slate-600">Sin aplicación efectiva. El silencio mantiene el estado pendiente; una aceptación solo corresponde a esta versión exacta.</p>}{item.agreement.responses.map((entry, index) => <p key={`${entry.party}-${index}`} className="mt-1 text-slate-600">{entry.party === "employee" ? "Empleado" : "Owner"}: {entry.decision === "accepted" ? "aceptación expresa" : `rechazo motivado${entry.reason ? `: ${entry.reason}` : ""}`} · {timestamp(entry.createdAt)}</p>)}</div> : null}
        {item.review?.reviewedAt ? <p className="mt-2 text-xs text-slate-600">Revisada {timestamp(item.review.reviewedAt)}{item.review.reviewNote ? ` · Nota: ${item.review.reviewNote}` : ""}. Esta revisión no cambia el resultado laboral.</p> : null}
        {noOriginalSession ? <p className="mt-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs font-medium text-amber-950">Jornada declarada mediante solicitud · no hay sesión ni movimientos originales de escaneo. La propuesta no se presenta como registro QR.</p> : null}
        <div className="mt-3 grid gap-3 sm:grid-cols-2"><EventSummary title={noOriginalSession ? "Evidencia original · no existe" : "Evidencia original"} events={originalEvents.map((event) => ({ event_type: String(event.event_type ?? ""), occurred_at: String(event.occurred_at ?? "") }))} /><EventSummary title={noOriginalSession ? "Movimientos propuestos · declaración" : "Cambios propuestos"} events={proposedEvents} unavailable={!item.proposalDetailsAvailable} /></div>
        {item.impactReasons.length ? <div className="mt-3 rounded-lg border border-slate-200 p-3"><h4 className="text-xs font-semibold">Razones de clasificación del servidor · {item.impactRulesVersion || "versión no disponible"}</h4><ul className="mt-1 list-inside list-disc text-xs text-slate-600">{item.impactReasons.map((reasonCode) => <li key={reasonCode}>{reasonCode.replaceAll("_", " ")}</li>)}</ul></div> : null}
        <ol aria-label="Historial de actuaciones" className="mt-3 space-y-2 border-l-2 border-slate-200 pl-3 text-xs text-slate-700"><li><time>{timestamp(item.requestedAt)}</time> · Solicitud registrada.</li>{item.review?.reviewedAt ? <li><time>{timestamp(item.review.reviewedAt)}</time> · Revisión {item.review.status === "approved" ? "favorable" : "desfavorable"}; no aplicada.</li> : null}{item.dispute ? <li><time>{timestamp(item.dispute.createdAt)}</time> · Disputa abierta.</li> : null}{item.statements.map((entry) => <li key={entry.id}><time>{timestamp(entry.createdAt)}</time> · {entry.kind === "initial" ? "Inconformidad" : "Aclaración"}: {entry.statement}</li>)}</ol>
        {item.dispute?.status === "open" ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs font-semibold text-amber-950">Disputa abierta. Nadie puede cerrarla desde el panel administrativo ni por aprobación o falta de respuesta.</p> : null}
        {item.agreement?.proposerParty === "owner" && !item.agreement.resolution && !item.dispute && !item.agreement.responses.some((entry) => entry.party === "employee") && !item.agreement.responses.some((entry) => entry.decision === "rejected") ? <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/50 p-3"><p className="text-xs font-medium text-blue-950">El Owner propone estos cambios. Aceptar o rechazar es opcional; no responder nunca significa consentir.</p>{actionError && activeId === item.adjustmentId ? <p role="alert" className="mt-2 text-xs text-rose-700">{actionError}</p> : null}<div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void respondToProposal(item, "accepted")} className="min-h-10 rounded-lg bg-emerald-700 px-3 text-xs font-semibold text-white disabled:opacity-50">Aceptar versión {item.agreement.proposalVersion}</button><button type="button" disabled={busy} onClick={() => void respondToProposal(item, "rejected")} className="min-h-10 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-800 disabled:opacity-50">Rechazar con motivo</button></div></div> : null}
        {!item.dispute || item.dispute.status === "open" ? <div className="mt-4 border-t border-slate-100 pt-4"><label htmlFor={`statement-${item.adjustmentId}`} className="block text-xs font-semibold text-slate-700">{item.dispute ? "Añadir aclaración" : "Presentar inconformidad"}<textarea id={`statement-${item.adjustmentId}`} value={activeId === item.adjustmentId ? statement : ""} onFocus={() => setActiveId(item.adjustmentId)} onChange={(event) => { setActiveId(item.adjustmentId); setStatement(event.target.value); }} maxLength={2000} minLength={1} className="mt-1 min-h-24 w-full rounded-xl border border-slate-200 p-3 text-sm focus:border-blue-500 focus:outline-none focus:ring-2 focus:ring-blue-100" placeholder="Escribe una declaración de hasta 2,000 caracteres." /></label><p className="mt-1 text-[11px] text-slate-500">Al enviar, esta declaración se vuelve inmutable. No altera los registros originales.</p>{actionError && activeId === item.adjustmentId ? <p role="alert" className="mt-2 text-xs text-rose-700">{actionError}</p> : null}<button type="button" disabled={busy || activeId !== item.adjustmentId || !statement.trim()} onClick={() => void submit(item)} className="mt-3 inline-flex min-h-10 items-center gap-2 rounded-lg bg-[#14264a] px-4 text-xs font-semibold text-white disabled:opacity-50">{busy ? <LoaderCircle className="animate-spin" size={14} /> : <Send size={14} />}{item.dispute ? "Enviar aclaración" : "Enviar inconformidad"}</button></div> : null}
      </article>;
    })}</div>
    {payload && payload.pages > 1 ? <nav aria-label="Paginación de solicitudes propias" className="flex items-center justify-between rounded-xl border border-slate-200 bg-white p-3"><button type="button" disabled={page <= 1 || loading} onClick={() => setPage((value) => value - 1)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Anterior</button><span aria-live="polite" className="text-xs text-slate-500">Página {page} de {payload.pages}</span><button type="button" disabled={page >= payload.pages || loading} onClick={() => setPage((value) => value + 1)} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Siguiente</button></nav> : null}
    <p className="rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs leading-5 text-blue-950">No responder no significa aceptar. No hay consentimiento implícito por silencio o por el estado de una revisión administrativa.</p>
  </section>;
}

function EventSummary({ title, events, unavailable = false }: { title: string; events: Array<{ event_type: string; occurred_at: string }>; unavailable?: boolean }) {
  return <section className="rounded-xl bg-slate-50 p-3"><h4 className="text-xs font-bold text-slate-800">{title}</h4>{unavailable ? <p className="mt-2 text-xs text-amber-800">No se puede presentar un detalle confiable de esta propuesta.</p> : events.length ? <ol className="mt-2 space-y-1 text-xs text-slate-600">{events.map((event, index) => <li key={`${event.event_type}-${index}`} className="flex flex-wrap justify-between gap-2"><span>{eventNames[event.event_type] ?? event.event_type}</span><time>{event.occurred_at ? timestamp(event.occurred_at) : "Fecha no disponible"}</time></li>)}</ol> : <p className="mt-2 text-xs text-slate-500">No hay movimientos.</p>}</section>;
}

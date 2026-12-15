"use client";

import { useEffect, useMemo, useState } from "react";
import { AttendanceCalendar } from "@/components/attendance/attendance-calendar";
import { EmployeeSessionCorrectionForm } from "@/components/employee/employee-session-correction-form";
import { EmployeeUnrecordedCorrectionForm } from "@/components/employee/employee-unrecorded-correction-form";
import { attendanceHistoryRange, suggestAttendanceHistoryGrouping, type AttendanceHistoryFilters, type AttendanceHistoryPeriod } from "@/lib/attendance/history-period";
import { useVisibleRefresh } from "@/lib/attendance/use-visible-refresh";

type HistoryEvent = { id: string; event_type: string; sequence_no: number; occurred_at: string };
type HistoryItem = {
  id: string; local_work_date: string; timezone: string; status: "open" | "closed" | "pending_review"; started_at: string; ended_at: string | null;
  sourceKind?: "qr_scan" | "agreed_correction" | "owner_direct";
  employeeAcknowledgementStatus?: "pending" | "confirmed" | null;
  directAttendance?: { status: "pending" | "confirmed"; recordVersion: number; recordHash: string; capturedAt: string; responsible: string; branchName: string } | null;
  originalStatus: "open" | "closed" | "pending_review";
  correctionApplied: boolean; effectiveStartedAt: string; effectiveEndedAt: string | null;
  effectiveEvents: Array<{ event_type: string; occurred_at: string }>;
  totals: null | { presence_minutes: number; all_break_minutes: number; effective_work_minutes: number | null; scheduled_minutes: number | null; lateness_minutes: number | null; detected_overtime_minutes: number | null; has_incomplete_breaks: boolean; applied_resolution_id: string | null };
  events: HistoryEvent[]; breaks: Array<{ id: string; counts_as_work: boolean; started_at: string; ended_at: string | null; is_incomplete: boolean }>;
  effectiveBreaks: Array<{ break_rule_id?: string | null; counts_as_work: boolean; started_at: string; ended_at: string | null; is_incomplete?: boolean }>;
  overtime: Array<{ id: string; minutes: number; status: string; reason: string | null; requested_at: string; decided_at: string | null }>;
};
type HistoryResponse = { from: string; to: string; timezone: string; items: HistoryItem[]; pagination: { hasMore: boolean; nextCursor: string | null; pageSize: number }; snapshot: string; error?: { message?: string } };
type Summary = {
  status: "complete" | "resource_limit"; computed_at?: string; coverage?: { from: string | null; to: string | null; sessions: number };
  metrics?: Record<string, number | null | { percentage: number | null; on_time: number; late: number; denominator: number; excluded: number; exclusions?: Record<string, number> } | { numerator: number; denominator: number; excluded_justified_or_nonworking: number; unreliable_due_days: number }>;
  series: { status: "complete" | "resource_limit"; items: Array<Record<string, unknown>> };
  labor_series: { status: "complete" | "resource_limit"; items: Array<Record<string, unknown>> };
  unavailable_indicators?: Record<string, string | null>;
  error?: { message?: string };
};

const eventLabels: Record<string, string> = { clock_in: "Entrada", break_start: "Inicio de descanso", break_end: "Fin de descanso", clock_out: "Salida" };
const periods: Array<[AttendanceHistoryPeriod, string]> = [["daily", "Diario"], ["weekly", "Semanal"], ["monthly", "Mensual"], ["yearly", "Anual"], ["historical", "Histórico"], ["custom", "Personalizado"]];
const card = "rounded-2xl border border-slate-200 bg-white shadow-sm";
const duration = (minutes: number | null | undefined) => minutes == null ? "No disponible" : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
const dateLabel = (value: string) => new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const timestamp = (value: string, timezone: string) => new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value));
function readTargetSessionId() {
  if (typeof window === "undefined") return "";
  return window.location.hash.match(/^#attendance-session-([0-9a-f-]{36})$/i)?.[1] ?? "";
}

export function EmployeeLaborHistory({ timezone, refreshKey = 0 }: { timezone?: string; refreshKey?: number }) {
  const [scopeTimezone, setScopeTimezone] = useState(timezone ?? "");
  const effectiveTimezone = timezone || scopeTimezone || "America/Mexico_City";
  const today = useMemo(() => new Intl.DateTimeFormat("en-CA", { timeZone: effectiveTimezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()), [effectiveTimezone]);
  const [filters, setFilters] = useState<AttendanceHistoryFilters>(() => ({ period: "historical", from: "", to: timezone ? today : "", branchId: "", employeeId: "", employeeStatus: "active", status: "all" }));
  const [cursor, setCursor] = useState<string | null>(null);
  const [pageSize, setPageSize] = useState(50);
  const [summary, setSummary] = useState<{ key: string; data?: Summary; error?: string } | null>(null);
  const [history, setHistory] = useState<{ key: string; data?: HistoryResponse; error?: string } | null>(null);
  const [historyReadyKey, setHistoryReadyKey] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [summaryRetry, setSummaryRetry] = useState(0);
  const [historyRetry, setHistoryRetry] = useState(0);
  const [targetSessionId, setTargetSessionId] = useState(readTargetSessionId);
  const [acknowledgingSessionId, setAcknowledgingSessionId] = useState("");
  const [acknowledgementError, setAcknowledgementError] = useState("");
  const [acknowledgementErrorSessionId, setAcknowledgementErrorSessionId] = useState("");
  useVisibleRefresh(() => setRefresh((value) => value + 1));
  useEffect(() => {
    const updateTarget = () => setTargetSessionId(readTargetSessionId());
    window.addEventListener("hashchange", updateTarget);
    return () => window.removeEventListener("hashchange", updateTarget);
  }, []);
  const range = useMemo(() => ({ from: filters.from, to: filters.to || today }), [filters.from, filters.to, today]);
  const groupBy = suggestAttendanceHistoryGrouping({ period: filters.period, from: range.from || "2000-01-01", to: range.to });
  const summaryParams = useMemo(() => {
    const params = new URLSearchParams({ period: filters.period, status: filters.status, groupBy, to: range.to });
    if (range.from) params.set("from", range.from);
    return params.toString();
  }, [filters.period, filters.status, groupBy, range.from, range.to]);
  const summaryUrl = `/api/employee/history/summary?${summaryParams}`;
  const pageParams = useMemo(() => {
    const params = new URLSearchParams({ period: filters.period, status: filters.status, pageSize: String(pageSize) });
    if (filters.to) params.set("to", filters.to);
    if (range.from) params.set("from", range.from);
    if (cursor) params.set("cursor", cursor);
    if (targetSessionId) params.set("sessionId", targetSessionId);
    return params.toString();
  }, [filters.period, filters.status, filters.to, range.from, cursor, pageSize, targetSessionId]);
  const historyUrl = `/api/employee/history?${pageParams}`;
  const currentSummary = summary?.key === summaryUrl ? summary.data : undefined;
  const currentSummaryError = summary?.key === summaryUrl ? summary.error : undefined;
  const currentHistory = history?.key === historyUrl ? history.data : undefined;
  const currentHistoryError = history?.key === historyUrl ? history.error : undefined;
  const historyReady = historyReadyKey === historyUrl;

  useEffect(() => {
    const target = window.location.hash.match(/^#attendance-session-([0-9a-f-]{36})$/i)?.[1];
    if (!target || !currentHistory?.items.some((item) => item.id === target)) return;
    document.getElementById(`attendance-session-${target}`)?.scrollIntoView({ block: "start" });
  }, [currentHistory]);

  useEffect(() => {
    if (!historyReady) return;
    const controller = new AbortController();
    void fetch(summaryUrl, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const body = await response.json() as Summary;
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible calcular el resumen completo.");
      if (!controller.signal.aborted) setSummary({ key: summaryUrl, data: body });
    }).catch((reason: unknown) => { if (!controller.signal.aborted) setSummary({ key: summaryUrl, error: reason instanceof Error ? reason.message : "No fue posible calcular el resumen." }); });
    return () => controller.abort();
  }, [summaryUrl, refresh, summaryRetry, refreshKey, historyReady]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(historyUrl, { cache: "no-store", signal: controller.signal }).then(async (response) => {
      const body = await response.json() as HistoryResponse;
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar tus jornadas.");
      if (!controller.signal.aborted) {
        if (body.timezone) setScopeTimezone(body.timezone);
        setHistory({ key: historyUrl, data: body }); setHistoryReadyKey(historyUrl);
      }
    }).catch((reason: unknown) => { if (!controller.signal.aborted) { setHistory({ key: historyUrl, error: reason instanceof Error ? reason.message : "No fue posible cargar tus jornadas." }); setHistoryReadyKey(""); } });
    return () => controller.abort();
  }, [historyUrl, refresh, historyRetry, refreshKey]);

  function updateFilters(next: Partial<AttendanceHistoryFilters>) {
    setCursor(null);
    setFilters((current) => ({ ...current, ...next }));
  }
  function changePeriod(period: AttendanceHistoryPeriod) {
    if (period === "historical") { updateFilters({ period, from: "", to: today }); return; }
    const nextRange = attendanceHistoryRange(period, today, filters.from, today);
    updateFilters({ period, ...nextRange });
  }
  function selectDate(value: string) { updateFilters({ period: "custom", from: value, to: value }); }
  const exportParams = new URLSearchParams({ period: filters.period, to: range.to, status: filters.status });
  if (range.from) exportParams.set("from", range.from);
  const exportLink = (format: "pdf" | "xlsx") => `/api/employee/history/export?${new URLSearchParams([...exportParams.entries(), ["format", format]])}`;

  async function acknowledge(session: HistoryItem) {
    const record = session.directAttendance;
    if (!record || record.status !== "pending" || acknowledgingSessionId) return;
    setAcknowledgingSessionId(session.id); setAcknowledgementError(""); setAcknowledgementErrorSessionId("");
    try {
      const response = await fetch("/api/employee/attendance/direct/acknowledge", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId: session.id, recordVersion: record.recordVersion, recordHash: record.recordHash }),
      });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible guardar tu conformidad.");
      setHistory((current) => current?.key === historyUrl && current.data ? {
        ...current, data: { ...current.data, items: current.data.items.map((item) => item.id === session.id
          ? { ...item, employeeAcknowledgementStatus: "confirmed", directAttendance: { ...record, status: "confirmed" } }
          : item) },
      } : current);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setAcknowledgementError(cause instanceof Error ? cause.message : "No fue posible guardar tu conformidad.");
      setAcknowledgementErrorSessionId(session.id);
      setRefresh((value) => value + 1);
    } finally { setAcknowledgingSessionId(""); }
  }

  const metrics = currentSummary?.metrics;
  const punctuality = metrics?.punctuality as { percentage: number | null; on_time: number; late: number; denominator: number; excluded: number } | undefined;
  const percentage = metrics?.attendance_percentage as number | null | undefined;
  const percentageDetail = metrics?.attendance_percentage_detail as { numerator: number; denominator: number; excluded_justified_or_nonworking: number; unreliable_due_days: number } | undefined;
  const metricCards: Array<[string, string]> = [
    ["Asistencias registradas", value(metrics?.attendance_registered)],
    ["Jornadas completas", value(metrics?.complete_sessions)],
    ["Jornadas incompletas", value(metrics?.incomplete_sessions)],
    ["Puntualidad verificable", punctuality?.percentage == null ? "No disponible" : `${punctuality.percentage}% (${punctuality.on_time}/${punctuality.denominator})`],
    ["Retardos verificables", value(punctuality?.late)],
    ["Horas confirmadas", duration(asNumber(metrics?.worked_minutes))],
    ["Horas de descanso", duration(asNumber(metrics?.break_minutes))],
    ["Horas extra detectadas", duration(asNumber(metrics?.detected_overtime_minutes))],
    ["Horas extra autorizadas", duration(asNumber(metrics?.authorized_overtime_minutes))],
    ["Ausencias justificadas", value(metrics?.justified_absences)],
    ["Excepciones autorizadas", value(metrics?.authorized_exception_days)],
    ["Excepciones parciales", value(metrics?.partial_exception_days)],
    ["Incapacidades registradas", value(metrics?.registered_incapacity_days)],
    ["Posibles faltas", `${value(metrics?.possible_absences)} · no confirmadas`],
    ["Información insuficiente", value(metrics?.insufficient_information_days)],
    ["Datos contradictorios", value(metrics?.contradictory_days)],
  ];
  const calendarFilters = { ...filters, from: range.from, to: range.to };

  return <div className="space-y-5">
    <EmployeeUnrecordedCorrectionForm today={today} timezone={effectiveTimezone} />
    <section className={`${card} p-4 sm:p-5`} aria-label="Filtros del historial personal">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <label className="text-xs font-semibold text-slate-600">Periodo<select aria-label="Periodo del historial" value={filters.period} onChange={(event) => changePeriod(event.target.value as AttendanceHistoryPeriod)} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">{periods.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        {filters.period === "custom" ? <><label className="text-xs font-semibold text-slate-600">Desde<input type="date" aria-label="Fecha inicial" value={filters.from} max={range.to} onChange={(event) => updateFilters({ from: event.target.value })} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label><label className="text-xs font-semibold text-slate-600">Hasta<input type="date" aria-label="Fecha final" value={range.to} min={range.from || undefined} max={today} onChange={(event) => updateFilters({ to: event.target.value })} className="mt-1 h-11 w-full rounded-xl border border-slate-200 px-3 text-sm" /></label></> : null}
        <label className="text-xs font-semibold text-slate-600">Estado de jornada<select aria-label="Estado de asistencia" value={filters.status} onChange={(event) => updateFilters({ status: event.target.value })} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">{[["all", "Todos"], ["open", "No cerradas"], ["closed", "Cerradas"], ["incomplete", "Incompletas o pendientes"], ["unscheduled", "Sin horario verificable"], ["incidents", "Con incidencias"]].map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        <label className="text-xs font-semibold text-slate-600">Jornadas por página<select aria-label="Jornadas por página" value={pageSize} onChange={(event) => { setCursor(null); setPageSize(Number(event.target.value)); }} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm">{[25, 50, 100].map((size) => <option key={size} value={size}>{size}</option>)}</select></label>
      </div>
      <p className="mt-3 text-xs text-slate-500">El alcance se deriva de tu sesión y membresía activa. Los valores históricos no se reconstruyen desde tu horario actual.</p>
      <div className="mt-3 flex flex-wrap gap-2" aria-label="Exportar mi historial laboral"><a href={exportLink("pdf")} className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-blue-800 hover:bg-slate-50">Descargar PDF</a><a href={exportLink("xlsx")} className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-blue-800 hover:bg-slate-50">Descargar Excel</a></div>
    </section>

    {currentSummaryError ? <div role="alert" className={`${card} flex flex-wrap items-center justify-between gap-3 border-amber-200 bg-amber-50 p-4 text-sm text-amber-900`}><span>{currentSummaryError}</span><button type="button" onClick={() => setSummaryRetry((value) => value + 1)} className="min-h-10 rounded-lg border border-amber-300 bg-white px-3 font-semibold">Reintentar indicadores</button></div> : currentSummary ? currentSummary.status === "resource_limit" ? <div role="status" className={`${card} border-amber-200 bg-amber-50 p-4 text-sm text-amber-900`}>El periodo supera el límite del resumen. No se muestran cifras parciales; selecciona un periodo menor.</div> : <>
      <section aria-label="Indicadores personales de todo el periodo" className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">{metricCards.map(([label, result]) => <article key={label} className={`${card} p-4`}><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-lg font-bold text-slate-900">{result}</p></article>)}</section>
      <section className={`${card} p-4 sm:p-5`}><h3 className="font-semibold">Porcentaje de asistencia registrada</h3><p className="mt-1 text-2xl font-bold">{percentage == null ? "No disponible" : `${percentage}%`}</p><p className="mt-1 text-xs text-slate-600">Numerador {value(percentageDetail?.numerator)} de {value(percentageDetail?.denominator)} jornadas exigibles; exclusiones justificadas/no laborables: {value(percentageDetail?.excluded_justified_or_nonworking)}{percentageDetail?.unreliable_due_days ? `; ${percentageDetail.unreliable_due_days} con evidencia insuficiente o contradictoria` : ""}.</p>{percentage == null && currentSummary.unavailable_indicators?.attendance_percentage ? <p className="mt-1 text-xs text-amber-800">{currentSummary.unavailable_indicators.attendance_percentage}</p> : null}{currentSummary.coverage ? <p className="mt-2 text-xs text-slate-500">Cobertura verificada: {currentSummary.coverage.from ? dateLabel(currentSummary.coverage.from) : "sin inicio verificable"} – {currentSummary.coverage.to ? dateLabel(currentSummary.coverage.to) : "sin fin verificable"}. Calculado {currentSummary.computed_at ? timestamp(currentSummary.computed_at, effectiveTimezone) : ""}.</p> : null}</section>
      <AttendanceCalendar companyId="" selfScoped filters={calendarFilters} today={today} sharedSummaryUrl="" sharedSummary={null} sharedSummaryError="" sharedSummaryLoading={false} sharedSummaryResourceLimit={false} onSelectDate={selectDate} />
    </> : <div role="status" aria-busy="true" className={`${card} p-5 text-sm text-slate-500`}>Cargando indicadores históricos completos…</div>}

    <section className={`${card} overflow-hidden`} aria-labelledby="employee-history-list-title"><div className="border-b border-slate-100 p-4 sm:p-5"><h3 id="employee-history-list-title" className="font-semibold">Mis jornadas</h3><p className="mt-1 text-xs text-slate-500">{targetSessionId ? "Jornada vinculada a la notificación." : `Página de hasta ${currentHistory?.pagination.pageSize ?? 50} registros; las métricas anteriores abarcan el periodo completo.`}</p></div>
      {currentHistoryError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-5 text-sm text-rose-700"><span>{currentHistoryError}</span><button type="button" onClick={() => setHistoryRetry((value) => value + 1)} className="min-h-10 rounded-lg border border-rose-300 bg-white px-3 font-semibold text-rose-900">Reintentar jornadas</button></div> : !currentHistory ? <div role="status" aria-busy="true" className="p-5 text-sm text-slate-500">Cargando tus jornadas…</div> : currentHistory.items.length ? <div className="divide-y divide-slate-100">{currentHistory.items.map((session) => <article id={`attendance-session-${session.id}`} key={session.id} data-session-id={session.id} className="scroll-mt-24 min-w-0 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2"><h4 className="font-semibold">{dateLabel(session.local_work_date)}</h4><span className="rounded-full bg-slate-100 px-2.5 py-1 text-xs">{session.status === "pending_review" ? "Pendiente de revisión" : session.status === "open" ? "En curso" : session.totals?.has_incomplete_breaks ? "Incompleta" : "Cerrada"}</span>{session.sourceKind === "agreed_correction" ? <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-xs font-semibold text-violet-900">Jornada incorporada por corrección acordada · sin evidencia original</span> : null}{session.correctionApplied ? <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-900">Corrección aplicada · proyección vigente</span> : null}</div>
        {session.sourceKind === "owner_direct" && session.directAttendance ? <section aria-label="Conformidad de registro directo" className="mt-3 rounded-xl border border-blue-200 bg-blue-50 p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm font-bold text-blue-950">Registro directo por la persona propietaria</p><span className={`rounded-full px-2.5 py-1 text-xs font-bold ${session.directAttendance.status === "confirmed" ? "bg-emerald-100 text-emerald-900" : "bg-amber-100 text-amber-950"}`}>{session.directAttendance.status === "confirmed" ? "Conformidad registrada" : "Pendiente de tu revisión"}</span></div><p className="mt-2 break-words text-xs leading-5 text-slate-700">Sucursal: {session.directAttendance.branchName} · Responsable: {session.directAttendance.responsible} · Capturada {timestamp(session.directAttendance.capturedAt, session.timezone)} · Versión {session.directAttendance.recordVersion}</p><p className="mt-2 text-xs leading-5 text-slate-700">Revisa las horas y descansos que aparecen abajo. No responder no significa aceptar. La falta de conformidad no elimina tiempo trabajado ni implica renunciar a derechos laborales.</p>{session.directAttendance.status === "pending" ? <div className="mt-3 flex flex-col gap-2 sm:flex-row"><button type="button" disabled={Boolean(acknowledgingSessionId)} onClick={() => void acknowledge(session)} className="inline-flex min-h-11 items-center justify-center rounded-xl bg-blue-950 px-4 text-sm font-semibold text-white disabled:opacity-50">{acknowledgingSessionId === session.id ? "Guardando conformidad…" : "Confirmo este registro"}</button><a href={`#employee-correction-${session.id}`} className="inline-flex min-h-11 items-center justify-center rounded-xl border border-blue-900 bg-white px-4 text-sm font-semibold text-blue-950">Solicitar revisión</a></div> : null}{acknowledgementErrorSessionId === session.id && acknowledgementError ? <p role="alert" className="mt-3 text-sm text-rose-900">{acknowledgementError}</p> : null}</section> : null}
        <p className="mt-2 text-xs text-slate-500">Entrada {timestamp(session.effectiveStartedAt, session.timezone)} · Salida {session.effectiveEndedAt ? timestamp(session.effectiveEndedAt, session.timezone) : "pendiente"}</p><div className="mt-3 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4"><Detail label="Tiempo efectivo" value={session.status === "pending_review" ? "No confirmado · pendiente de revisión" : session.status === "open" ? "Pendiente de cierre" : session.totals?.has_incomplete_breaks ? "No disponible · descanso incompleto" : duration(session.totals?.effective_work_minutes)} /><Detail label="Descansos" value={duration(session.totals?.all_break_minutes)} /><Detail label="Retardo verificable" value={session.totals?.lateness_minutes == null ? "No disponible" : duration(session.totals.lateness_minutes)} /><Detail label="Extra detectado" value={duration(session.totals?.detected_overtime_minutes)} /></div>
        <div className="mt-4 border-t border-slate-100 pt-3"><p className="text-xs font-semibold text-slate-700">{session.sourceKind === "agreed_correction" ? "Evidencia original de escaneo" : "Movimientos originales"}</p>{session.events.length ? <ol className="mt-2 grid gap-2 sm:grid-cols-2">{session.events.map((event) => <li key={event.id} className="text-xs text-slate-600"><span className="font-medium">{eventLabels[event.event_type] ?? "Movimiento registrado"}</span> · {timestamp(event.occurred_at, session.timezone)}</li>)}</ol> : <p className="mt-2 text-xs text-slate-500">{session.sourceKind === "agreed_correction" ? "No hay eventos QR originales. La secuencia mostrada proviene de la propuesta aceptada." : "Sin movimientos conservados para esta jornada."}</p>}</div>
        {session.correctionApplied ? <div className="mt-3 rounded-lg border border-emerald-100 bg-emerald-50/40 p-3"><p className="text-xs font-semibold text-emerald-950">Proyección laboral aplicada</p><ol className="mt-2 grid gap-2 sm:grid-cols-2">{session.effectiveEvents.map((event, index) => <li key={`${event.event_type}-${index}`} className="text-xs text-emerald-900">{eventLabels[event.event_type] ?? "Movimiento"} · {timestamp(event.occurred_at, session.timezone)}</li>)}</ol></div> : null}{session.breaks.length ? <p className="mt-2 break-words text-xs text-slate-500">Descansos originales: {session.breaks.map((item) => `${timestamp(item.started_at, session.timezone)}–${item.ended_at ? timestamp(item.ended_at, session.timezone) : "en curso"}${item.is_incomplete ? " (incompleto)" : ""}`).join("; ")}</p> : null}{session.overtime.filter((item) => item.status === "approved").length ? <p className="mt-2 text-xs text-slate-600">Horas extra autorizadas: {duration(session.overtime.filter((item) => item.status === "approved").reduce((sum, item) => sum + item.minutes, 0))}</p> : null}<EmployeeSessionCorrectionForm sessionId={session.id} events={session.effectiveEvents} originalEvents={session.events} originalBreaks={session.breaks} effectiveBreaks={session.effectiveBreaks} timezone={session.timezone} workDate={session.local_work_date} previousWorkMinutes={session.totals?.effective_work_minutes ?? null} previousPresenceMinutes={session.totals?.presence_minutes ?? null} previousUnconfirmed={session.status !== "closed" || Boolean(session.totals?.has_incomplete_breaks)} scheduledMinutes={session.totals?.scheduled_minutes ?? null} correctionApplied={session.correctionApplied} />
      </article>)}</div> : <p className="p-5 text-sm text-slate-600">No hay jornadas conservadas con estos filtros.</p>}
      {currentHistory?.pagination.nextCursor ? <div className="flex items-center justify-between border-t border-slate-100 p-4"><span className="text-xs text-slate-500">El cursor conserva el orden por fecha laboral e identificador.</span><button type="button" onClick={() => setCursor(currentHistory.pagination.nextCursor)} className="min-h-10 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700">Siguiente página</button></div> : null}
      {currentHistory?.snapshot ? <p className="border-t border-slate-100 px-4 py-3 text-[11px] text-slate-500">{currentHistory.snapshot}</p> : null}
    </section>
  </div>;
}

function value(value: unknown): string { return value == null ? "No disponible" : String(value); }
function asNumber(value: unknown): number | null { return typeof value === "number" ? value : null; }
function Detail({ label, value }: { label: string; value: string }) { return <div><p className="text-[11px] text-slate-500">{label}</p><p className="mt-1 font-semibold text-slate-800">{value}</p></div>; }

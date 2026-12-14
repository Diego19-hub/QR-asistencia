"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, LoaderCircle } from "lucide-react";

import type { AttendanceHistoryFilters, AttendanceCalendarView } from "@/lib/attendance/history-period";
import { attendanceCalendarMonthGrid, attendanceCalendarRange, shiftAttendanceCalendarDate } from "@/lib/attendance/history-period";
import { isMexicanSunday, mexicanMandatoryRestDay } from "@/lib/attendance/mexican-labor-calendar";

type CalendarBucket = {
  period_start: string;
  attendance_registered?: number;
  late_sessions?: number;
  punctuality_denominator?: number;
  complete_sessions?: number;
  incomplete_sessions?: number;
  worked_minutes?: number;
  scheduled_verifiable?: number; exigible_days?: number; attendance_registered_days?: number; incomplete_days?: number;
  justified_absences?: number; authorized_exception_days?: number; partial_exception_days?: number; possible_absences?: number;
  registered_incapacity_days?: number; non_working_days?: number; insufficient_days?: number; contradictory_days?: number;
};
type CalendarSummary = {
  status: "complete" | "resource_limit";
  series: { status: "complete" | "resource_limit"; items: CalendarBucket[] };
  labor_series?: { status: "complete" | "resource_limit"; items: Array<Pick<CalendarBucket, "period_start" | "scheduled_verifiable" | "exigible_days" | "attendance_registered_days" | "justified_absences" | "authorized_exception_days" | "partial_exception_days" | "possible_absences" | "registered_incapacity_days" | "non_working_days" | "insufficient_days" | "contradictory_days">> };
  error?: { message?: string };
};
type CalendarResult = { key: string; data?: CalendarSummary; error?: string; resourceLimit?: boolean };

const viewLabels: Record<AttendanceCalendarView, string> = { day: "Día", week: "Semana", month: "Mes", year: "Año" };
const dateLabel = (value: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("es-MX", { ...options, timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const duration = (minutes: number) => `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;

export function AttendanceCalendar({
  companyId,
  selfScoped = false,
  filters,
  today,
  sharedSummaryUrl,
  sharedSummary,
  sharedSummaryError,
  sharedSummaryLoading,
  sharedSummaryResourceLimit,
  onSelectDate,
}: {
  companyId: string;
  selfScoped?: boolean;
  filters: AttendanceHistoryFilters;
  today: string;
  sharedSummaryUrl: string;
  sharedSummary: CalendarSummary | null;
  sharedSummaryError: string;
  sharedSummaryLoading: boolean;
  sharedSummaryResourceLimit: boolean;
  onSelectDate: (date: string) => void;
}) {
  const [position, setPosition] = useState<{ key: string; date: string; view: AttendanceCalendarView } | null>(null);
  const [request, setRequest] = useState<CalendarResult | null>(null);
  const [retry, setRetry] = useState(0);
  const positionKey = `${filters.period}:${filters.from}:${filters.to}`;
  const activePosition = position?.key === positionKey ? position : null;
  const view = activePosition?.view ?? (filters.period === "daily" ? "day" : filters.period === "weekly" ? "week" : filters.period === "yearly" ? "year" : "month");
  const anchorDate = activePosition?.date || filters.to || today;
  const range = useMemo(() => attendanceCalendarRange(view, anchorDate), [view, anchorDate]);
  const query = useMemo(() => {
    const period = filters.period !== "historical" && filters.from === range.from && filters.to === range.to ? filters.period : "custom";
    const value = new URLSearchParams({ period, status: filters.status, groupBy: range.groupBy, from: range.from, to: range.to });
    if (selfScoped) value.set("period", period);
    else {
      value.set("companyId", companyId);
      value.set("employeeStatus", filters.employeeStatus);
      if (filters.branchId) value.set("branchId", filters.branchId);
      if (filters.employeeId) value.set("employeeId", filters.employeeId);
    }
    return value.toString();
  }, [companyId, filters.branchId, filters.employeeId, filters.employeeStatus, filters.from, filters.period, filters.status, filters.to, range, selfScoped]);
  const endpoint = selfScoped ? "/api/employee/history/summary" : "/api/attendance/summary";
  const requestUrl = `${endpoint}?${query}`;
  const sharesSummary = requestUrl === sharedSummaryUrl;
  const currentRequest = request?.key === requestUrl ? request : null;
  const summary = sharesSummary ? sharedSummary : currentRequest?.data ?? null;
  const loading = sharesSummary ? sharedSummaryLoading : !currentRequest;
  const error = sharesSummary ? sharedSummaryError : currentRequest?.error ?? "";
  const buckets = useMemo(() => {
    const combined = new Map<string, CalendarBucket>();
    for (const item of summary?.series.items ?? []) combined.set(item.period_start, { ...item });
    for (const item of summary?.labor_series?.items ?? []) combined.set(item.period_start, { ...combined.get(item.period_start), ...item } as CalendarBucket);
    return combined;
  }, [summary?.series.items, summary?.labor_series?.items]);
  const resourceLimit = summary?.series.status === "resource_limit" || summary?.labor_series?.status === "resource_limit" || currentRequest?.resourceLimit === true || (sharesSummary && sharedSummaryResourceLimit);
  const unavailable = Boolean(error) || resourceLimit;

  useEffect(() => {
    if (sharesSummary) return;
    const controller = new AbortController();
    void fetch(requestUrl, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as CalendarSummary & { status?: string };
        if (!response.ok) {
          if (!controller.signal.aborted) setRequest({ key: requestUrl, error: body.error?.message ?? "No fue posible consultar los datos del calendario.", resourceLimit: body.status === "resource_limit" });
          return;
        }
        if (!controller.signal.aborted) setRequest({ key: requestUrl, data: body });
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setRequest({ key: requestUrl, error: reason instanceof Error ? reason.message : "No fue posible consultar los datos del calendario." });
      });
    return () => controller.abort();
  }, [requestUrl, retry, sharesSummary]);

  function changeView(nextView: AttendanceCalendarView) { setPosition({ key: positionKey, date: anchorDate, view: nextView }); }
  function navigate(amount: number) { setPosition({ key: positionKey, date: shiftAttendanceCalendarDate(anchorDate, view, amount), view }); }
  function selectDate(date: string) { setPosition({ key: positionKey, date, view }); onSelectDate(date); }

  const monthCells = view === "month" ? attendanceCalendarMonthGrid(anchorDate) : [];
  const weekCells = view === "week" ? Array.from({ length: 7 }, (_, index) => {
    const start = range.from;
    const [year, month, day] = start.split("-").map(Number);
    const value = new Date(Date.UTC(year, month - 1, day + index));
    return value.toISOString().slice(0, 10);
  }) : [];
  const cells = view === "month" ? monthCells : view === "week" ? weekCells : view === "day" ? [anchorDate] : [];
  const heading = view === "year" ? dateLabel(anchorDate, { year: "numeric" })
    : view === "month" ? dateLabel(anchorDate, { month: "long", year: "numeric" })
      : view === "week" ? `${dateLabel(range.from, { day: "numeric", month: "short" })} – ${dateLabel(range.to, { day: "numeric", month: "short", year: "numeric" })}`
        : dateLabel(anchorDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" });
  const weekdays = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
  const months = Array.from({ length: 12 }, (_, index) => `${anchorDate.slice(0, 4)}-${String(index + 1).padStart(2, "0")}-01`);

  const selectedBucket = buckets.get(anchorDate);
  return <section aria-labelledby="attendance-calendar-title" className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Consulta por fecha</p><h2 id="attendance-calendar-title" className="mt-1 text-base font-bold text-slate-950">Calendario laboral</h2></div>
      <div role="group" aria-label="Vista del calendario" className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">{(Object.keys(viewLabels) as AttendanceCalendarView[]).map((item) => <button key={item} type="button" aria-pressed={view === item} onClick={() => changeView(item)} className={`min-h-9 rounded-lg px-3 text-xs font-semibold ${view === item ? "bg-white text-blue-900 shadow-sm" : "text-slate-600 hover:bg-white/70"}`}>{viewLabels[item]}</button>)}</div>
    </div>
    <div className="mt-4 flex items-center justify-between gap-3 border-y border-slate-100 py-3">
      <button type="button" aria-label={`Periodo anterior: ${viewLabels[view].toLowerCase()}`} onClick={() => navigate(-1)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"><ArrowLeft size={16} /></button>
      <h3 aria-live="polite" className="text-center text-sm font-semibold capitalize text-slate-800">{heading}</h3>
      <button type="button" aria-label={`Periodo siguiente: ${viewLabels[view].toLowerCase()}`} onClick={() => navigate(1)} className="inline-flex min-h-10 min-w-10 items-center justify-center rounded-lg border border-slate-200 text-slate-700 hover:bg-slate-50"><ArrowRight size={16} /></button>
    </div>
    {loading ? <div aria-busy="true" aria-label="Cargando calendario laboral" className="grid min-h-44 place-items-center text-sm text-slate-500"><span className="inline-flex items-center gap-2"><LoaderCircle size={17} className="animate-spin" />Consultando fechas con los filtros aplicados…</span></div>
      : unavailable ? <div role={error ? "alert" : "status"} className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">{resourceLimit ? "Vista temporal no disponible por límite de consulta." : error ? "No fue posible cargar el calendario." : "Agrupación no disponible."}</p><p className="mt-1 text-xs">{error || "No se muestran datos parciales. Cambia a un periodo menor o a una vista más amplia."}</p>{error && !sharesSummary ? <button type="button" onClick={() => { setRequest(null); setRetry((value) => value + 1); }} className="mt-3 min-h-9 rounded-lg border border-amber-300 bg-white px-3 text-xs font-semibold">Reintentar calendario</button> : null}</div>
        : view === "year" ? <div className="mt-4 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">{months.map((month) => {
          const bucket = buckets.get(month);
          const count = bucket?.attendance_registered_days ?? bucket?.attendance_registered ?? 0;
          const future = month.slice(0, 7) > today.slice(0, 7);
          const punctuality = bucket?.punctuality_denominator ? `${bucket.late_sessions} retardos verificables` : "Retardos no disponibles";
          return <button key={month} type="button" onClick={() => setPosition({ key: positionKey, date: month, view: "month" })} className="min-h-24 rounded-xl border border-slate-200 p-3 text-left hover:border-blue-300 hover:bg-blue-50/40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600"><span className="block text-sm font-semibold capitalize text-slate-800">{dateLabel(month, { month: "long" })}</span><span className="mt-2 block text-xs text-slate-600">{bucket ? `${count} asistencias · ${punctuality}` : future ? "Fecha futura" : "Sin registros conservados"}</span><span className="mt-1 block text-[11px] text-slate-500">{bucket ? `${bucket.complete_sessions ?? 0} completas · ${bucket.incomplete_sessions ?? bucket.incomplete_days ?? 0} incompletas` : future ? "Sin datos futuros" : "Sin evidencia para clasificar"}</span>{bucket?.possible_absences ? <span className="mt-1 block text-[10px] font-medium text-amber-800">{bucket.possible_absences} posibles · no confirmadas</span> : null}</button>;
        })}</div>
          : <>
            {view === "month" ? <div className="mt-4 grid grid-cols-7 gap-1" aria-label="Días de la semana">{weekdays.map((weekday) => <div key={weekday} aria-hidden="true" className="py-2 text-center text-[10px] font-bold uppercase text-slate-500">{weekday}</div>)}</div> : null}
            <div className={`mt-1 grid min-w-0 gap-1 ${view === "day" ? "grid-cols-1" : "grid-cols-7"}`} role="group" aria-label={view === "month" ? "Calendario del mes" : view === "week" ? "Jornadas de la semana" : "Jornada del día"}>
              {cells.map((date, index) => {
                if (!date) return <div key={`empty-${index}`} aria-hidden="true" className="min-h-10" />;
                const bucket = buckets.get(date);
                const mandatoryRestDay = mexicanMandatoryRestDay(date);
                const sunday = isMexicanSunday(date);
                const future = date > today;
                const active = date === anchorDate;
                const punctuality = bucket?.punctuality_denominator ? `${bucket.late_sessions ?? 0} retardos verificables` : "Retardos no disponibles";
                const laborDescription = bucket ? `${bucket.scheduled_verifiable ?? 0} jornadas programadas verificables, ${bucket.exigible_days ?? 0} exigibles, ${bucket.possible_absences ?? 0} posibles faltas no confirmadas, ${bucket.justified_absences ?? 0} ausencias justificadas, ${bucket.authorized_exception_days ?? 0} excepciones autorizadas, ${bucket.partial_exception_days ?? 0} excepciones parciales, ${bucket.registered_incapacity_days ?? 0} incapacidades registradas, ${bucket.non_working_days ?? 0} días no laborables, ${bucket.insufficient_days ?? 0} con información insuficiente y ${bucket.contradictory_days ?? 0} contradictorios` : "Sin evidencia laboral conservada; no implica falta";
                const attendanceCount = bucket?.attendance_registered_days ?? bucket?.attendance_registered ?? 0;
                const complete = bucket?.complete_sessions ?? 0;
                const incomplete = bucket?.incomplete_sessions ?? bucket?.incomplete_days ?? 0;
                const worked = bucket?.worked_minutes ?? 0;
                return <button key={date} type="button" aria-label={`${dateLabel(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}. ${mandatoryRestDay?.label ?? (sunday ? "Domingo; el trabajo dominical se distingue del descanso semanal asignado" : "")}. ${future ? "Fecha futura" : bucket ? `${attendanceCount} asistencias, ${punctuality}, ${complete} jornadas completas, ${incomplete} incompletas, ${duration(worked)} horas confirmadas. ${laborDescription}` : "Sin evidencia conservada; no representa una falta"}. Consultar jornadas.`} aria-current={active ? "date" : undefined} onClick={() => selectDate(date)} className={`min-w-0 min-h-16 break-words rounded-lg border p-1.5 text-left align-top focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-20 sm:p-2 ${active ? "border-blue-400 bg-blue-50/70" : "border-slate-200 hover:border-blue-300 hover:bg-blue-50/30"}`}>
                  <span className="flex min-w-0 flex-col items-start gap-1"><span className="text-xs font-bold text-slate-800">{dateLabel(date, { day: "numeric" })}</span>{future ? <span className="text-[8px] leading-tight text-slate-500">F</span> : !bucket ? <span aria-hidden="true" className="text-[8px] leading-tight text-slate-500">—</span> : null}</span>
                  {mandatoryRestDay ? <span className="mt-1 block truncate text-[8px] font-semibold text-rose-800 sm:text-[9px]" title={mandatoryRestDay.label}>Obligatorio</span> : sunday ? <span className="mt-1 block text-[8px] text-slate-600">Domingo</span> : null}
                  {bucket ? <span aria-hidden="true" className="mt-1.5 block text-[9px] leading-4 text-slate-600 sm:text-[10px]">{attendanceCount} asist. <span className="hidden sm:inline">· </span>{complete} comp. / {incomplete} inc.</span> : null}
                </button>;
              })}
            </div>
            <section aria-live="polite" aria-label="Detalle de la fecha seleccionada" className="mt-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3">
              <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Fecha seleccionada</p><h4 className="mt-0.5 text-sm font-semibold capitalize text-slate-900">{dateLabel(anchorDate, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</h4></div><button type="button" onClick={() => onSelectDate(anchorDate)} className="min-h-9 rounded-lg bg-[#14264a] px-3 text-xs font-semibold text-white hover:bg-blue-900">Ver jornadas</button></div>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate-600">{anchorDate > today ? <span>Fecha futura</span> : selectedBucket ? <><span>{selectedBucket.attendance_registered_days ?? selectedBucket.attendance_registered ?? 0} asistencias</span><span>{selectedBucket.complete_sessions ?? 0} completas · {selectedBucket.incomplete_sessions ?? selectedBucket.incomplete_days ?? 0} incompletas</span><span>{duration(selectedBucket.worked_minutes ?? 0)} confirmadas</span><span>{selectedBucket.punctuality_denominator ? `${selectedBucket.late_sessions ?? 0} retardos verificables` : "Retardos no disponibles"}</span><span className="text-amber-800">{selectedBucket.possible_absences ?? 0} posibles · no confirmadas</span></> : <span>Sin registros conservados. Un día vacío no representa una falta.</span>}</div>
            </section>
          </>}
    <p className="mt-3 text-[10px] text-slate-500">Festivos federales conforme al Art. 74; los domingos se identifican aparte del descanso semanal asignado. No hay un calendario electoral configurado; los días no laborables registrados se conservan como excepciones sin atribuirles un tipo electoral. Fechas basadas en `local_work_date`; un día sin evidencia no implica falta.</p>
  </section>;
}

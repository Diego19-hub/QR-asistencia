"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, ArrowRight, CalendarDays, LoaderCircle } from "lucide-react";

import type { AttendanceHistoryFilters, AttendanceCalendarView } from "@/lib/attendance/history-period";
import { attendanceCalendarMonthGrid, attendanceCalendarRange, shiftAttendanceCalendarDate } from "@/lib/attendance/history-period";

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

  return <section aria-labelledby="attendance-calendar-title" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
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
                const future = date > today;
                const active = date === anchorDate;
                const punctuality = bucket?.punctuality_denominator ? `${bucket.late_sessions ?? 0} retardos verificables` : "Retardos no disponibles";
                const laborDescription = bucket ? `${bucket.scheduled_verifiable ?? 0} jornadas programadas verificables, ${bucket.exigible_days ?? 0} exigibles, ${bucket.possible_absences ?? 0} posibles faltas no confirmadas, ${bucket.justified_absences ?? 0} ausencias justificadas, ${bucket.authorized_exception_days ?? 0} excepciones autorizadas, ${bucket.partial_exception_days ?? 0} excepciones parciales, ${bucket.registered_incapacity_days ?? 0} incapacidades registradas, ${bucket.non_working_days ?? 0} días no laborables, ${bucket.insufficient_days ?? 0} con información insuficiente y ${bucket.contradictory_days ?? 0} contradictorios` : "Sin evidencia laboral conservada; no implica falta";
                const attendanceCount = bucket?.attendance_registered_days ?? bucket?.attendance_registered ?? 0;
                const complete = bucket?.complete_sessions ?? 0;
                const incomplete = bucket?.incomplete_sessions ?? bucket?.incomplete_days ?? 0;
                const worked = bucket?.worked_minutes ?? 0;
                return <button key={date} type="button" aria-label={`${dateLabel(date, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}. ${future ? "Fecha futura" : bucket ? `${attendanceCount} asistencias, ${punctuality}, ${complete} jornadas completas, ${incomplete} incompletas, ${duration(worked)} trabajadas. ${laborDescription}` : "Sin evidencia conservada; no representa una falta"}. Consultar jornadas.`} aria-current={active ? "date" : undefined} onClick={() => selectDate(date)} className={`min-w-0 min-h-24 break-words rounded-lg border p-1 text-left align-top focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-600 sm:min-h-28 sm:p-2 ${active ? "border-blue-400 bg-blue-50/70" : "border-slate-200 hover:border-blue-300 hover:bg-blue-50/30"}`}>
                  <span className="flex min-w-0 flex-col items-start gap-1"><span className="text-xs font-bold text-slate-800">{dateLabel(date, { day: "numeric" })}</span>{future ? <span className="text-[8px] leading-tight text-slate-500">F</span> : !bucket ? <span aria-hidden="true" className="text-[8px] leading-tight text-slate-500">—</span> : null}</span>
                  {bucket ? <><span aria-hidden="true" className="mt-2 block space-y-1 text-[8px] leading-tight text-slate-600 sm:hidden"><span className="block">A{attendanceCount} · R{bucket.punctuality_denominator ? bucket.late_sessions ?? 0 : "ND"}</span><span className="block">C{complete}/I{incomplete}</span><span className="block">P{bucket.scheduled_verifiable ?? 0}/E{bucket.exigible_days ?? 0}</span><span className="block">P?{bucket.possible_absences ?? 0} · J{bucket.justified_absences ?? 0} · EA{bucket.authorized_exception_days ?? 0}</span></span><span className="mt-2 hidden space-y-1 text-[10px] leading-tight text-slate-600 sm:block"><span className="block">{attendanceCount} asistencias · {punctuality}</span><span className="block">{bucket.scheduled_verifiable ?? 0} programadas verificables · {bucket.exigible_days ?? 0} exigibles</span><span className="block">{complete} completas · {incomplete} incompletas · {duration(worked)} trabajadas</span><span className="block text-amber-800">{bucket.possible_absences ?? 0} posibles · no confirmadas · {bucket.justified_absences ?? 0} justificadas</span><span className="block">{bucket.authorized_exception_days ?? 0} excepciones autorizadas · {bucket.partial_exception_days ?? 0} parciales · {bucket.registered_incapacity_days ?? 0} incapacidades registradas</span><span className="block">{bucket.non_working_days ?? 0} no laborables · {bucket.insufficient_days ?? 0} insuficientes · {bucket.contradictory_days ?? 0} contradictorios</span></span></> : null}
                </button>;
              })}
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-50 p-3"><p aria-live="polite" className="inline-flex items-center gap-2 text-xs text-slate-600"><CalendarDays size={15} aria-hidden="true" />{view === "day" ? "Día seleccionado" : "Selecciona una fecha para ver sus jornadas"}. Los días vacíos no representan faltas.</p><button type="button" onClick={() => onSelectDate(anchorDate)} className="min-h-10 rounded-lg bg-[#14264a] px-3 text-xs font-semibold text-white hover:bg-blue-900">Consultar jornadas del {dateLabel(anchorDate, { day: "numeric", month: "short" })}</button></div>
            <p className="mt-2 text-[10px] text-slate-500 sm:hidden">A asistencias · R retardos · C completas · I incompletas · P programadas · E exigibles · P? posibles no confirmadas · J justificadas · ND no disponible. Sin datos conservados no significa falta.</p>
          </>}
    <p className="mt-3 text-[10px] text-slate-500">Fechas basadas en `local_work_date`; los turnos nocturnos conservan la fecha laboral original. No se presume jornada obligatoria en fines de semana o festivos.</p>
  </section>;
}

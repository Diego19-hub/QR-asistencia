"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, ArrowRight, CalendarDays, Check, Clock3, LoaderCircle, RefreshCw, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { useAdminContext } from "@/components/admin/admin-context";
import { AttendanceCalendar } from "@/components/attendance/attendance-calendar";
import { AttendanceCorrectionsPanel } from "@/components/attendance/attendance-corrections-panel";
import { OwnerDirectAttendanceWizard } from "@/components/attendance/owner-direct-attendance-wizard";
import { dateInTimeZone, formatInTimeZone } from "@/lib/datetime";
import { attendanceHistoryRange, initialAttendanceHistoryFilters, suggestAttendanceHistoryGrouping, type AttendanceHistoryFilters, type AttendanceHistoryGrouping, type AttendanceHistoryPeriod } from "@/lib/attendance/history-period";
import { getAttendanceStatus } from "@/lib/attendance/presentation";
import { useVisibleRefresh } from "@/lib/attendance/use-visible-refresh";

type Branch = { id: string; name: string; timezone: string };
type EmployeeOption = { id: string; employeeNumber: string; name: string; branchId: string | null; active?: boolean };
type EmployeeDirectoryOption = { id: string; employee_number: string; first_name: string; last_name: string; active: boolean; branch_id: string | null };
type AttendanceItem = {
  session_id: string; employee_id: string; local_work_date: string; timezone: string; sourceKind?: "qr_scan" | "agreed_correction" | "owner_direct"; employeeAcknowledgementStatus?: "pending" | "confirmed" | null;
  scheduled_minutes: number | null; presence_minutes: number; all_break_minutes: number;
  non_work_break_minutes: number; effective_work_minutes: number | null; schedule_delta_minutes: number | null;
  lateness_minutes: number | null; early_departure_minutes: number | null; detected_overtime_minutes: number | null;
  status: "open" | "closed" | "pending_review"; startedAt: string; endedAt: string | null; scheduledStartAt: string | null; scheduledEndAt: string | null;
  branchId: string; branchName: string; branchTimezone: string; hasIncompleteBreaks: boolean;
  classification: "open" | "pending_review" | "incomplete" | "unscheduled" | "closed";
  employee: { id: string; employeeNumber: string; name: string; isActive: boolean };
};
type Payload = { from: string; to: string; today: string; branches: Branch[]; employees: EmployeeOption[]; employeeOptionsTruncated: boolean; items: AttendanceItem[]; truncated: boolean; pagination: { pageSize: number; hasMore: boolean; nextCursor: string | null }; error?: { message?: string }; summary: { sessions: number; employees: number; open: number; closed: number; incomplete: number; unscheduled: number; incidents: number; presenceMinutes: number; effectiveMinutes: number } };
type HistoricalSummary = {
  status: "complete" | "resource_limit";
  computed_at: string;
  coverage: { from: string | null; to: string | null; sessions: number };
  metrics: {
    total_sessions: number; attendance_registered: number; complete_sessions: number; incomplete_sessions: number;
    punctuality: { percentage: number | null; on_time: number; late: number; denominator: number; excluded: number; exclusions: { missing_historical_schedule: number; missing_historical_tolerance: number } };
    worked_minutes: number; break_minutes: number; detected_overtime_minutes: number; authorized_overtime_minutes: number | null;
    employees_with_records: number; absences: null; attendance_percentage: number | null;
    scheduled_verifiable_days: number; exigible_days: number; attendance_registered_days: number;
    incomplete_days: number; justified_absences: number; authorized_exception_days: number; partial_exception_days: number;
    possible_absences: number; non_working_days: number; insufficient_information_days: number;
    contradictory_days: number; registered_incapacity_days: number; future_days_excluded: number;
    in_progress_days_excluded: number; attendance_percentage_detail: {
      numerator: number; denominator: number; formula: string; excluded_future: number;
      excluded_in_progress: number; excluded_justified_or_nonworking: number; unreliable_due_days: number;
    };
  };
  unavailable_indicators: { absences: string; attendance_percentage: string | null; confirmed_absences?: string; authorized_overtime_minutes: string | null };
  series: { group_by: "day" | "week" | "month" | "year"; status: "complete" | "resource_limit"; items: Array<{ period_start: string; sessions: number; attendance_registered: number; complete_sessions: number; incomplete_sessions: number; late_sessions: number; punctuality_denominator: number; worked_minutes: number; break_minutes: number; detected_overtime_minutes: number; authorized_overtime_minutes: number | null }> };
  error?: { message?: string };
};
type EmployeePickerPayload = { items: EmployeeDirectoryOption[]; pagination: { page: number; pageSize: number; total: number; pages: number }; error?: { message?: string } };
type EmployeeDossier = { id: string; employeeNumber: string; name: string; active: boolean; currentBranch: { id: string; name: string; active: boolean } | null; hiredOn: string | null; position: string | null; coverage: { firstWorkDate: string | null; lastWorkDate: string | null } };
type DossierTab = "summary" | "history" | "events" | "calendar";
type Detail = {
  session: { id: string; local_work_date: string; timezone: string; status: "open" | "closed" | "pending_review"; original_status: "open" | "closed" | "pending_review"; original_started_at: string | null; original_ended_at: string | null; started_at: string | null; ended_at: string | null; scheduled_start_at: string | null; scheduled_end_at: string | null; origin_kind?: "qr_scan" | "agreed_correction" | "owner_direct"; correction_evidence_summary?: string | null };
  employee: { id: string; employeeNumber: string; name: string };
  branch: { id: string; name: string; timezone: string };
  correction: { applied: boolean; resolutionId: string | null };
  effectiveEvents: Array<{ event_type: string; occurred_at: string }>;
  effectiveBreaks: Array<{ break_rule_id: string | null; counts_as_work: boolean; started_at: string; ended_at: string | null; is_incomplete?: boolean }>;
  totals: { scheduled_minutes: number | null; presence_minutes: number; all_break_minutes: number; non_work_break_minutes: number; effective_work_minutes: number | null; schedule_delta_minutes: number | null; lateness_minutes: number | null; early_departure_minutes: number | null; detected_overtime_minutes: number | null; has_incomplete_breaks: boolean };
  events: Array<{ id: string; event_type: string; occurred_at: string; sequence_no: number }>;
  breaks: Array<{ id: string; started_at: string | null; ended_at: string | null; counts_as_work: boolean; is_incomplete: boolean; rule: { name: string; code: string } | null }>;
};
type AttendanceRequest = { key: string; status: "loading" } | { key: string; status: "success"; data: Payload } | { key: string; status: "error"; message: string };
type HistoricalSummaryRequest = { key: string; status: "loading" } | { key: string; status: "success"; data: HistoricalSummary } | { key: string; status: "error"; message: string; resourceLimit?: boolean };
type DetailRequest = { key: string; status: "loading" } | { key: string; status: "success"; data: Detail } | { key: string; status: "error"; message: string };
const duration = (value: number | null | undefined) => value == null ? "—" : `${Math.floor(value / 60)} h ${String(value % 60).padStart(2, "0")} min`;
const laborTimeLabel = (status: "open" | "closed" | "pending_review", incompleteBreak: boolean, value: number | null | undefined) => status === "pending_review" ? "No confirmado · pendiente de revisión" : status === "open" ? "Pendiente de cierre" : incompleteBreak ? "No disponible · descanso incompleto" : duration(value);
const inputClass = "h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm text-slate-700 outline-none focus:border-blue-400 focus:ring-4 focus:ring-blue-100";
const groupLabels = { day: "Día", week: "Semana", month: "Mes", year: "Año" } as const;
const formatDateTick = (value: string) => new Intl.DateTimeFormat("es-MX", { day: "2-digit", month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(`${value}T12:00:00Z`));
const statusText = { open: "En curso", pending_review: "Pendiente de revisión", incomplete: "Descanso incompleto", unscheduled: "Sin horario programado", closed: "Terminada" };
const statusStyle = { open: "border border-blue-200 bg-blue-50 text-blue-950", pending_review: "border border-amber-300 bg-amber-50 text-amber-950", incomplete: "border border-amber-300 bg-amber-50 text-amber-950", unscheduled: "border border-slate-300 bg-slate-100 text-slate-800", closed: "border border-emerald-200 bg-emerald-50 text-emerald-950" };
const eventText: Record<string, string> = { clock_in: "Entrada", break_start: "Inicio del descanso", break_end: "Fin del descanso", clock_out: "Salida" };
function classify(item: AttendanceItem) {
  const status = statusText[getAttendanceStatus({ status: item.status, incompleteBreaks: item.hasIncompleteBreaks, scheduledMinutes: item.scheduled_minutes })];
  if (item.sourceKind !== "owner_direct") return status;
  return `${status} · ${item.employeeAcknowledgementStatus === "confirmed" ? "Persona empleada conforme" : "Conformidad pendiente"}`;
}

export function AttendanceManagement() {
  const { company } = useAdminContext();
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const serializedSearch = searchParams.toString();
  const [filters, setFilters] = useState<AttendanceHistoryFilters>(() => initialAttendanceHistoryFilters(new URLSearchParams(serializedSearch)));
  const [applied, setApplied] = useState<AttendanceHistoryFilters>(() => initialAttendanceHistoryFilters(new URLSearchParams(serializedSearch)));
  const [chartGrouping, setChartGrouping] = useState<AttendanceHistoryGrouping>(() => suggestAttendanceHistoryGrouping(initialAttendanceHistoryFilters(new URLSearchParams(serializedSearch))));
  const [request, setRequest] = useState<AttendanceRequest | null>(null);
  const [historicalSummaryRequest, setHistoricalSummaryRequest] = useState<HistoricalSummaryRequest | null>(null);
  const [pageCursors, setPageCursors] = useState<Array<string | null>>([null]);
  const [pageIndex, setPageIndex] = useState(0);
  const [retry, setRetry] = useState(0);
  const [summaryRetry, setSummaryRetry] = useState(0);
  const [detailId, setDetailId] = useState("");
  const [detailRequest, setDetailRequest] = useState<DetailRequest | null>(null);
  const [detailRetry, setDetailRetry] = useState(0);
  const [dossierEmployeeId, setDossierEmployeeId] = useState(() => initialAttendanceHistoryFilters(new URLSearchParams(serializedSearch)).employeeId);
  const [dossierTab, setDossierTab] = useState<DossierTab>("summary");
  const [dossierRequest, setDossierRequest] = useState<{ key: string; item?: EmployeeDossier; error?: string } | null>(null);
  const [dossierRetry, setDossierRetry] = useState(0);
  const refreshAppliedProjection = () => {
    setRetry((value) => value + 1);
    setSummaryRetry((value) => value + 1);
  };
  useVisibleRefresh(refreshAppliedProjection);

  const params = useMemo(() => {
    const value = new URLSearchParams({ companyId: company.companyId, period: applied.period, status: applied.status, employeeStatus: applied.employeeStatus, pageSize: "50", includeEmployees: "false" });
    if (applied.from) value.set("from", applied.from);
    if (applied.to) value.set("to", applied.to);
    if (applied.branchId) value.set("branchId", applied.branchId);
    if (applied.employeeId) value.set("employeeId", applied.employeeId);
    const cursor = pageCursors[pageIndex];
    if (cursor) value.set("cursor", cursor);
    return value;
  }, [applied, company.companyId, pageCursors, pageIndex]);
  const requestUrl = `/api/attendance?${params}`;
  const historicalSummaryParams = useMemo(() => {
    const value = new URLSearchParams({ companyId: company.companyId, period: applied.period, status: applied.status, employeeStatus: applied.employeeStatus, groupBy: chartGrouping });
    if (applied.from) value.set("from", applied.from);
    if (applied.to) value.set("to", applied.to);
    if (applied.branchId) value.set("branchId", applied.branchId);
    if (applied.employeeId) value.set("employeeId", applied.employeeId);
    return value;
  }, [applied, chartGrouping, company.companyId]);
  const historicalSummaryUrl = `/api/attendance/summary?${historicalSummaryParams}`;
  const currentRequest = request?.key === requestUrl ? request : null;
  const data = currentRequest?.status === "success" ? currentRequest.data : null;
  const loading = !currentRequest || currentRequest.status === "loading";
  const error = currentRequest?.status === "error" ? currentRequest.message : "";
  const currentHistoricalSummaryRequest = historicalSummaryRequest?.key === historicalSummaryUrl ? historicalSummaryRequest : null;
  const historicalSummary = currentHistoricalSummaryRequest?.status === "success" ? currentHistoricalSummaryRequest.data : null;
  const historicalSummaryLoading = !currentHistoricalSummaryRequest || currentHistoricalSummaryRequest.status === "loading";
  const historicalSummaryError = currentHistoricalSummaryRequest?.status === "error" ? currentHistoricalSummaryRequest.message : "";
  const historicalSummaryResourceLimit = currentHistoricalSummaryRequest?.status === "error" && currentHistoricalSummaryRequest.resourceLimit === true;
  const detailKey = detailId ? `${company.companyId}:${detailId}` : "";
  const currentDetailRequest = detailRequest?.key === detailKey ? detailRequest : null;
  const detail = currentDetailRequest?.status === "success" ? currentDetailRequest.data : null;
  const detailError = currentDetailRequest?.status === "error" ? currentDetailRequest.message : "";
  const detailLoading = Boolean(detailId) && (!currentDetailRequest || currentDetailRequest.status === "loading");
  const dossierKey = dossierEmployeeId ? `${company.companyId}:${dossierEmployeeId}:${applied.branchId}` : "";
  const currentDossierRequest = dossierRequest?.key === dossierKey ? dossierRequest : null;
  const dossier = currentDossierRequest?.item ?? null;

  useEffect(() => {
    const controller = new AbortController();
    void fetch(requestUrl, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as Payload;
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar las asistencias.");
        if (!controller.signal.aborted) setRequest({ key: requestUrl, status: "success", data: body });
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setRequest({ key: requestUrl, status: "error", message: reason instanceof Error ? reason.message : "No fue posible cargar las asistencias." }); });
    return () => controller.abort();
  }, [requestUrl, retry]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(historicalSummaryUrl, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as HistoricalSummary;
        if (!response.ok) {
          if (!controller.signal.aborted) setHistoricalSummaryRequest({ key: historicalSummaryUrl, status: "error", message: body.error?.message ?? "No fue posible calcular el resumen histórico.", resourceLimit: body.status === "resource_limit" });
          return;
        }
        if (!controller.signal.aborted) setHistoricalSummaryRequest({ key: historicalSummaryUrl, status: "success", data: body });
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setHistoricalSummaryRequest({ key: historicalSummaryUrl, status: "error", message: reason instanceof Error ? reason.message : "No fue posible calcular el resumen histórico." }); });
    return () => controller.abort();
  }, [historicalSummaryUrl, summaryRetry]);

  useEffect(() => {
    if (!detailId) return;
    const controller = new AbortController();
    void fetch(`/api/attendance/${encodeURIComponent(detailId)}?companyId=${encodeURIComponent(company.companyId)}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as Detail & { error?: { message?: string } };
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible consultar el detalle.");
        if (!controller.signal.aborted) setDetailRequest({ key: detailKey, status: "success", data: body });
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setDetailRequest({ key: detailKey, status: "error", message: reason instanceof Error ? reason.message : "No fue posible consultar el detalle." }); });
    return () => controller.abort();
  }, [company.companyId, detailId, detailKey, detailRetry]);

  useEffect(() => {
    if (!dossierEmployeeId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ companyId: company.companyId });
    if (applied.branchId) params.set("branchId", applied.branchId);
    void fetch(`/api/attendance/employees/${encodeURIComponent(dossierEmployeeId)}?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as { item?: EmployeeDossier; error?: { message?: string } };
        if (!response.ok || !body.item) throw new Error(body.error?.message ?? "No fue posible cargar el expediente.");
        if (!controller.signal.aborted) setDossierRequest({ key: dossierKey, item: body.item });
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setDossierRequest({ key: dossierKey, error: reason instanceof Error ? reason.message : "No fue posible cargar el expediente." }); });
    return () => controller.abort();
  }, [applied.branchId, company.companyId, dossierEmployeeId, dossierKey, dossierRetry]);

  function applyFilters(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const effectiveFilters = filters.period === "historical"
      ? { ...filters, from: "", to: filters.to || currentWorkDate(filters.branchId) }
      : { ...filters, to: filters.to || currentWorkDate(filters.branchId) };
    setFilters(effectiveFilters); setApplied(effectiveFilters); setChartGrouping(suggestAttendanceHistoryGrouping(effectiveFilters)); setPageCursors([null]); setPageIndex(0); setDetailId("");
    const query = new URLSearchParams(serializedSearch);
    for (const key of ["period", "from", "to", "branchId", "employeeId", "employeeStatus", "status"]) query.delete(key);
    for (const [key, value] of Object.entries(effectiveFilters)) if (value) query.set(key, value);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }
  function exportLink(format: "pdf" | "xlsx") {
    const params = new URLSearchParams({
      format, period: applied.period, to: applied.to || data?.to || "",
      status: applied.status, employeeStatus: applied.employeeStatus,
    });
    if (applied.period !== "historical" && applied.from) params.set("from", applied.from);
    if (applied.branchId) params.set("branchId", applied.branchId);
    if (applied.employeeId) params.set("employeeId", applied.employeeId);
    return `/api/reports/export?${params.toString()}`;
  }
  function clearFilters() {
    const fresh = initialAttendanceHistoryFilters(new URLSearchParams());
    setFilters(fresh); setApplied(fresh); setChartGrouping(suggestAttendanceHistoryGrouping(fresh)); setPageCursors([null]); setPageIndex(0); setDetailId(""); setDossierEmployeeId("");
    const query = new URLSearchParams(serializedSearch);
    for (const key of ["period", "from", "to", "branchId", "employeeId", "employeeStatus", "status"]) query.delete(key);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }
  function currentWorkDate(branchId: string) {
    if (branchId) {
      const timezone = data?.branches.find((branch) => branch.id === branchId)?.timezone;
      if (timezone) return dateInTimeZone(new Date(), timezone);
    }
    if (data?.today) return data.today;
    const dates = (data?.branches ?? []).map((branch) => dateInTimeZone(new Date(), branch.timezone)).sort();
    return dates.at(-1) ?? dateInTimeZone(new Date(), "America/Mexico_City");
  }
  function setPeriod(period: AttendanceHistoryPeriod) {
    const anchor = currentWorkDate(filters.branchId);
    const range = attendanceHistoryRange(period, anchor, filters.from || data?.from || "", filters.to || data?.to || anchor);
    setFilters((current) => ({ ...current, period, ...range }));
  }
  function updateBranch(branchId: string) {
    const timezone = data?.branches.find((branch) => branch.id === branchId)?.timezone;
    const anchor = timezone ? dateInTimeZone(new Date(), timezone) : currentWorkDate("");
    const range = filters.period === "historical"
      ? attendanceHistoryRange("historical", anchor)
      : filters.period === "custom"
        ? { from: filters.from, to: filters.to || anchor }
        : attendanceHistoryRange(filters.period, anchor);
    setFilters((current) => ({ ...current, branchId, employeeId: dossierEmployeeId || "", ...range }));
  }
  function openDetail(id: string) { setDetailId(id); }
  function closeDetail() { setDetailId(""); }
  function openEmployeeDossier(id: string) {
    const next = { ...filters, employeeId: id };
    setFilters(next); setApplied(next); setPageCursors([null]); setPageIndex(0); setDetailId(""); setDossierEmployeeId(id); setDossierTab("summary");
    const query = new URLSearchParams(serializedSearch);
    query.set("employeeId", id);
    if (next.employeeStatus === "all") query.delete("employeeStatus"); else query.set("employeeStatus", next.employeeStatus);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }
  function closeEmployeeDossier() {
    setDossierEmployeeId(""); setDetailId("");
    const next = { ...applied, employeeId: "" };
    setFilters(next); setApplied(next); setPageCursors([null]); setPageIndex(0);
    const query = new URLSearchParams(serializedSearch); query.delete("employeeId");
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
  }
  function selectCalendarDate(date: string) {
    const next = { ...applied, period: "daily" as const, from: date, to: date };
    setFilters(next); setApplied(next); setChartGrouping("day"); setPageCursors([null]); setPageIndex(0); setDetailId(""); if (dossierEmployeeId) setDossierTab("history");
    const query = new URLSearchParams(serializedSearch);
    for (const key of ["period", "from", "to", "branchId", "employeeId", "employeeStatus", "status"]) query.delete(key);
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
    window.setTimeout(() => document.getElementById("attendance-records")?.scrollIntoView({ behavior: "smooth", block: "start" }), 0);
  }

  function onDirectAttendanceCreated(workDate: string, branchId: string) {
    const next: AttendanceHistoryFilters = { ...applied, period: "daily", from: workDate, to: workDate, branchId, employeeId: "", status: "all" };
    setFilters(next); setApplied(next); setChartGrouping("day"); setPageCursors([null]); setPageIndex(0); setDetailId(""); setDossierEmployeeId("");
    const query = new URLSearchParams(serializedSearch);
    for (const key of ["period", "from", "to", "branchId", "employeeId", "status"]) query.delete(key);
    for (const [key, value] of Object.entries(next)) if (value) query.set(key, value);
    router.replace(`${pathname}?${query.toString()}`, { scroll: false });
    refreshAppliedProjection();
  }

  const hasNarrowingFilters = Boolean(applied.branchId || applied.employeeId || applied.employeeStatus !== "all" || applied.status !== "all");

  return <section className="space-y-5 sm:space-y-7">
    <header className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:flex-row sm:items-center sm:justify-between sm:p-6"><div><p className="text-xs font-bold uppercase tracking-[.16em] text-blue-700">Control de jornada</p><h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-950 sm:text-3xl">Asistencias</h1><p className="mt-1 max-w-2xl text-sm leading-6 text-slate-600">Consulta jornadas, detecta incidencias y revisa la evidencia laboral en un solo lugar.</p></div><div className="flex flex-wrap items-center gap-2"><OwnerDirectAttendanceWizard companyId={company.companyId} branches={data?.branches ?? []} onCreated={onDirectAttendanceCreated} /><button type="button" onClick={() => { setFilters({ ...filters, status: "incidents" }); setApplied({ ...applied, status: "incidents" }); setPageCursors([null]); setPageIndex(0); document.getElementById("attendance-records")?.scrollIntoView({ behavior: "smooth", block: "start" }); }} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-[#14264a] px-4 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><TriangleAlert size={16} aria-hidden="true" />Revisar incidencias</button><div aria-label="Los registros originales están protegidos contra edición" className="inline-flex min-h-10 items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-800"><ShieldCheck size={16} aria-hidden="true" /><span>Registros protegidos</span></div></div></header>
    <nav aria-label="Navegación de asistencias" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1"><a href="#attendance-summary" className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-800">Resumen</a><a href="#attendance-records" className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-800">Jornadas</a><a href="#attendance-calendar" className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-800">Calendario</a><a href="#attendance-corrections-title" className="inline-flex min-h-10 shrink-0 items-center rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:border-blue-300 hover:text-blue-800">Correcciones y disputas</a></nav>

    {dossierEmployeeId ? <section aria-labelledby="employee-dossier-title" className="rounded-2xl border border-blue-100 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Expediente individual · información actual</p><h2 id="employee-dossier-title" className="mt-1 text-xl font-bold text-slate-950">{dossier?.name ?? (currentDossierRequest?.error ? "Expediente no disponible" : "Cargando expediente…")}</h2>{dossier ? <p className="mt-1 text-xs text-slate-600">No. {dossier.employeeNumber} · {dossier.active ? "Activo actualmente" : "Inactivo actualmente"} · Sucursal actual: {dossier.currentBranch?.name ?? "No disponible"}</p> : currentDossierRequest?.error ? <div className="mt-1 flex flex-wrap items-center gap-2"><p role="alert" className="text-xs text-rose-700">{currentDossierRequest.error}</p><button type="button" onClick={() => { setDossierRequest(null); setDossierRetry((value) => value + 1); }} className="min-h-9 rounded-lg border border-rose-200 px-3 text-xs font-semibold text-rose-800">Reintentar</button></div> : null}</div><button type="button" onClick={closeEmployeeDossier} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700">Cerrar expediente</button></div>
      {dossier ? <div className="mt-3 grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-4"><p className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">Puesto</span><strong className="mt-1 block text-slate-800">{dossier.position ?? "No disponible en los datos conservados"}</strong></p><p className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">Fecha de ingreso</span><strong className="mt-1 block text-slate-800">{dossier.hiredOn ?? "No disponible"}</strong></p><p className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">Primer registro conservado</span><strong className="mt-1 block text-slate-800">{dossier.coverage.firstWorkDate ?? "Sin registros en este alcance"}</strong></p><p className="rounded-lg bg-slate-50 p-3"><span className="block text-slate-500">Último registro conservado</span><strong className="mt-1 block text-slate-800">{dossier.coverage.lastWorkDate ?? "Sin registros en este alcance"}</strong></p></div> : null}
      <nav aria-label="Secciones del expediente" className="mt-4 flex flex-wrap gap-2">{([ ["summary", "Resumen individual"], ["history", "Historial de jornadas"], ["events", "Movimientos originales"], ["calendar", "Calendario individual"] ] as const).map(([tab, label]) => <button key={tab} type="button" aria-pressed={dossierTab === tab} onClick={() => setDossierTab(tab)} className={`min-h-10 rounded-lg px-3 text-xs font-semibold ${dossierTab === tab ? "bg-[#14264a] text-white" : "border border-slate-200 text-slate-700 hover:bg-slate-50"}`}>{label}</button>)}</nav>
      <p className="mt-2 text-[10px] text-slate-500">Los datos actuales del empleado se distinguen de la sucursal, horario y eventos históricos guardados por jornada.</p>
    </section> : null}

    {(!dossierEmployeeId || dossierTab === "summary") ? <section id="attendance-summary" aria-label={dossierEmployeeId ? "Resumen individual del periodo filtrado" : "Resumen de todo el periodo filtrado"} className="scroll-mt-24 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><div><h2 className="text-sm font-bold text-slate-900">{dossierEmployeeId ? "Resumen individual" : "Resumen de todo el periodo filtrado"}</h2><p className="mt-1 text-xs text-slate-500">Indicadores calculados por el servidor para todo el periodo, independientes de la página visible.</p></div>{historicalSummary?.computed_at ? <p className="text-[10px] text-slate-400">Calculado {formatInTimeZone(historicalSummary.computed_at, "UTC")} UTC</p> : null}</div>
      {historicalSummaryError ? <div role="alert" className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><span className="inline-flex items-start gap-2"><TriangleAlert size={15} className="mt-0.5 shrink-0" aria-hidden="true" />{historicalSummaryError} No se muestran totales parciales. Reduce el periodo y vuelve a consultar.</span><div className="flex gap-2"><button type="button" onClick={() => document.getElementById("history-period")?.focus()} className="min-h-9 rounded-lg border border-amber-300 bg-white px-3 font-semibold">Cambiar periodo</button><button type="button" onClick={() => { setHistoricalSummaryRequest({ key: historicalSummaryUrl, status: "loading" }); setSummaryRetry((value) => value + 1); }} className="min-h-9 rounded-lg border border-amber-300 bg-white px-3 font-semibold">Reintentar</button></div></div> : null}
      <div className="mt-3 grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
        {[
          { label: "Jornadas registradas", value: historicalSummary?.metrics.total_sessions },
          { label: "Asistencias registradas", value: historicalSummary?.metrics.attendance_registered },
          { label: "Jornadas completas", value: historicalSummary?.metrics.complete_sessions },
          { label: "Jornadas incompletas", value: historicalSummary?.metrics.incomplete_sessions },
          { label: "Puntualidad verificable", value: historicalSummary?.metrics.punctuality.percentage == null ? "No disponible" : `${historicalSummary.metrics.punctuality.percentage}%` },
          { label: "Asistencias puntuales", value: historicalSummary?.metrics.punctuality.on_time },
          { label: "Retardos verificables", value: historicalSummary?.metrics.punctuality.late },
          { label: "Horas confirmadas", value: historicalSummary ? duration(historicalSummary.metrics.worked_minutes) : undefined },
          { label: "Horas de descanso", value: historicalSummary ? duration(historicalSummary.metrics.break_minutes) : undefined },
          { label: "Horas extra detectadas", value: historicalSummary ? duration(historicalSummary.metrics.detected_overtime_minutes) : undefined },
          { label: "Horas extra autorizadas", value: !historicalSummary ? undefined : historicalSummary.metrics.authorized_overtime_minutes === null ? "No disponible" : duration(historicalSummary.metrics.authorized_overtime_minutes) },
          { label: "Empleados con registros", value: historicalSummary?.metrics.employees_with_records },
          { label: "Jornadas programadas verificables", value: historicalSummary?.metrics.scheduled_verifiable_days },
          { label: "Jornadas exigibles", value: historicalSummary?.metrics.exigible_days },
          { label: "Ausencias justificadas", value: historicalSummary?.metrics.justified_absences },
          { label: "Días con excepción autorizada", value: historicalSummary?.metrics.authorized_exception_days },
          { label: "Posibles faltas · no confirmadas", value: historicalSummary?.metrics.possible_absences, note: "La ausencia de un registro no confirma una falta laboral." },
          { label: "Excepciones parciales", value: historicalSummary?.metrics.partial_exception_days },
          { label: "Incapacidades registradas", value: historicalSummary?.metrics.registered_incapacity_days, note: "El registro de una incapacidad no la convierte por sí mismo en autorización." },
          { label: "Días no laborables verificados", value: historicalSummary?.metrics.non_working_days },
          { label: "Información insuficiente", value: historicalSummary?.metrics.insufficient_information_days },
          { label: "Días con evidencia contradictoria", value: historicalSummary?.metrics.contradictory_days },
        ].map((item, index) => <div key={item.label} className="contents">
          {[0, 4, 7, 12].includes(index) ? <h3 className="col-span-full border-b border-slate-100 pb-1 pt-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">{index === 0 ? "Jornadas" : index === 4 ? "Puntualidad" : index === 7 ? "Tiempo y cobertura" : "Contexto laboral"}</h3> : null}
          <article className="rounded-lg border border-slate-100 bg-slate-50/70 px-3 py-2"><p className="text-[10px] font-medium leading-4 text-slate-500">{item.label}</p><p className="mt-0.5 text-sm font-bold text-slate-950" aria-live="polite">{historicalSummaryLoading ? "…" : historicalSummaryError ? "—" : !historicalSummary ? "—" : item.value ?? "No disponible"}</p>{"note" in item && item.note ? <p className="mt-1 text-[10px] text-slate-600">{item.note}</p> : null}</article>
        </div>)}
      </div>
      {historicalSummary ? <div className="mt-3 space-y-1 text-[10px] text-slate-500">
        <p>Porcentaje de asistencia registrada: <strong className="text-slate-700">{historicalSummary.metrics.attendance_percentage === null ? "No disponible" : `${historicalSummary.metrics.attendance_percentage}%`}</strong>. Numerador: {historicalSummary.metrics.attendance_percentage_detail.numerator}; denominador: {historicalSummary.metrics.attendance_percentage_detail.denominator}.</p>
        {historicalSummary.unavailable_indicators.attendance_percentage ? <p role="status">Porcentaje no disponible: {historicalSummary.unavailable_indicators.attendance_percentage}</p> : null}
        <p>Exclusiones del porcentaje: {historicalSummary.metrics.attendance_percentage_detail.excluded_future} futuras, {historicalSummary.metrics.attendance_percentage_detail.excluded_in_progress} en curso, {historicalSummary.metrics.attendance_percentage_detail.excluded_justified_or_nonworking} justificadas o no laborables; {historicalSummary.metrics.attendance_percentage_detail.unreliable_due_days} jornadas exigibles con evidencia insuficiente/contradictoria.</p>
        <p>Posibles faltas son indicios no confirmados. Ausencias justificadas, excepciones parciales, incapacidades registradas, información insuficiente y contradicciones son categorías distintas.</p>
        <p>Cobertura histórica: {historicalSummary.coverage.from ? formatDateTick(historicalSummary.coverage.from) : "sin jornadas"} – {historicalSummary.coverage.to ? formatDateTick(historicalSummary.coverage.to) : "sin jornadas"} · {new Intl.NumberFormat("es-MX").format(historicalSummary.coverage.sessions)} jornadas.</p>{historicalSummary.unavailable_indicators.authorized_overtime_minutes ? <p>Horas extra autorizadas no disponibles: {historicalSummary.unavailable_indicators.authorized_overtime_minutes}</p> : null}<p>El resumen y las páginas se consultan por separado; cambios concurrentes pueden producir diferencias temporales.</p></div> : null}
    </section> : null}

    {(!dossierEmployeeId || dossierTab === "summary") ? <section aria-labelledby="attendance-evolution-title" className="space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3"><div><h2 id="attendance-evolution-title" className="text-base font-bold text-slate-900">Evolución temporal</h2><p className="mt-1 text-xs text-slate-500">Gráficas generadas desde el resumen completo del periodo.</p></div><label htmlFor="attendance-chart-grouping" className="w-full text-xs font-semibold text-slate-600 sm:w-48">Agrupar por<select id="attendance-chart-grouping" value={chartGrouping} onChange={(event) => setChartGrouping(event.target.value as HistoricalSummary["series"]["group_by"])} className={`${inputClass} mt-1`}><option value="day">Día</option><option value="week">Semana</option><option value="month">Mes</option><option value="year">Año</option></select></label></div>
      {historicalSummaryLoading ? <div aria-busy="true" aria-label="Cargando gráficas" className="grid gap-4 lg:grid-cols-2"><div className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-slate-50" /><div className="h-64 animate-pulse rounded-2xl border border-slate-200 bg-slate-50" /></div> : historicalSummaryError ? null : historicalSummary?.series.status === "resource_limit" ? <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-semibold">Esta agrupación supera el límite de 5,000 periodos.</p><p className="mt-1 text-xs">Los totales globales siguen completos; la gráfica no contiene datos parciales. Prueba una agrupación más amplia en el selector.</p></div> : historicalSummary && historicalSummary.metrics.total_sessions === 0 ? <div className="rounded-2xl border border-dashed border-slate-300 bg-white px-5 py-10 text-center"><CalendarDays className="mx-auto text-slate-300" size={26} aria-hidden="true" /><h3 className="mt-3 text-sm font-semibold text-slate-800">Sin datos para graficar</h3><p className="mt-1 text-xs text-slate-500">No hay jornadas que coincidan con los filtros aplicados.</p></div> : historicalSummary ? <div className="grid gap-4 lg:grid-cols-2">
        <article aria-label={`Gráfica de jornadas por ${groupLabels[chartGrouping]}`} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="text-sm font-bold text-slate-900">Jornadas registradas</h3><p className="mt-1 text-xs text-slate-500">Completas e incompletas por {groupLabels[chartGrouping].toLocaleLowerCase("es-MX")}.</p><div className="mt-3 h-56 w-full overflow-hidden sm:h-64"><ResponsiveContainer width="100%" height="100%"><LineChart accessibilityLayer data={historicalSummary.series.items} margin={{ top: 8, right: 12, left: -18, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="period_start" tickFormatter={formatDateTick} minTickGap={28} fontSize={10} /><YAxis allowDecimals={false} width={42} fontSize={10} /><Tooltip labelFormatter={(value) => formatDateTick(String(value))} /><Legend /><Line type="monotone" dataKey="sessions" name="Jornadas" stroke="#14264a" strokeWidth={2} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="complete_sessions" name="Completas" stroke="#0f766e" strokeWidth={2} dot={false} isAnimationActive={false} /><Line type="monotone" dataKey="incomplete_sessions" name="Incompletas" stroke="#d97706" strokeWidth={2} dot={false} isAnimationActive={false} /></LineChart></ResponsiveContainer></div><p className="sr-only">La gráfica representa jornadas totales, completas e incompletas por periodo.</p></article>
        <article aria-label={`Gráfica de horas por ${groupLabels[chartGrouping]}`} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h3 className="text-sm font-bold text-slate-900">Horas por periodo</h3><p className="mt-1 text-xs text-slate-500">Trabajo efectivo confirmado (jornadas cerradas sin descansos incompletos), descansos y horas extra por {groupLabels[chartGrouping].toLocaleLowerCase("es-MX")}.</p><div className="mt-3 h-56 w-full overflow-hidden sm:h-64"><ResponsiveContainer width="100%" height="100%"><BarChart accessibilityLayer data={historicalSummary.series.items} margin={{ top: 8, right: 12, left: -12, bottom: 4 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="period_start" tickFormatter={formatDateTick} minTickGap={28} fontSize={10} /><YAxis tickFormatter={(value) => `${Math.floor(Number(value) / 60)} h`} width={48} fontSize={10} /><Tooltip labelFormatter={(value) => formatDateTick(String(value))} formatter={(value) => duration(Number(value))} /><Legend /><Bar dataKey="worked_minutes" name="Confirmadas" fill="#2563eb" radius={[3, 3, 0, 0]} isAnimationActive={false} /><Bar dataKey="break_minutes" name="Descansos" fill="#0f766e" radius={[3, 3, 0, 0]} isAnimationActive={false} /><Bar dataKey="detected_overtime_minutes" name="Extra detectadas" fill="#d97706" radius={[3, 3, 0, 0]} isAnimationActive={false} /><Bar dataKey="authorized_overtime_minutes" name="Extra autorizadas" fill="#7c3aed" radius={[3, 3, 0, 0]} isAnimationActive={false} /></BarChart></ResponsiveContainer></div><p className="sr-only">La gráfica compara minutos confirmados de jornadas completas, descanso, horas extra detectadas y, si hay permiso, horas extra autorizadas.</p>{historicalSummary.unavailable_indicators.authorized_overtime_minutes ? <p className="mt-1 text-[10px] text-slate-500">Las autorizaciones no se muestran porque falta el permiso necesario.</p> : null}</article>
      </div> : null}
    </section> : null}

    <form onSubmit={applyFilters} className="rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
      <div className="mb-3 flex items-center justify-between gap-2"><div><h2 className="text-sm font-bold text-slate-900">Filtrar registros</h2><p className="mt-1 text-[11px] text-slate-500">Fechas según el día laboral local; las jornadas nocturnas conservan su fecha.</p></div><button type="button" onClick={() => setPeriod("daily")} className="inline-flex min-h-9 shrink-0 items-center gap-2 rounded-lg border border-blue-100 bg-blue-50 px-3 text-xs font-semibold text-blue-800 hover:bg-blue-100"><CalendarDays size={15} />Hoy</button></div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <label className="text-xs font-semibold text-slate-600">Periodo<select id="history-period" aria-label="Periodo histórico" value={filters.period} onChange={(event) => setPeriod(event.target.value as AttendanceHistoryPeriod)} className={`${inputClass} mt-1 block`}><option value="daily">Diario</option><option value="weekly">Semanal</option><option value="monthly">Mensual</option><option value="yearly">Anual</option><option value="historical">Histórico</option><option value="custom">Personalizado</option></select></label>
        <label className="text-xs font-semibold text-slate-600">Sucursal<select aria-label="Filtrar por sucursal" value={filters.branchId} onChange={(event) => updateBranch(event.target.value)} className={`${inputClass} mt-1 block`}><option value="">Todas</option>{(data?.branches ?? []).map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label>
        {filters.period === "custom" ? <>
          <label className="text-xs font-semibold text-slate-600">Desde<input type="date" aria-label="Fecha desde" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilters({ ...filters, from: event.target.value })} className={`${inputClass} mt-1 block`} /></label>
          <label className="text-xs font-semibold text-slate-600">Hasta<input type="date" aria-label="Fecha hasta" value={filters.to || data?.to || ""} min={filters.from || undefined} onChange={(event) => setFilters({ ...filters, to: event.target.value })} className={`${inputClass} mt-1 block`} /></label>
        </> : <p className="self-center text-xs text-slate-600">Rango aplicado: <strong>{filters.period === "historical" ? data?.from ?? "Primer registro conservado" : filters.from} – {filters.to || data?.to || "Hoy laboral"}</strong></p>}
        <label className="text-xs font-semibold text-slate-600">Estado actual del empleado<select aria-label="Situación actual del empleado" value={filters.employeeStatus} onChange={(event) => setFilters({ ...filters, employeeStatus: event.target.value as AttendanceHistoryFilters["employeeStatus"], employeeId: dossierEmployeeId || "" })} className={`${inputClass} mt-1 block`}><option value="all">Todos los empleados autorizados</option><option value="active">Activos actualmente</option><option value="inactive">Inactivos actualmente</option></select></label>
        <EmployeeHistoryPicker key={`${filters.branchId}:${filters.employeeStatus}`} companyId={company.companyId} branchId={filters.branchId} employeeStatus={filters.employeeStatus} selectedEmployeeId={filters.employeeId} onSelect={(employee) => employee ? openEmployeeDossier(employee.id) : (setFilters({ ...filters, employeeId: "" }), setDossierEmployeeId(""))} />
        <label className="text-xs font-semibold text-slate-600">Estado de asistencia<select aria-label="Filtrar por estado de asistencia" value={filters.status} onChange={(event) => setFilters({ ...filters, status: event.target.value })} className={`${inputClass} mt-1 block`}><option value="all">Todos</option><option value="open">No cerradas</option><option value="closed">Terminadas</option><option value="incomplete">Incompletas o pendientes</option><option value="unscheduled">Sin horario programado</option><option value="incidents">Con incidencias</option></select></label>
      </div>
      <div className="mt-4 flex justify-end gap-2"><button className="inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-[#14264a] px-4 text-xs font-semibold text-white hover:bg-blue-900"><Search size={14} />Consultar</button><button type="button" onClick={clearFilters} className="h-11 rounded-xl border border-slate-200 px-4 text-xs font-semibold text-slate-600 hover:bg-slate-50">Limpiar</button></div>
    </form>
    <section aria-label="Exportar historial laboral" className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
      <p className="mr-auto text-xs text-slate-600">Exportación del alcance aplicado, con métricas y jornadas de una misma instantánea.</p>
      <a href={exportLink("pdf")} className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-blue-800 hover:bg-slate-50">Descargar PDF</a>
      <a href={exportLink("xlsx")} className="inline-flex min-h-10 items-center rounded-lg border border-slate-200 px-3 text-xs font-semibold text-blue-800 hover:bg-slate-50">Descargar Excel</a>
    </section>

    {(!dossierEmployeeId || dossierTab === "calendar") ? <div id="attendance-calendar" className="scroll-mt-24"><AttendanceCalendar companyId={company.companyId} filters={applied} today={currentWorkDate(applied.branchId)} sharedSummaryUrl={historicalSummaryUrl} sharedSummary={historicalSummary} sharedSummaryError={historicalSummaryError} sharedSummaryLoading={historicalSummaryLoading} sharedSummaryResourceLimit={historicalSummaryResourceLimit} onSelectDate={selectCalendarDate} /></div> : null}

    {!dossierEmployeeId ? <AttendanceCorrectionsPanel
      companyId={company.companyId}
      branches={data?.branches ?? []}
      sessions={data?.items ?? []}
      onApplied={refreshAppliedProjection}
    /> : null}

    {error && (!dossierEmployeeId || dossierTab === "history" || dossierTab === "events") ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><span>{error}</span><button type="button" onClick={() => { setRequest({ key: requestUrl, status: "loading" }); setRetry((value) => value + 1); }} className="inline-flex h-10 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold"><RefreshCw size={14} />Reintentar</button></div> : null}
    {detailId ? <AttendanceDetail detail={detail} loading={detailLoading} error={detailError} onClose={closeDetail} onRetry={() => { setDetailRequest({ key: detailKey, status: "loading" }); setDetailRetry((value) => value + 1); }} /> : dossierEmployeeId && dossierTab === "events" ? <section aria-labelledby="employee-events-title" className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm"><h2 id="employee-events-title" className="text-sm font-bold text-slate-900">Movimientos originales y correcciones</h2><p className="mt-1 text-xs text-slate-500">Las jornadas incorporadas por acuerdo no tienen eventos QR originales; el detalle identifica por separado su proyección aceptada.</p>{error ? <p role="alert" className="mt-3 text-xs text-rose-700">{error}</p> : loading ? <p aria-busy="true" className="mt-3 text-xs text-slate-500">Cargando jornadas…</p> : <><div className="mt-3 divide-y divide-slate-100">{(data?.items ?? []).map((item) => <div key={item.session_id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-xs"><span className="font-medium text-slate-800">{item.local_work_date} · {item.branchName} · {item.sourceKind === "agreed_correction" ? "corrección acordada · sin evento QR original" : formatInTimeZone(item.startedAt, item.timezone)}</span><button type="button" onClick={() => openDetail(item.session_id)} className="min-h-10 rounded-lg border border-slate-200 px-3 font-semibold text-blue-800">Ver eventos originales</button></div>)}{!data?.items.length ? <p className="py-6 text-center text-xs text-slate-500">No hay jornadas en este periodo o alcance.</p> : null}</div>{data ? <nav aria-label="Paginación de movimientos originales" className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3"><button type="button" disabled={pageIndex === 0 || loading} onClick={() => setPageIndex((value) => Math.max(0, value - 1))} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold disabled:opacity-40">Anterior</button><span aria-live="polite" className="text-xs text-slate-500">Página {pageIndex + 1} · {data.items.length} jornadas</span><button type="button" disabled={!data.pagination.hasMore || loading || !data.pagination.nextCursor} onClick={() => { const next = data.pagination.nextCursor; if (!next) return; setPageCursors((current) => [...current.slice(0, pageIndex + 1), next]); setPageIndex((value) => value + 1); }} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold disabled:opacity-40">Siguiente</button></nav> : null}</>}</section> : (!dossierEmployeeId || dossierTab === "history") ? <section id="attendance-records" className="scroll-mt-24 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-4 sm:p-5"><div><h2 className="text-sm font-bold text-slate-900">Registros</h2><p className="mt-1 text-xs text-slate-500">Periodo: {applied.from || data?.from || "Primer registro"} – {applied.to}{applied.branchId ? ` · ${data?.branches.find((branch) => branch.id === applied.branchId)?.name ?? "Sucursal"}` : " · Todas las sucursales"}</p></div><span className="inline-flex items-center gap-2 text-xs text-slate-500">{loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={14} />}{loading ? "Cargando registros…" : `${data?.items.length ?? 0} jornadas en esta página`}</span></div>
      {error ? <div className="p-5 text-sm text-slate-500">No se muestran registros hasta recuperar la conexión.</div> : loading ? <div className="grid min-h-48 place-items-center text-sm text-slate-500"><span className="inline-flex items-center gap-2"><LoaderCircle size={17} className="animate-spin" />Consultando el periodo seleccionado…</span></div> : !data?.items.length ? <div className="px-6 py-14 text-center"><CalendarDays className="mx-auto text-slate-300" size={26} /><h3 className="mt-3 text-sm font-semibold text-slate-800">{data?.pagination.hasMore ? "No hay jornadas en esta página" : hasNarrowingFilters ? "No hay resultados con estos filtros" : "No hay jornadas registradas en este periodo"}</h3><p className="mt-1 text-xs text-slate-500">{data?.pagination.hasMore ? "Continúa a la página siguiente para revisar el resto del historial." : "Prueba otras fechas o limpia los filtros para ampliar la consulta."}</p></div> : <>
        <div className="space-y-3 p-3 xl:hidden">{data.items.map((item) => <article key={item.session_id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><button type="button" onClick={() => openEmployeeDossier(item.employee_id)} className="max-w-full truncate text-left text-base font-semibold text-blue-950 hover:underline">{item.employee.name}</button><p className="mt-1 text-xs text-slate-500">No. {item.employee.employeeNumber} · {item.employee.isActive ? "Activo actualmente" : "Inactivo actualmente"}</p><p className="mt-1 text-xs font-medium text-slate-700">{item.local_work_date} · {item.branchName}</p></div><span className={`max-w-[52%] shrink-0 rounded-xl px-2.5 py-1.5 text-center text-xs font-semibold leading-4 ${statusStyle[item.classification]}`}>{classify(item)}</span></div><dl className="mt-4 grid grid-cols-2 gap-2 text-xs"><div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-500">Entrada</dt><dd className="mt-1 font-semibold text-slate-900">{item.startedAt ? formatInTimeZone(item.startedAt, item.branchTimezone) : "Sin registro"}</dd></div><div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-500">Salida</dt><dd className="mt-1 font-semibold text-slate-900">{item.endedAt ? formatInTimeZone(item.endedAt, item.branchTimezone) : "En curso"}</dd></div><div className="col-span-2 rounded-xl bg-slate-50 p-3"><dt className="text-slate-500">Tiempo efectivo</dt><dd className="mt-1 font-semibold text-slate-900">{laborTimeLabel(item.status, item.hasIncompleteBreaks, item.effective_work_minutes)}</dd></div></dl><button type="button" onClick={() => openDetail(item.session_id)} className="mt-3 inline-flex min-h-11 w-full items-center justify-center rounded-xl bg-blue-950 px-4 text-sm font-semibold text-white hover:bg-blue-900">Ver detalle de jornada</button></article>)}</div>
        <div className="hidden overflow-x-auto xl:block"><table className="w-full min-w-[760px] text-left"><caption className="sr-only">Jornadas registradas en el periodo seleccionado</caption><thead><tr className="bg-slate-50 text-[11px] font-bold uppercase tracking-wide text-slate-600"><th scope="col" className="px-4 py-3">Empleado</th><th scope="col" className="px-4 py-3">Fecha laboral</th><th scope="col" className="px-4 py-3">Entrada</th><th scope="col" className="px-4 py-3">Salida</th><th scope="col" className="px-4 py-3">Tiempo efectivo</th><th scope="col" className="px-4 py-3">Estado</th><th scope="col" className="px-4 py-3"><span className="sr-only">Acciones</span></th></tr></thead><tbody className="divide-y divide-slate-100">{data.items.map((item) => <tr key={item.session_id} className="text-[13px] hover:bg-slate-50/70"><th scope="row" className="px-4 py-3 text-left font-normal"><button type="button" onClick={() => openEmployeeDossier(item.employee_id)} className="font-semibold text-blue-950 hover:underline">{item.employee.name}</button><p className="mt-1 text-xs text-slate-500">No. {item.employee.employeeNumber} · {item.branchName}</p></th><td className="whitespace-nowrap px-4 py-3 text-slate-700">{item.local_work_date}</td><td className="whitespace-nowrap px-4 py-3 text-slate-700">{item.startedAt ? formatInTimeZone(item.startedAt, item.branchTimezone) : "Sin registro"}</td><td className="whitespace-nowrap px-4 py-3 text-slate-700">{item.endedAt ? formatInTimeZone(item.endedAt, item.branchTimezone) : "En curso"}</td><td className="px-4 py-3 font-semibold text-slate-900">{laborTimeLabel(item.status, item.hasIncompleteBreaks, item.effective_work_minutes)}</td><td className="px-4 py-3"><span className={`inline-flex rounded-full px-2.5 py-1.5 text-xs font-semibold ${statusStyle[item.classification]}`}>{classify(item)}</span></td><td className="px-4 py-3"><button type="button" onClick={() => openDetail(item.session_id)} className="whitespace-nowrap rounded-xl border border-slate-300 px-3 py-2 text-xs font-semibold text-blue-950 hover:border-blue-300 hover:bg-blue-50">Ver detalle</button></td></tr>)}</tbody></table></div>
      </>}
      {!detailId && data ? <nav aria-label="Paginación del historial" className="flex items-center justify-between gap-3 border-t border-slate-100 px-4 py-3"><button type="button" disabled={pageIndex === 0 || loading} onClick={() => setPageIndex((value) => Math.max(0, value - 1))} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold disabled:opacity-40"><ArrowLeft size={14} />Anterior</button><span aria-live="polite" className="text-xs text-slate-500">Página {pageIndex + 1} · {data.items.length} jornadas</span><button type="button" disabled={!data.pagination.hasMore || loading || !data.pagination.nextCursor} onClick={() => { const next = data.pagination.nextCursor; if (!next) return; setPageCursors((current) => [...current.slice(0, pageIndex + 1), next]); setPageIndex((value) => value + 1); }} className="inline-flex min-h-10 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold disabled:opacity-40">Siguiente<ArrowRight size={14} /></button></nav> : null}
      <p className="flex items-center gap-2 border-t border-slate-100 px-4 py-3 text-[11px] text-slate-500"><Clock3 size={14} />El excedente detectado no equivale a horas extra autorizadas.</p>
    </section> : null}
  </section>;
}

function EmployeeHistoryPicker({ companyId, branchId, employeeStatus, selectedEmployeeId, onSelect }: {
  companyId: string;
  branchId: string;
  employeeStatus: AttendanceHistoryFilters["employeeStatus"];
  selectedEmployeeId: string;
  onSelect: (employee: EmployeeDirectoryOption | null) => void;
}) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeDirectoryOption | null>(null);
  const [request, setRequest] = useState<{ key: string; data?: EmployeePickerPayload; error?: string } | null>(null);
  const params = useMemo(() => {
    const value = new URLSearchParams({ companyId, picker: "true", page: String(page), pageSize: "20", search, active: employeeStatus === "all" ? "all" : employeeStatus === "active" ? "true" : "false" });
    if (branchId) value.set("branchId", branchId);
    return value;
  }, [branchId, companyId, employeeStatus, page, search]);
  const requestUrl = `/api/employees?${params}`;
  const currentRequest = request?.key === requestUrl ? request : null;
  const employees = currentRequest?.data?.items ?? [];
  const pagination = currentRequest?.data?.pagination;
  const selectedOption = selectedEmployee?.id === selectedEmployeeId ? selectedEmployee : null;
  const options = selectedOption && !employees.some((employee) => employee.id === selectedOption.id) ? [selectedOption, ...employees] : employees;

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void fetch(requestUrl, { cache: "no-store", signal: controller.signal })
        .then(async (response) => {
          const body = await response.json() as EmployeePickerPayload;
          if (!response.ok) throw new Error(body.error?.message ?? "No fue posible buscar empleados.");
          if (!controller.signal.aborted) setRequest({ key: requestUrl, data: body });
        })
        .catch((reason: unknown) => { if (!controller.signal.aborted) setRequest({ key: requestUrl, error: reason instanceof Error ? reason.message : "No fue posible buscar empleados." }); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [requestUrl]);

  return <div className="space-y-1.5">
    <label className="block text-xs font-semibold text-slate-600" htmlFor="history-employee-search">Empleado · página {page}{pagination ? ` de ${Math.max(pagination.pages, 1)}` : ""}</label>
    <input id="history-employee-search" type="search" value={search} maxLength={80} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Buscar nombre o número" className={`${inputClass} mt-1`} />
    <select aria-label="Empleado del historial" value={selectedEmployeeId} onChange={(event) => { const employee = employees.find((item) => item.id === event.target.value) ?? null; setSelectedEmployee(employee); onSelect(employee); }} className={inputClass}>
      <option value="">Todos los empleados autorizados</option>
      {options.map((employee) => <option key={employee.id} value={employee.id}>{employee.employee_number} · {employee.first_name} {employee.last_name}{employee.active === false ? " · Inactivo actualmente" : ""}</option>)}
    </select>
    <div className="flex items-center justify-between gap-2 text-[11px] text-slate-500">
      <span aria-live="polite">{currentRequest?.error ?? (pagination ? `${pagination.total} resultados en el tenant autorizado` : "Buscando…")}</span>
      <div className="flex shrink-0 gap-1"><button type="button" aria-label="Página anterior de empleados" disabled={page <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))} className="rounded border px-2 py-1 disabled:opacity-40">Anterior</button><button type="button" aria-label="Página siguiente de empleados" disabled={!pagination || page >= pagination.pages} onClick={() => setPage((current) => current + 1)} className="rounded border px-2 py-1 disabled:opacity-40">Siguiente</button></div>
    </div>
  </div>;
}

function AttendanceDetail({ detail, loading, error, onClose, onRetry }: { detail: Detail | null; loading: boolean; error: string; onClose: () => void; onRetry: () => void }) {
  const movements = useMemo(() => (detail?.events ?? []).map((event) => ({ id: event.id, title: eventText[event.event_type] ?? "Movimiento", at: event.occurred_at })), [detail?.events]);
  return <section aria-labelledby="attendance-detail-title" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 p-5"><div><p className="text-xs font-semibold uppercase tracking-wider text-blue-700">Detalle de jornada</p><h2 id="attendance-detail-title" className="mt-1 text-lg font-bold text-slate-950">{detail?.employee.name ?? "Registro de asistencia"}</h2>{detail ? <><p className="mt-1 text-xs text-slate-500">{detail.session.local_work_date} · {detail.branch.name} · {detail.session.status === "pending_review" ? "Pendiente de revisión" : detail.session.status === "open" ? "En curso" : "Terminada"}</p>{detail.session.origin_kind === "agreed_correction" ? <p className="mt-1 text-xs font-semibold text-violet-900">Jornada incorporada mediante acuerdo · no tiene sesión ni movimientos QR originales.</p> : null}</> : null}</div><button type="button" onClick={onClose} className="min-h-10 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">Volver a registros</button></div>
    {loading ? <div className="grid min-h-48 place-items-center text-sm text-slate-500"><span className="inline-flex items-center gap-2"><LoaderCircle size={17} className="animate-spin" />Cargando detalle…</span></div> : error ? <div role="alert" className="m-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><span>{error}</span><button type="button" onClick={onRetry} className="inline-flex h-10 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold"><RefreshCw size={14} />Reintentar</button></div> : detail ? <div className="grid gap-5 p-5 lg:grid-cols-2"><section className="rounded-xl bg-slate-50 p-4"><h3 className="text-xs font-bold text-slate-800">{detail.session.origin_kind === "agreed_correction" ? "Evidencia original de escaneo" : "Movimientos originales"}</h3>{movements.length ? <ol className="mt-3 space-y-3">{movements.map((movement) => <li key={movement.id} className="flex items-center justify-between gap-3 border-b border-slate-200 pb-2 text-xs"><span className="font-medium text-slate-700">{movement.title}</span><time className="text-slate-600">{formatInTimeZone(movement.at, detail.session.timezone)}</time></li>)}</ol> : <p className="mt-3 text-xs text-slate-500">{detail.session.origin_kind === "agreed_correction" ? "No existe evidencia original de escaneo. La lista siguiente, si está disponible, es la proyección acordada." : "No hay movimientos disponibles."}</p>}{detail.correction.applied ? <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50 p-3"><h4 className="text-xs font-bold text-emerald-950">Proyección laboral aplicada · resolución {detail.correction.resolutionId}</h4><p className="mt-1 text-[11px] text-emerald-900">La proyección no sustituye ni modifica los movimientos originales.</p><ol className="mt-2 space-y-1 text-xs text-emerald-900">{detail.effectiveEvents.map((event, index) => <li key={`${event.event_type}-${index}`}>{eventText[event.event_type] ?? "Movimiento"} · {formatInTimeZone(event.occurred_at, detail.session.timezone)}</li>)}</ol></div> : null}<h3 className="mt-5 text-xs font-bold text-slate-800">Descansos originales</h3>{detail.breaks.length ? <ul className="mt-3 space-y-2">{detail.breaks.map((item) => <li key={item.id} className="rounded-lg border border-slate-200 bg-white p-3 text-xs"><p className="font-semibold text-slate-700">{item.rule?.name ?? "Descanso"}{item.is_incomplete ? " · Incompleto" : ""}</p><p className="mt-1 text-slate-500">{item.started_at ? formatInTimeZone(item.started_at, detail.session.timezone) : "Sin inicio"} – {item.ended_at ? formatInTimeZone(item.ended_at, detail.session.timezone) : "Sin fin"} · {item.counts_as_work ? "Computable" : "No computable"}</p></li>)}</ul> : <p className="mt-3 text-xs text-slate-500">No se registraron descansos.</p>}</section><section><h3 className="text-xs font-bold text-slate-800">Resumen</h3><div className="mt-3 grid grid-cols-2 gap-3">{[{ label: "Entrada", value: detail.session.started_at ? formatInTimeZone(detail.session.started_at, detail.session.timezone) : "—" }, { label: "Salida", value: detail.session.ended_at ? formatInTimeZone(detail.session.ended_at, detail.session.timezone) : detail.session.status === "pending_review" ? "Sin salida registrada · pendiente de revisión" : "Jornada en curso" }, { label: "Permanencia", value: duration(detail.totals.presence_minutes) }, { label: "Tiempo confirmado", value: laborTimeLabel(detail.session.status, detail.totals.has_incomplete_breaks, detail.totals.effective_work_minutes) }, { label: "Descansos", value: duration(detail.totals.all_break_minutes) }, { label: "Horario programado", value: detail.totals.scheduled_minutes === null ? "Sin horario programado" : `${detail.session.scheduled_start_at ? formatInTimeZone(detail.session.scheduled_start_at, detail.session.timezone) : "—"} – ${detail.session.scheduled_end_at ? formatInTimeZone(detail.session.scheduled_end_at, detail.session.timezone) : "—"}` }].map((item) => <article key={item.label} className="rounded-xl border border-slate-200 p-3"><p className="text-[10px] text-slate-500">{item.label}</p><p className="mt-1 text-xs font-semibold text-slate-800">{item.value}</p></article>)}</div><div className="mt-4 rounded-xl border border-slate-200 p-4"><h4 className="text-xs font-bold text-slate-800">Incidencias</h4><div className="mt-2 flex flex-wrap gap-2">{detail.session.status === "pending_review" ? <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-900">Jornada pendiente de revisión · sin salida inferida</span> : detail.session.status === "open" ? <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-semibold text-blue-700">Jornada en curso</span> : null}{detail.totals.has_incomplete_breaks ? <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">Descanso incompleto</span> : null}{detail.totals.scheduled_minutes === null ? <span className="rounded-full bg-slate-100 px-2.5 py-1 text-[10px] font-semibold text-slate-700">Sin horario programado</span> : null}{Number(detail.totals.lateness_minutes ?? 0) > 0 ? <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">Retardo: {duration(detail.totals.lateness_minutes)}</span> : null}{Number(detail.totals.early_departure_minutes ?? 0) > 0 ? <span className="rounded-full bg-amber-50 px-2.5 py-1 text-[10px] font-semibold text-amber-800">Salida anticipada: {duration(detail.totals.early_departure_minutes)}</span> : null}{detail.session.status === "closed" && Number(detail.totals.detected_overtime_minutes ?? 0) > 0 ? <span className="rounded-full bg-blue-50 px-2.5 py-1 text-[10px] font-semibold text-blue-700">Excedente detectado (no autorizado): {duration(detail.totals.detected_overtime_minutes)}</span> : null}{detail.session.status === "closed" && !detail.totals.has_incomplete_breaks && detail.totals.scheduled_minutes !== null && !Number(detail.totals.lateness_minutes ?? 0) && !Number(detail.totals.early_departure_minutes ?? 0) ? <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 px-2.5 py-1 text-[10px] font-semibold text-emerald-700"><Check size={12} />Sin incidencias detectadas</span> : null}</div></div></section></div> : null}
  </section>;
}

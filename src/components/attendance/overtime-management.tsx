"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { AlertCircle, Check, Clock3, LoaderCircle, Plus, RefreshCw, Search, X } from "lucide-react";

import { useAdminContext } from "@/components/admin/admin-context";
import { dateInTimeZone } from "@/lib/datetime";
import { laborClassificationStatusLabel, possibleLaborIssueLabel } from "@/lib/reports/presentation";

type Employee = { id: string; employee_number: string; first_name: string; last_name: string };
type PreAuthorization = {
  id: string; employee_id: string; branch_id: string; local_work_date: string; authorized_minutes: number;
  reason: string; status: "authorized" | "reviewed" | "cancelled"; session_id: string | null;
  effective_work_minutes: number | null; observed_schedule_excess_minutes: number | null;
  created_at: string; reviewed_at: string | null;
  branch: { name: string } | null;
  employee: { id: string; employeeNumber: string; name: string } | null;
};
type Authorization = { id: string; minutes: number; status: string; reason: string; requested_at: string; decided_at: string | null };
type Item = {
  session_id: string; employee_id: string; local_work_date: string; scheduled_minutes: number | null;
  effective_work_minutes: number; detectedMinutes: number; requestedMinutes: number; approvedMinutes: number;
  pendingMinutes: number; recognizedMinutes: number; legalOvertimeMinutes: number | null;
  legalWeekStart: string | null;
  scheduleExcessMinutes: number | null;
  legalClassificationStatus: string; possibleNoncomplianceFlags: string[] | null; status: string; pendingReview: boolean;
  hasIncompleteBreaks: boolean; employee: { name: string; employeeNumber: string } | null;
  branch: { name: string } | null; authorizations: Authorization[];
};
type Payload = { from: string; to: string; items: Item[]; preAuthorizations: PreAuthorization[]; error?: { message?: string }; summary: { sessions: number; detectedMinutes: number; requestedMinutes: number; approvedMinutes: number; pendingMinutes: number } };
type Tab = "pending" | "authorized" | "history";

const today = () => dateInTimeZone(new Date(), "America/Mexico_City");
const earlier = (date: string, days: number) => { const value = new Date(`${date}T12:00:00`); value.setDate(value.getDate() - days); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`; };
const later = (date: string, days: number) => { const value = new Date(`${date}T12:00:00`); value.setDate(value.getDate() + days); return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`; };
const duration = (minutes: number | null) => minutes === null ? "No disponible" : `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
const inputClass = "min-h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-800 outline-none focus:border-blue-500 focus:ring-4 focus:ring-blue-100";
const statusLabel: Record<string, string> = { pending: "Pendiente", approved: "Autorizada", rejected: "Rechazada", cancelled: "Cancelada", authorized: "Autorizada", reviewed: "Revisada" };
const tabs: { id: Tab; label: string }[] = [{ id: "pending", label: "Pendientes" }, { id: "authorized", label: "Autorizadas" }, { id: "history", label: "Historial" }];

export function OvertimeManagement() {
  const { company } = useAdminContext();
  const [to, setTo] = useState(later(today(), 30));
  const [from, setFrom] = useState(earlier(today(), 29));
  const [tab, setTab] = useState<Tab>("pending");
  const [request, setRequest] = useState<{ key: string; status: "loading" } | { key: string; status: "success"; data: Payload } | { key: string; status: "error"; message: string } | null>(null);
  const [retry, setRetry] = useState(0);
  const [panelOpen, setPanelOpen] = useState(false);
  const [employeeSearch, setEmployeeSearch] = useState("");
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeeLabels, setEmployeeLabels] = useState<Record<string, Employee>>({});
  const [employeesError, setEmployeesError] = useState("");
  const [employeeLoading, setEmployeeLoading] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [workDate, setWorkDate] = useState(today());
  const [hours, setHours] = useState("1");
  const [minutes, setMinutes] = useState("0");
  const [reason, setReason] = useState("");
  const [requestId, setRequestId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionSuccess, setActionSuccess] = useState("");
  const [reviewing, setReviewing] = useState<string | null>(null);

  const params = new URLSearchParams({ companyId: company.companyId, from, to });
  const requestUrl = `/api/schedules/overtime?${params}`;
  const currentRequest = request?.key === requestUrl ? request : null;
  const loading = !currentRequest || currentRequest.status === "loading";
  const data = currentRequest?.status === "success" ? currentRequest.data : null;
  const error = currentRequest?.status === "error" ? currentRequest.message : "";

  const reload = useCallback(() => {
    setRequest({ key: requestUrl, status: "loading" });
    setRetry((value) => value + 1);
  }, [requestUrl]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(requestUrl, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as Payload;
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar las autorizaciones.");
        setRequest({ key: requestUrl, status: "success", data: body });
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setRequest({ key: requestUrl, status: "error", message: reason instanceof Error ? reason.message : "No fue posible cargar las autorizaciones." }); });
    return () => controller.abort();
  }, [requestUrl, retry]);

  useEffect(() => {
    if (!panelOpen) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ picker: "true", active: "true", page: "1", pageSize: "100" });
    if (employeeSearch.trim()) query.set("search", employeeSearch.trim());
    void fetch(`/api/employees?${query}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as { items?: Employee[]; error?: { message?: string } };
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible buscar empleados.");
        setEmployeeLabels((current) => ({ ...current, ...Object.fromEntries((body.items ?? []).map((employee) => [employee.id, employee])) }));
        setEmployees(body.items ?? []);
      })
      .catch((reason: unknown) => { if (!controller.signal.aborted) setEmployeesError(reason instanceof Error ? reason.message : "No fue posible buscar empleados."); })
      .finally(() => { if (!controller.signal.aborted) setEmployeeLoading(false); });
    return () => controller.abort();
  }, [panelOpen, employeeSearch]);

  const preAuthorizations = data?.preAuthorizations;
  const filtered = useMemo(() => {
    const preauth = (preAuthorizations ?? []).filter((item) => {
      const hasSession = (data?.items ?? []).some((session) => session.employee_id === item.employee_id && session.local_work_date === item.local_work_date);
      if (tab === "pending") return item.status === "authorized" && hasSession;
      if (tab === "authorized") return item.status === "authorized" && !hasSession;
      return item.status !== "authorized";
    });
    const legacy = (data?.items ?? []).flatMap((item) => item.authorizations
      .filter((authorization) => tab === "pending" ? authorization.status === "pending"
        : tab === "authorized" ? authorization.status === "approved" : ["rejected", "cancelled"].includes(authorization.status))
      .map((authorization) => ({ item, authorization })));
    const sessions = tab === "history" ? data?.items ?? [] : [];
    return { preauth, legacy, sessions };
  }, [data?.items, preAuthorizations, tab]);

  const closePanel = useCallback(() => {
    if ((selectedIds.length || reason.trim()) && !window.confirm("¿Cerrar sin guardar la autorización?")) return;
    setPanelOpen(false); setActionError(""); setSelectedIds([]); setReason(""); setHours("1"); setMinutes("0");
    setRequestId(null);
  }, [reason, selectedIds.length]);

  useEffect(() => {
    if (!panelOpen) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") closePanel(); };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [closePanel, panelOpen]);

  const submitAuthorization = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSaving(true); setActionError(""); setActionSuccess("");
    try {
      const durationMinutes = Number(hours) * 60 + Number(minutes);
      const response = await fetch("/api/schedules/overtime", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: requestId ?? crypto.randomUUID(), workDate, employeeIds: selectedIds, minutes: durationMinutes, reason: reason.trim() }),
      });
      const body = await response.json() as { error?: { message?: string }; items?: unknown[] };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible registrar la autorización.");
      setActionSuccess(`Autorización registrada para ${selectedIds.length} ${selectedIds.length === 1 ? "empleado" : "empleados"}.`);
      setSelectedIds([]); setReason(""); setRequestId(null); setPanelOpen(false); reload();
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "No fue posible registrar la autorización."); }
    finally { setSaving(false); }
  };

  const review = async (authorization: PreAuthorization, sessionId: string) => {
    setReviewing(authorization.id); setActionError(""); setActionSuccess("");
    try {
      const response = await fetch(`/api/schedules/overtime/${authorization.id}/review`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ sessionId }),
      });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible revisar la jornada.");
      setActionSuccess("Se revisó el tiempo trabajado y se actualizó la autorización vinculada a la jornada."); reload();
    } catch (reason) { setActionError(reason instanceof Error ? reason.message : "No fue posible revisar la jornada."); }
    finally { setReviewing(null); }
  };

  const summary = data?.summary;
  const scheduleExcessSummary = data?.items.length
    ? data.items.every((item) => item.scheduleExcessMinutes !== null)
      ? duration(data.items.reduce((sum, item) => sum + (item.scheduleExcessMinutes ?? 0), 0)) : "No disponible"
    : loading ? "—" : duration(0);

  return <section className="space-y-5">
    <header className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div><p className="text-xs font-semibold uppercase tracking-[.14em] text-blue-700">Control de jornada</p><h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950 sm:text-[30px]">Horas extra</h1><p className="mt-1 max-w-2xl text-sm text-slate-600">Autoriza tiempo extra por anticipado y revisa el tiempo efectivamente trabajado.</p></div>
      <button type="button" onClick={() => { setActionSuccess(""); setEmployeeLoading(true); setEmployeesError(""); setRequestId(crypto.randomUUID()); setPanelOpen(true); }} className="inline-flex min-h-12 w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white shadow-sm hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 sm:w-auto"><Plus size={17} />Autorizar horas extra</button>
    </header>

    {actionSuccess ? <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">{actionSuccess}</p> : null}
    {actionError ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">{actionError}</p> : null}

    <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">{[
      { label: "Tiempo efectivo", value: summary ? duration((data?.items ?? []).reduce((sum, item) => sum + item.effective_work_minutes, 0)) : "—" },
      { label: "Excedente de horario", value: scheduleExcessSummary },
      { label: "Autorizado en jornadas", value: summary ? duration(summary.approvedMinutes) : "—" },
      { label: "Pendiente de autorización", value: summary ? duration(summary.pendingMinutes) : "—" },
    ].map((item) => <article key={item.label} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4"><p className="text-[11px] font-medium text-slate-600 sm:text-xs">{item.label}</p><p className="mt-2 break-words text-base font-bold text-slate-950 sm:text-lg">{item.value}</p></article>)}</div>

    <section className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-col gap-3 border-b border-slate-100 p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        <div className="flex flex-wrap items-end gap-3"><label className="text-xs font-semibold text-slate-700">Desde<input aria-label="Fecha desde" type="date" value={from} max={to} onChange={(event) => setFrom(event.target.value)} className={`${inputClass} mt-1 block sm:w-auto`} /></label><label className="text-xs font-semibold text-slate-700">Hasta<input aria-label="Fecha hasta" type="date" value={to} min={from} onChange={(event) => setTo(event.target.value)} className={`${inputClass} mt-1 block sm:w-auto`} /></label></div>
        <span className="inline-flex items-center gap-2 text-xs text-slate-600" aria-live="polite">{loading ? <LoaderCircle size={15} className="animate-spin" /> : <RefreshCw size={14} />}{loading ? "Actualizando…" : `${preAuthorizations?.length ?? 0} autorizaciones · ${data?.items.length ?? 0} jornadas`}</span>
      </div>
      <nav aria-label="Secciones de horas extra" className="grid grid-cols-3 border-b border-slate-200 px-2 sm:flex sm:px-4">{tabs.map((item) => <button key={item.id} type="button" aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)} className={`min-h-12 border-b-2 px-2 text-xs font-semibold sm:px-5 sm:text-sm ${tab === item.id ? "border-blue-700 text-blue-800" : "border-transparent text-slate-600 hover:text-slate-900"}`}>{item.label}</button>)}</nav>
      {error ? <div role="alert" className="m-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><span>{error}</span><button type="button" onClick={reload} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold"><RefreshCw size={14} />Reintentar</button></div> : null}
      {loading ? <div className="flex min-h-40 items-center justify-center gap-3 text-sm text-slate-600"><LoaderCircle className="animate-spin" size={18} />Cargando horas extra…</div> : null}
      {!loading && !error ? <div className="space-y-3 p-3 sm:p-4">
        {filtered.preauth.map((authorization) => {
          const session = data?.items.find((item) => item.employee_id === authorization.employee_id && item.local_work_date === authorization.local_work_date && item.status !== "open");
          const canReview = tab === "pending" && !!session && !session.pendingReview && !session.hasIncompleteBreaks && authorization.status === "authorized";
          return <article key={authorization.id} className="rounded-xl border border-slate-200 p-4 sm:p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><h2 className="break-words text-sm font-semibold text-slate-950">{authorization.employee?.name ?? "Empleado"}</h2><p className="mt-1 text-xs text-slate-600">{authorization.employee?.employeeNumber ?? "—"} · {authorization.local_work_date} · {authorization.branch?.name ?? "Sucursal"}</p></div><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${authorization.status === "reviewed" ? "bg-emerald-50 text-emerald-800" : "bg-blue-50 text-blue-800"}`}>{statusLabel[authorization.status]}</span></div><div className="mt-4 grid gap-2 sm:grid-cols-3"><div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-600">Autorizado</p><p className="mt-1 text-sm font-semibold">{duration(authorization.authorized_minutes)}</p></div><div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-600">Excedente de horario revisado</p><p className="mt-1 text-sm font-semibold">{authorization.status === "reviewed" ? duration(authorization.observed_schedule_excess_minutes) : "Pendiente de jornada"}</p></div><div className="rounded-lg bg-slate-50 p-3"><p className="text-[11px] text-slate-600">Tiempo efectivo</p><p className="mt-1 text-sm font-semibold">{authorization.status === "reviewed" ? duration(authorization.effective_work_minutes) : "Pendiente de jornada"}</p></div></div><details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-blue-800">Motivo y seguimiento</summary><p className="mt-2 whitespace-pre-wrap text-sm text-slate-700">{authorization.reason}</p><p className="mt-1 text-xs text-slate-500">Autorización previa · {new Date(authorization.created_at).toLocaleString("es-MX")}</p></details>{canReview ? <button type="button" disabled={reviewing === authorization.id} onClick={() => void review(authorization, session.session_id)} className="mt-4 inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-4 text-sm font-semibold text-blue-900 hover:bg-blue-100 disabled:opacity-60 sm:w-auto">{reviewing === authorization.id ? <LoaderCircle className="animate-spin" size={16} /> : <Check size={16} />}Revisar tiempo trabajado</button> : null}{tab === "pending" && !canReview ? <p className="mt-3 flex items-start gap-2 text-xs leading-relaxed text-amber-900"><AlertCircle className="mt-0.5 shrink-0" size={14} />La revisión estará disponible cuando exista una jornada cerrada y completa para esta fecha.</p> : null}</article>;
        })}
        {filtered.legacy.map(({ item, authorization }) => <article key={authorization.id} className="flex flex-col gap-3 rounded-xl border border-slate-200 p-4 sm:flex-row sm:items-center sm:justify-between"><div><h2 className="text-sm font-semibold text-slate-950">{item.employee?.name ?? "Empleado"}</h2><p className="mt-1 text-xs text-slate-600">{item.local_work_date} · {item.branch?.name ?? "Sucursal"}</p><p className="mt-2 text-sm text-slate-700">{duration(authorization.minutes)} · {authorization.reason}</p></div><span className="w-fit rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">{statusLabel[authorization.status] ?? authorization.status}</span></article>)}
        {filtered.sessions.map((item) => <article key={item.session_id} className="rounded-xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-sm font-semibold text-slate-950">{item.employee?.name ?? "Empleado"}</h2><p className="mt-1 text-xs text-slate-600">{item.local_work_date} · {item.branch?.name ?? "Sucursal"}</p></div><span className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] font-semibold text-slate-700">Jornada cerrada</span></div><dl className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-5"><Metric label="Tiempo efectivo" value={duration(item.effective_work_minutes)} /><Metric label="Excedente de horario" value={duration(item.scheduleExcessMinutes)} /><Metric label={`Horas extraordinarias legales de la semana ${item.legalWeekStart ?? ""} · provisional`} value={duration(item.legalOvertimeMinutes)} /><Metric label="Autorizado" value={duration(item.approvedMinutes)} /><Metric label="Reconocido según autorización" value={duration(item.recognizedMinutes)} /></dl>{item.legalClassificationStatus !== "provisional_legal_classification" ? <p className="mt-3 text-xs text-amber-900">La clasificación legal no está disponible como resultado definitivo: {laborClassificationStatusLabel(item.legalClassificationStatus)}.</p> : <p className="mt-3 text-xs text-amber-900">La clasificación legal es provisional y no sustituye una determinación jurídica.</p>}<details className="mt-3"><summary className="cursor-pointer text-xs font-semibold text-blue-800">Detalle y observaciones de la semana</summary><p className="mt-2 text-xs text-slate-600">Los límites e indicadores legales se muestran con la clasificación vigente disponible. La autorización no altera el tiempo efectivo ni el excedente de horario.</p>{item.possibleNoncomplianceFlags?.length ? <ul className="mt-2 list-disc pl-5 text-xs text-amber-900">{item.possibleNoncomplianceFlags.map((flag) => <li key={flag}>{possibleLaborIssueLabel(flag)}</li>)}</ul> : null}</details></article>)}
        {!filtered.preauth.length && !filtered.legacy.length && !filtered.sessions.length ? <div className="px-3 py-12 text-center"><Clock3 className="mx-auto text-slate-300" size={26} /><p className="mt-3 text-sm font-semibold text-slate-800">No hay elementos en esta sección</p><p className="mt-1 text-xs text-slate-600">Amplía el periodo o registra una autorización cuando sea necesario.</p></div> : null}
      </div> : null}
      <p className="flex items-start gap-2 border-t border-slate-100 px-4 py-3 text-[11px] leading-relaxed text-slate-600 sm:px-5"><AlertCircle className="mt-0.5 shrink-0" size={14} />El tiempo efectivo, el excedente programado, las horas extraordinarias conforme a la ley y el tiempo autorizado se mantienen separados. La autorización no crea asistencia ni recorta tiempo trabajado; los avisos legales son informativos cuando la clasificación aún sea provisional.</p>
    </section>

    {panelOpen ? <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/40" onMouseDown={(event) => { if (event.target === event.currentTarget) closePanel(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="overtime-panel-title" className="flex h-full w-full max-w-xl flex-col overflow-y-auto bg-white shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-slate-200 p-4 sm:p-6"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Autorización previa</p><h2 id="overtime-panel-title" className="mt-1 text-xl font-bold text-slate-950">Autorizar horas extra</h2><p className="mt-1 text-sm text-slate-600">La autorización se vinculará con el horario histórico de cada empleado.</p></div><button type="button" autoFocus aria-label="Cerrar panel" onClick={closePanel} className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-700 hover:bg-slate-50"><X size={18} /></button></header>
        <form onSubmit={submitAuthorization} className="flex flex-1 flex-col">
          <div className="flex-1 space-y-5 p-4 sm:p-6">
            <label className="block text-sm font-semibold text-slate-800">Fecha de trabajo<input required type="date" value={workDate} onChange={(event) => { setRequestId(crypto.randomUUID()); setWorkDate(event.target.value); }} className={`${inputClass} mt-1.5`} /><span className="mt-1 block text-xs font-normal text-slate-600">El servidor validará el periodo permitido con la zona horaria del horario asignado.</span></label>
            <div><label htmlFor="overtime-employee-search" className="block text-sm font-semibold text-slate-800">Empleados</label><div className="relative mt-1.5"><Search size={16} className="pointer-events-none absolute left-3 top-3.5 text-slate-400" /><input id="overtime-employee-search" value={employeeSearch} onChange={(event) => { setEmployeeLoading(true); setEmployeesError(""); setEmployeeSearch(event.target.value); }} placeholder="Buscar por nombre o número" className={`${inputClass} pl-9`} /></div><div className="mt-2 max-h-56 space-y-1 overflow-y-auto rounded-xl border border-slate-200 p-2" aria-label="Resultados de empleados">{employeeLoading ? <p className="flex items-center gap-2 p-3 text-xs text-slate-600"><LoaderCircle className="animate-spin" size={14} />Buscando empleados…</p> : employeesError ? <p role="alert" className="p-3 text-xs text-rose-800">{employeesError}</p> : employees.map((employee) => <label key={employee.id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-lg px-2 hover:bg-slate-50"><input type="checkbox" checked={selectedIds.includes(employee.id)} onChange={(event) => { setRequestId(crypto.randomUUID()); setSelectedIds((ids) => event.target.checked ? [...ids, employee.id] : ids.filter((id) => id !== employee.id)); }} className="size-4 accent-blue-700" /><span className="min-w-0"><span className="block truncate text-sm font-medium text-slate-800">{employee.first_name} {employee.last_name}</span><span className="text-xs text-slate-500">{employee.employee_number}</span></span></label>)}{!employeeLoading && !employeesError && !employees.length ? <p className="p-3 text-xs text-slate-600">No hay empleados activos para mostrar.</p> : null}</div><p className="mt-1 text-xs text-slate-600">Seleccionados: {selectedIds.map((id) => { const employee = employeeLabels[id]; return employee ? `${employee.first_name} ${employee.last_name}` : id; }).join(", ") || "ninguno"}. En solicitudes colectivas, cada empleado conserva su sucursal y horario asignado.</p></div>
            <fieldset><legend className="text-sm font-semibold text-slate-800">Duración autorizada</legend><div className="mt-1.5 grid grid-cols-2 gap-3"><label className="text-xs text-slate-600">Horas<input required aria-label="Horas autorizadas" inputMode="numeric" type="number" min="0" max="24" value={hours} onChange={(event) => { setRequestId(crypto.randomUUID()); setHours(event.target.value); }} className={`${inputClass} mt-1`} /></label><label className="text-xs text-slate-600">Minutos<input required aria-label="Minutos autorizados" inputMode="numeric" type="number" min="0" max="59" step="1" value={minutes} onChange={(event) => { setRequestId(crypto.randomUUID()); setMinutes(event.target.value); }} className={`${inputClass} mt-1`} /></label></div><p className="mt-1 text-xs text-slate-600">Total: {duration((Number(hours) || 0) * 60 + (Number(minutes) || 0))}</p></fieldset>
            <label className="block text-sm font-semibold text-slate-800">Motivo<textarea required minLength={3} maxLength={500} rows={3} value={reason} onChange={(event) => { setRequestId(crypto.randomUUID()); setReason(event.target.value); }} className={`${inputClass} mt-1.5 py-3`} placeholder="Describe el motivo de la autorización" /></label>
            <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-950">Esto autoriza un periodo previsto. No crea registros de entrada o salida ni confirma horas trabajadas. La revisión posterior requiere una jornada cerrada.</p>
            {actionError ? <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{actionError}</p> : null}
          </div>
          <footer className="sticky bottom-0 flex flex-col-reverse gap-2 border-t border-slate-200 bg-white p-4 sm:flex-row sm:justify-end sm:p-6"><button type="button" onClick={closePanel} className="min-h-11 rounded-xl border border-slate-300 px-4 text-sm font-semibold text-slate-800">Cancelar</button><button type="submit" disabled={saving || selectedIds.length === 0 || (Number(hours) * 60 + Number(minutes)) <= 0 || employeesError !== ""} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white disabled:cursor-not-allowed disabled:opacity-50">{saving ? <LoaderCircle className="animate-spin" size={16} /> : <Check size={16} />}{saving ? "Registrando…" : `Confirmar para ${selectedIds.length || "…"}`}</button></footer>
        </form>
      </section>
    </div> : null}
  </section>;
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="min-w-0 rounded-lg bg-slate-50 p-3"><dt className="text-[10px] leading-tight text-slate-600">{label}</dt><dd className="mt-1 break-words text-xs font-semibold text-slate-900">{value}</dd></div>;
}

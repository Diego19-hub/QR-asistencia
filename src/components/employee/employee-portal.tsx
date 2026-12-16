"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { dateInTimeZone, formatDateOnly } from "@/lib/datetime";
import { Bell, CalendarDays, Clock3, History, LogOut, MessageSquareWarning, MoreHorizontal, RefreshCw, ShieldCheck, UserRound, WalletCards } from "lucide-react";

import { signOutEmployee } from "@/app/(employee)/mi-qr/actions";
import Link from "next/link";
import { EmployeeAdjustments } from "@/components/employee/employee-adjustments";
import { AttendanceNotificationCenter } from "@/components/notifications/attendance-notification-center";
import { EmployeeLaborHistory } from "@/components/employee/employee-labor-history";
import { LegalDocumentLinks } from "@/components/legal/legal-document-links";
import { CredentialCardExport } from "@/components/employees/credential-card-export";
import { useVisibleRefresh } from "@/lib/attendance/use-visible-refresh";

type PortalPayload = {
  linked: boolean;
  reason?: string;
  items: Array<{
    company: { id: string; name: string };
    employee: { id: string; number: string; firstName: string; lastName: string; active: boolean };
    branch: { id: string; name: string; timezone: string; active: boolean } | null;
    schedule: null | { assignment: { starts_on: string; ends_on: string | null; planned_start_local: string | null; planned_end_local: string | null; planned_minutes: number; timezone: string }; template: null | { name: string; kind: string; workday_type: string; entry_tolerance_minutes: number; days: Array<{ iso_weekday: number; start_local: string | null; end_local: string | null; scheduled_minutes: number; breaks: Array<{ start: string; end: string; minutes: number; ruleName: string; countsAsWork: boolean; required: boolean }> }> } };
    attendance: Array<{ id: string; local_work_date: string; status: "open" | "closed" | "pending_review"; started_at: string; ended_at: string | null; originalStartedAt: string | null; originalEndedAt: string | null; correctionApplied: boolean; sourceKind?: "qr_scan" | "agreed_correction" | "owner_direct"; employeeAcknowledgementStatus?: "pending" | "confirmed" | null; effectiveEvents: Array<{ event_type: string; occurred_at: string }>; latestEvent: { event_type: string; occurred_at: string } | null; totals: null | { presence_minutes: number; all_break_minutes: number; non_work_break_minutes: number; effective_work_minutes: number | null; scheduled_minutes: number | null; lateness_minutes: number | null; early_departure_minutes: number | null; detected_overtime_minutes: number | null; has_incomplete_breaks: boolean }; breaks: Array<{ id: string; counts_as_work: boolean; started_at: string; ended_at: string | null; is_incomplete: boolean }>; overtime: Array<{ id: string; minutes: number; status: string; reason: string; requested_at: string; decided_at: string | null }> }>;
    credential: { status: "active" | "revoked" | "not_issued"; issuedAt: string | null; revokedAt: string | null };
  }>;
  pagination?: { page: number; pages: number; total: number };
};
type EmployeePreAuthorization = { id: string; employee_id: string; local_work_date: string; authorized_minutes: number; reason: string; status: "authorized" | "reviewed" | "cancelled"; observed_schedule_excess_minutes: number | null; effective_work_minutes: number | null; created_at: string; reviewed_at: string | null; branch: { id: string; name: string; timezone: string } | null };
type EmployeeOvertimePayload = { preAuthorizations: EmployeePreAuthorization[]; limited: boolean };

type Tab = "resumen" | "horario" | "asistencias" | "historial" | "correcciones" | "notificaciones" | "horas-extra" | "credencial";
const tabs: Array<{ id: Tab; label: string; icon: typeof UserRound }> = [
  { id: "resumen", label: "Inicio", icon: UserRound },
  { id: "horario", label: "Mi horario", icon: CalendarDays },
  { id: "asistencias", label: "Asistencias", icon: Clock3 },
  { id: "historial", label: "Historial laboral", icon: History },
  { id: "correcciones", label: "Solicitudes y disputas", icon: MessageSquareWarning },
  { id: "notificaciones", label: "Notificaciones", icon: Bell },
  { id: "horas-extra", label: "Horas extra", icon: WalletCards },
  { id: "credencial", label: "Credencial", icon: ShieldCheck },
];
const secondaryTabs = tabs.filter(({ id }) => ["historial", "correcciones", "notificaciones", "horas-extra"].includes(id));
const primaryTabs = [
  { id: "resumen" as const, label: "Inicio", icon: UserRound },
  { id: "horario" as const, label: "Mi jornada", icon: CalendarDays },
  { id: "credencial" as const, label: "Mi QR", icon: ShieldCheck },
];
const weekdayNames = ["", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
const eventNames: Record<string, string> = { clock_in: "Entrada", break_start: "Inicio de descanso", break_end: "Regreso de descanso", clock_out: "Salida" };
const card = "rounded-2xl border border-slate-200 bg-white shadow-[0_4px_20px_rgba(18,38,75,.04)]";
function isPortalTab(value: string | null): value is Tab { return tabs.some((entry) => entry.id === value); }

function duration(minutes: number | null | undefined) {
  if (minutes == null) return "—";
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}
function time(value: string | null | undefined) { return value ? value.slice(0, 5) : "Variable"; }
function date(value: string | null | undefined) { return value ? formatDateOnly(value) : "—"; }
function timestamp(value: string | null | undefined, timezone?: string | null) {
  return value ? new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", ...(timezone ? { timeZone: timezone } : {}) }).format(new Date(value)) : "—";
}
function preAuthorizationStatus(status: "authorized" | "reviewed" | "cancelled") {
  return status === "authorized" ? "Autorizada por anticipado · pendiente de revisión"
    : status === "reviewed" ? "Revisada después de la jornada" : "Cancelada";
}

export function EmployeePortal({ legalDocumentsAvailable = false }: { legalDocumentsAvailable?: boolean }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const requestedTab = searchParams.get("tab");
  const [payload, setPayload] = useState<PortalPayload | null>(null);
  const [loading, setLoading] = useState(requestedTab !== "historial");
  const [error, setError] = useState("");
  const [page, setPage] = useState(1);
  const [overtimeState, setOvertimeState] = useState<{ key: number; status: "success"; payload: EmployeeOvertimePayload } | { key: number; status: "error"; message: string } | null>(null);
  const [overtimeRefreshKey, setOvertimeRefreshKey] = useState(0);
  const requestedEmployeeId = searchParams.get("employeeId");
  const [tab, setTab] = useState<Tab>(isPortalTab(requestedTab) ? requestedTab : "resumen");
  const [moreOpen, setMoreOpen] = useState(false);
  const [portalLoadEnabled, setPortalLoadEnabled] = useState(requestedTab !== "historial");
  const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
  const [employeeId, setEmployeeId] = useState(requestedEmployeeId ?? "");
  const [credentialQr, setCredentialQr] = useState<{ employeeId: string; dataUrl: string } | null>(null);
  const [credentialMeta, setCredentialMeta] = useState<{ employeeId: string; loading: boolean; message: string; recoverable: boolean | null } | null>(null);
  useEffect(() => {
    if (!isPortalTab(requestedTab)) return;
    const timer = window.setTimeout(() => {
      setTab(requestedTab);
      if (requestedTab !== "historial") setPortalLoadEnabled(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, [requestedTab]);
  const load = useCallback(async (nextPage: number, signal?: AbortSignal, silent = false) => {
    if (!silent) { setLoading(true); setError(""); setPayload(null); }
    try {
      const response = await fetch(`/api/employee/portal?page=${nextPage}`, { cache: "no-store", signal });
      const body = await response.json() as PortalPayload & { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar tu portal.");
      if (!signal?.aborted) {
        setPayload(body);
        if (body.items?.length) setEmployeeId((current) => body.items.some((item) => item.employee.id === current) ? current : body.items[0].employee.id);
      }
    } catch (reason) {
      if (reason instanceof DOMException && reason.name === "AbortError") return;
      if (!silent) setError(reason instanceof Error ? reason.message : "No fue posible cargar tu portal.");
    } finally { if (!silent && !signal?.aborted) setLoading(false); }
  }, [setError, setLoading, setPayload, setEmployeeId]);
  useVisibleRefresh(() => {
    void load(page, undefined, true);
    if (tab === "horas-extra") setOvertimeRefreshKey((value) => value + 1);
  }, tab !== "credencial" && tab !== "historial" && Boolean(payload));
  useEffect(() => {
    if (!portalLoadEnabled) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void load(page, controller.signal), 0);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [load, page, portalLoadEnabled]);

  useEffect(() => {
    if (tab !== "horas-extra") return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch("/api/employee/portal?section=overtime", { cache: "no-store", signal: controller.signal });
        const body = await response.json() as EmployeeOvertimePayload & { error?: { message?: string } };
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar tus horas extra.");
        if (!controller.signal.aborted) setOvertimeState({ key: overtimeRefreshKey, status: "success", payload: body });
      } catch (reason) {
        if (!(reason instanceof DOMException && reason.name === "AbortError") && !controller.signal.aborted) {
          setOvertimeState({ key: overtimeRefreshKey, status: "error", message: reason instanceof Error ? reason.message : "No fue posible cargar tus horas extra." });
        }
      }
    })();
    return () => controller.abort();
  }, [tab, overtimeRefreshKey]);

  const overtimePayload = overtimeState?.key === overtimeRefreshKey && overtimeState.status === "success" ? overtimeState.payload : null;
  const overtimeError = overtimeState?.key === overtimeRefreshKey && overtimeState.status === "error" ? overtimeState.message : "";
  const overtimeLoading = tab === "horas-extra" && !overtimePayload && !overtimeError;

  const item = useMemo(() => payload?.items.find((entry) => entry.employee.id === employeeId) ?? payload?.items[0] ?? null, [payload, employeeId]);

  useEffect(() => {
    if (tab !== "credencial" || !item) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`/api/employee/credential?employeeId=${encodeURIComponent(item.employee.id)}`, { cache: "no-store", signal: controller.signal });
        const body = await response.json() as { status?: string; token?: string; recoverable?: boolean; error?: { message?: string } };
        if (response.status === 401) {
          setCredentialQr(null);
          router.replace(`/login?next=${encodeURIComponent("/mi-qr")}`);
          return;
        }
        if (!response.ok) throw new Error(body.error?.message ?? "No fue posible cargar tu credencial.");
        let dataUrl: string | null = null;
        if (body.status === "active" && body.token) {
          const QRCode = await import("qrcode");
          dataUrl = await QRCode.toDataURL(body.token, { errorCorrectionLevel: "H", width: 360, margin: 3, color: { dark: "#14264a", light: "#ffffff" } });
        }
        if (!controller.signal.aborted) {
          setCredentialMeta({ employeeId: item.employee.id, loading: false, message: "", recoverable: body.recoverable ?? true });
          setCredentialQr(dataUrl ? { employeeId: item.employee.id, dataUrl } : null);
        }
      } catch (reason) {
        if (!controller.signal.aborted) {
          setCredentialMeta({ employeeId: item.employee.id, loading: false, message: reason instanceof Error ? reason.message : "No fue posible cargar tu credencial.", recoverable: null });
          setCredentialQr(null);
        }
      }
    })();
    return () => controller.abort();
  }, [item, router, tab]);
  function selectTab(next: Tab) {
    setMoreOpen(false);
    if (tab === "credencial" || next === "credencial") setCredentialQr(null);
    if (next === "credencial" && item) setCredentialMeta({ employeeId: item.employee.id, loading: true, message: "", recoverable: null });
    setTab(next);
    if (next !== "historial") {
      if (!payload) setLoading(true);
      setPortalLoadEnabled(true);
    }
  }
  function refreshCurrentView() {
    if (tab === "historial") setHistoryRefreshKey((value) => value + 1);
    else void load(page);
  }
  const currentSession = item?.attendance.find((session) => session.status === "open") ?? item?.attendance[0] ?? null;
  const getActiveCredentialQrDataUrl = useCallback(async () => {
    if (!item) throw new Error("No se pudo validar tu expediente de empleado.");
    const response = await fetch(`/api/employee/credential?employeeId=${encodeURIComponent(item.employee.id)}`, { cache: "no-store" });
    const body = await response.json() as { status?: string; token?: string; recoverable?: boolean; error?: { message?: string } };
    if (response.status === 401) {
      setCredentialQr(null);
      router.replace(`/login?next=${encodeURIComponent("/mi-qr")}`);
      throw new Error("Inicia sesión para exportar tu credencial.");
    }
    if (!response.ok) throw new Error(body.error?.message ?? "No se pudo validar tu credencial activa.");
    if (body.status !== "active" || !body.token) {
      setCredentialQr(null);
      const message = body.recoverable === false
        ? "La credencial no se puede recuperar. Solicita a la administración una nueva."
        : "La credencial ya no está activa y no se puede exportar.";
      setCredentialMeta({ employeeId: item.employee.id, loading: false, message, recoverable: body.recoverable ?? false });
      throw new Error(message);
    }
    const QRCode = await import("qrcode");
    return QRCode.toDataURL(body.token, { errorCorrectionLevel: "H", width: 512, margin: 4, color: { dark: "#14264a", light: "#ffffff" } });
  }, [item, router]);
  const overtimeSummary = useMemo(() => (item?.attendance ?? []).reduce((summary, session) => {
    summary.detected += session.totals?.detected_overtime_minutes ?? 0;
    for (const authorization of session.overtime) {
      if (authorization.status === "approved") summary.approved += authorization.minutes;
      if (authorization.status === "pending") summary.pending += authorization.minutes;
    }
    return summary;
  }, { detected: 0, approved: 0, pending: 0 }), [item]);
  const employeePreAuthorizations = useMemo(() => (overtimePayload?.preAuthorizations ?? [])
    .filter((authorization) => authorization.employee_id === item?.employee.id), [overtimePayload, item]);
  const preAuthorizationMinutes = useMemo(() => employeePreAuthorizations
    .filter((authorization) => authorization.status === "authorized")
    .reduce((sum, authorization) => sum + authorization.authorized_minutes, 0), [employeePreAuthorizations]);
  const portalNow = new Date();
  const localTodayByTimezone = new Map<string, string>();
  const upcomingPreAuthorizations = employeePreAuthorizations.filter((authorization) => {
    if (authorization.status !== "authorized") return false;
    const timezone = authorization.branch?.timezone ?? item?.branch?.timezone ?? "America/Mexico_City";
    if (!localTodayByTimezone.has(timezone)) localTodayByTimezone.set(timezone, dateInTimeZone(portalNow, timezone));
    return authorization.local_work_date >= localTodayByTimezone.get(timezone)!;
  });
  const upcomingPreAuthorizationIds = new Set(upcomingPreAuthorizations.map((authorization) => authorization.id));
  const historicalPreAuthorizations = employeePreAuthorizations.filter((authorization) => !upcomingPreAuthorizationIds.has(authorization.id));

  return <div className="readable-interface min-h-screen bg-[#f4f7fc] pb-24 text-slate-900 md:pb-8">
    <header className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
        <div className="flex min-w-0 items-center gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-xl bg-blue-700 text-white"><Clock3 size={20} /></div><div className="min-w-0"><p className="text-xs font-bold tracking-[.12em] text-slate-900">ASISTENCIA</p><p className="truncate text-[11px] text-slate-500">Portal del empleado{item ? ` · ${item.company.name}` : ""}</p></div></div>
        <div className="flex shrink-0 items-center gap-1 sm:gap-2"><Link href="/seleccionar-empresa" prefetch={false} aria-label="Cambiar empresa o rol" className="whitespace-nowrap rounded-lg px-1.5 py-2 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 sm:px-2 sm:text-[11px]"><span className="sm:hidden">Empresa</span><span className="hidden sm:inline">Cambiar empresa/rol</span></Link><Link href="/crear-empresa" aria-label="Crear empresa" className="whitespace-nowrap rounded-lg px-1.5 py-2 text-[10px] font-semibold text-blue-700 hover:bg-blue-50 sm:px-2 sm:text-[11px]"><span className="sm:hidden">Crear</span><span className="hidden sm:inline">Crear empresa</span></Link><button type="button" onClick={refreshCurrentView} disabled={loading && tab !== "historial"} className="grid size-10 shrink-0 place-items-center rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-50" aria-label="Actualizar"><RefreshCw size={16} className={loading && tab !== "historial" ? "animate-spin" : ""} /></button><form action={signOutEmployee}><button type="submit" aria-label="Cerrar sesión" className="grid size-10 shrink-0 place-items-center rounded-xl px-2 text-xs font-semibold text-slate-600 hover:bg-slate-100"><LogOut size={16} /><span className="sr-only">Cerrar sesión</span></button></form></div>
      </div>
    </header>
    <div className="mx-auto max-w-5xl px-4 py-5 sm:px-6 sm:py-8">
      {error ? <div role="alert" className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800"><span>{error}</span><button type="button" onClick={() => void load(page)} className="min-h-10 rounded-lg border border-rose-300 bg-white px-3 font-semibold text-rose-900">Reintentar</button></div> : null}
      {loading && !payload && tab !== "historial" ? <div className="space-y-4" aria-live="polite"><div className="h-36 animate-pulse rounded-2xl bg-white" /><div className="h-72 animate-pulse rounded-2xl bg-white" /></div> : null}
      {payload && !payload.linked ? <section className={`${card} mx-auto max-w-xl p-6 text-center sm:p-10`}><div className="mx-auto grid size-14 place-items-center rounded-2xl bg-amber-50 text-amber-700"><UserRound size={25} /></div><h1 className="mt-4 text-xl font-bold">Perfil de empleado no vinculado</h1><p className="mt-2 text-sm leading-6 text-slate-600">Tu cuenta no tiene un perfil de empleado activo asociado. Solicita a la administración que verifique la vinculación de tu cuenta. No se mostraron datos de otras personas.</p></section> : null}
      {item ? <>
        {payload && payload.items.length > 1 ? <label className="mb-4 block text-xs font-semibold text-slate-600">Empresa<select aria-label="Empresa" value={employeeId} onChange={(event) => { setCredentialQr(null); if (tab === "credencial") setCredentialMeta({ employeeId: event.target.value, loading: true, message: "", recoverable: null }); setEmployeeId(event.target.value); }} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm sm:max-w-sm">{payload.items.map((entry) => <option key={entry.employee.id} value={entry.employee.id}>{entry.company.name} · {entry.employee.firstName} {entry.employee.lastName}</option>)}</select></label> : null}
        <section className={`${card} overflow-hidden`}><div className="bg-gradient-to-r from-[#14264a] to-[#1c4489] p-5 text-white sm:p-7"><div className="flex flex-col justify-between gap-5 sm:flex-row sm:items-center"><div><p className="text-xs font-semibold uppercase tracking-[.16em] text-blue-200">Mi espacio</p><h1 className="mt-2 text-2xl font-bold sm:text-3xl">Hola, {item.employee.firstName}</h1><p className="mt-1 text-sm text-blue-100">{item.company.name} · {item.branch?.name ?? "Sin sucursal asignada"}</p></div><div className="rounded-xl border border-white/15 bg-white/10 px-4 py-3"><p className="text-[11px] uppercase tracking-wide text-blue-100">Identificador</p><p className="mt-1 text-sm font-semibold">{item.employee.number}</p></div></div></div><div className="grid divide-y divide-slate-100 sm:grid-cols-3 sm:divide-x sm:divide-y-0"><Summary label="Jornada actual" value={currentSession?.status === "pending_review" ? "Pendiente de revisión" : currentSession?.status === "open" ? "En curso" : currentSession ? "Cerrada" : "Sin registros"} detail={currentSession ? `${date(currentSession.local_work_date)} · ${eventNames[currentSession.latestEvent?.event_type ?? ""] ?? "Actividad registrada"}` : "La asistencia se registra mediante supervisión autorizada."} /><Summary label="Horas efectivas confirmadas" value={currentSession?.status === "pending_review" ? "No confirmado · pendiente de revisión" : currentSession?.status === "open" ? "Pendiente de cierre" : duration(currentSession?.totals?.effective_work_minutes)} detail="Solo se confirman horas al cerrar una jornada completa" /><Summary label="Credencial" value={credentialLabel(item.credential.status)} detail={item.credential.issuedAt ? `Emitida ${timestamp(item.credential.issuedAt, item.branch?.timezone)}` : "Consulta la sección Mi credencial"} /></div></section>
        <div className="relative mt-5 hidden md:block">
          <nav aria-label="Secciones del portal" className="grid grid-cols-4 gap-2 rounded-2xl border border-slate-200 bg-white p-2">
            {primaryTabs.map(({ id, label, icon: Icon }) => {
              const active = id === "horario" ? tab === "horario" || tab === "asistencias" : tab === id;
              return <button key={id} type="button" onClick={() => selectTab(id === "horario" && (tab === "horario" || tab === "asistencias") ? tab : id)} aria-current={active ? "page" : undefined} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${active ? "bg-blue-700 text-white" : "text-slate-600 hover:bg-slate-50"}`}><Icon size={17} />{label}</button>;
            })}
            <button type="button" onClick={() => setMoreOpen((open) => !open)} aria-expanded={moreOpen} aria-controls="employee-more-desktop" aria-current={secondaryTabs.some(({ id }) => id === tab) ? "page" : undefined} className={`inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold ${secondaryTabs.some(({ id }) => id === tab) ? "bg-blue-700 text-white" : "text-slate-600 hover:bg-slate-50"}`}><MoreHorizontal size={17} />Más</button>
          </nav>
          <div id="employee-more-desktop" aria-label="Más opciones" hidden={!moreOpen} className="absolute right-2 top-full z-30 mt-2 grid w-64 gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-lg">{secondaryTabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => selectTab(id)} aria-current={tab === id ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-left text-sm font-medium ${tab === id ? "bg-blue-50 text-blue-800" : "text-slate-700 hover:bg-slate-50"}`}><Icon size={17} />{label}</button>)}</div>
        </div>
        {(tab === "horario" || tab === "asistencias") ? <nav aria-label="Mi jornada" className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white p-1.5"><button type="button" onClick={() => selectTab("horario")} aria-current={tab === "horario" ? "page" : undefined} className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${tab === "horario" ? "bg-blue-50 text-blue-800" : "text-slate-600 hover:bg-slate-50"}`}>Horario</button><button type="button" onClick={() => selectTab("asistencias")} aria-current={tab === "asistencias" ? "page" : undefined} className={`min-h-10 rounded-lg px-3 text-sm font-semibold ${tab === "asistencias" ? "bg-blue-50 text-blue-800" : "text-slate-600 hover:bg-slate-50"}`}>Asistencias</button></nav> : null}
        <div className="mt-5 space-y-5">
          {tab === "resumen" ? <section className={`${card} p-5 sm:p-6`}><h2 className="text-lg font-bold">Estado de la jornada</h2><p className="mt-1 text-sm text-slate-500">Consulta tu última jornada registrada. Para marcar entrada, comida o salida, sigue el flujo con el supervisor autorizado.</p>{currentSession ? <div className="mt-5 grid gap-3 sm:grid-cols-2"><Info label="Estado" value={currentSession.status === "pending_review" ? "Pendiente de revisión" : currentSession.status === "open" ? "En curso" : "Cerrada"} /><Info label="Último movimiento" value={eventNames[currentSession.latestEvent?.event_type ?? ""] ?? "Sin movimientos"} /><Info label="Entrada" value={timestamp(currentSession.started_at, item.branch?.timezone)} /><Info label="Tiempo efectivo" value={currentSession.status === "open" ? "Pendiente de cierre" : duration(currentSession.totals?.effective_work_minutes)} /></div> : <p className="mt-5 rounded-xl bg-slate-50 p-4 text-sm text-slate-600">Aún no hay jornadas asociadas a tu perfil.</p>}</section> : null}
          {tab === "horario" ? <section className={`${card} overflow-hidden`}><div className="border-b border-slate-100 p-5 sm:p-6"><h2 className="text-lg font-bold">Mi horario</h2><p className="mt-1 text-sm text-slate-500">Asignación vigente para {item.branch?.name ?? "tu sucursal"}.</p></div>{item.schedule ? <><div className="px-5 pt-5 text-sm"><strong>{item.schedule.template?.name ?? "Horario variable"}</strong><span className="ml-2 text-slate-500">Vigente desde {date(item.schedule.assignment.starts_on)}{item.schedule.assignment.ends_on ? ` hasta ${date(item.schedule.assignment.ends_on)}` : ""}</span></div>{item.schedule.template ? <div className="divide-y divide-slate-100 p-5">{[...item.schedule.template.days].sort((a, b) => a.iso_weekday - b.iso_weekday).map((day) => <div key={day.iso_weekday} className="grid gap-2 py-3 sm:grid-cols-[120px_1fr]"><div className="text-sm font-semibold">{weekdayNames[day.iso_weekday]}</div><div className="text-sm text-slate-700">{time(day.start_local)} – {time(day.end_local)} <span className="text-slate-500">· {duration(day.scheduled_minutes)}</span>{day.breaks.length ? <div className="mt-2 flex flex-wrap gap-2">{day.breaks.map((breakItem, index) => <span key={`${day.iso_weekday}-${index}`} className="rounded-full bg-slate-100 px-2.5 py-1 text-[11px] text-slate-600">{breakItem.ruleName}: {time(breakItem.start)}–{time(breakItem.end)} · {breakItem.countsAsWork ? "Computa como trabajo" : "No computable"}</span>)}</div> : null}</div></div>)}</div> : <p className="p-5 text-sm text-slate-600">{time(item.schedule.assignment.planned_start_local)} – {time(item.schedule.assignment.planned_end_local)} · {duration(item.schedule.assignment.planned_minutes)}. La asignación no usa una plantilla semanal fija.</p>}</> : <p className="p-5 text-sm text-slate-600">No hay un horario vigente asociado a tu perfil. Consulta a la administración.</p>}</section> : null}
          {tab === "asistencias" ? <section className={`${card} overflow-hidden`}><div className="border-b border-slate-100 p-5"><h2 className="text-lg font-bold">Mis asistencias</h2><p className="mt-1 text-sm text-slate-500">Tus jornadas recientes y sus cálculos.</p></div>{item.attendance.length ? <div className="divide-y divide-slate-100">{item.attendance.map((session) => <article key={session.id} className="p-5"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className="font-semibold">{date(session.local_work_date)}</h3><span className={`rounded-full px-2.5 py-1 text-[11px] font-semibold ${session.status === "open" || session.status === "pending_review" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-800"}`}>{session.status === "pending_review" ? "Pendiente de revisión" : session.status === "open" ? "En curso" : "Cerrada"}</span>{session.sourceKind === "owner_direct" ? <span className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold ${session.employeeAcknowledgementStatus === "confirmed" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>{session.employeeAcknowledgementStatus === "confirmed" ? "Conformidad registrada" : "Conformidad pendiente"}</span> : null}{session.sourceKind === "agreed_correction" ? <span className="rounded-full border border-violet-200 bg-violet-50 px-2.5 py-1 text-[11px] font-semibold text-violet-900">Jornada incorporada por acuerdo · sin evidencia QR</span> : null}{session.correctionApplied ? <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-1 text-[11px] font-semibold text-emerald-900">Corrección aplicada · proyección vigente</span> : null}</div><p className="mt-2 text-xs text-slate-500">Entrada {timestamp(session.started_at, item.branch?.timezone)} · Salida {timestamp(session.ended_at, item.branch?.timezone)}</p>{session.correctionApplied ? <p className="mt-1 text-[11px] text-slate-500">Los movimientos originales se conservan; la tarjeta muestra el resultado de la resolución acordada.</p> : null}<div className="mt-4 grid grid-cols-2 gap-3 text-xs sm:grid-cols-4"><Info label="Permanencia" value={duration(session.totals?.presence_minutes)} /><Info label="Descansos" value={duration(session.totals?.all_break_minutes)} /><Info label="Tiempo efectivo confirmado" value={session.status === "pending_review" ? "No confirmado · pendiente de revisión" : session.status === "open" ? "Pendiente de cierre" : session.totals?.has_incomplete_breaks ? "No disponible · descanso incompleto" : duration(session.totals?.effective_work_minutes)} /><Info label="Excedente detectado" value={session.status === "open" || session.status === "pending_review" || session.totals?.has_incomplete_breaks ? "No disponible" : duration(session.totals?.detected_overtime_minutes)} /></div>{session.totals?.has_incomplete_breaks ? <p className="mt-3 text-xs font-medium text-amber-700">Jornada con un descanso incompleto.</p> : null}</article>)}</div> : <p className="p-5 text-sm text-slate-600">No hay asistencias para mostrar.</p>}{(payload?.pagination?.pages ?? 0) > 1 ? <div className="flex items-center justify-between border-t border-slate-100 p-4"><span className="text-xs text-slate-500">Página {page} de {payload?.pagination?.pages}</span><div className="flex gap-2"><button type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1 || loading} className="h-9 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Anterior</button><button type="button" onClick={() => setPage((value) => value + 1)} disabled={page >= (payload?.pagination?.pages ?? 1) || loading} className="h-9 rounded-lg border border-slate-200 px-3 text-xs disabled:opacity-40">Siguiente</button></div></div> : null}</section> : null}
          {tab === "horas-extra" ? <section aria-labelledby="employee-overtime-title" className={`${card} space-y-6 p-5 sm:p-6`}>
            <header><h2 id="employee-overtime-title" className="text-lg font-bold">Mis horas extra</h2><p className="mt-1 text-sm leading-6 text-slate-600">El excedente detectado, las autorizaciones anticipadas y el tiempo autorizado después de una jornada se muestran por separado. Una autorización anticipada no confirma horas trabajadas.</p></header>
            {overtimeError ? <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800"><span>{overtimeError}</span><button type="button" onClick={() => setOvertimeRefreshKey((value) => value + 1)} className="min-h-10 rounded-lg border border-rose-200 bg-white px-3 text-xs font-semibold">Reintentar</button></div> : null}
            {overtimeLoading && !overtimePayload ? <p role="status" className="text-sm text-slate-500">Cargando autorizaciones anticipadas…</p> : null}
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4"><Metric label="Excedente detectado · jornadas recientes" value={duration(overtimeSummary.detected)} /><Metric label="Autorizado después de la jornada · recientes" value={duration(overtimeSummary.approved)} /><Metric label="Solicitud posterior pendiente · recientes" value={duration(overtimeSummary.pending)} /><Metric label="Anticipado pendiente de revisión" value={duration(preAuthorizationMinutes)} /></div>
            <section aria-labelledby="employee-overtime-upcoming"><h3 id="employee-overtime-upcoming" className="font-semibold text-slate-900">Próximas autorizaciones</h3><p className="mt-1 text-xs leading-5 text-slate-500">Estas autorizaciones prevén tiempo extra; solo los registros de asistencia confirman el tiempo realmente trabajado.</p>
              {upcomingPreAuthorizations.length ? <div className="mt-3 grid gap-3 sm:grid-cols-2">{upcomingPreAuthorizations.map((authorization) => <article key={authorization.id} className="min-w-0 rounded-xl border border-blue-100 bg-blue-50/50 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-slate-900">{date(authorization.local_work_date)}</p><p className="mt-1 text-xs text-slate-600">{authorization.branch?.name ?? "Sucursal no disponible"}</p></div><span className="rounded-full bg-blue-100 px-2.5 py-1 text-xs font-semibold text-blue-900">{duration(authorization.authorized_minutes)}</span></div><p className="mt-3 break-words text-sm leading-5 text-slate-700">{authorization.reason}</p><p className="mt-3 text-xs font-medium text-blue-900">{preAuthorizationStatus(authorization.status)}</p></article>)}</div> : overtimePayload && !overtimeError ? <p className="mt-3 rounded-xl border border-dashed border-slate-200 p-4 text-sm text-slate-500">No tienes autorizaciones anticipadas próximas.</p> : null}
            </section>
            <section aria-labelledby="employee-overtime-history"><h3 id="employee-overtime-history" className="font-semibold text-slate-900">Historial de autorizaciones anticipadas</h3>
              {historicalPreAuthorizations.length ? <div className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200 px-4">{historicalPreAuthorizations.map((authorization) => <article key={authorization.id} className="py-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><p className="font-semibold text-slate-900">{date(authorization.local_work_date)} · {authorization.branch?.name ?? "Sucursal no disponible"}</p><p className="mt-1 text-xs text-slate-500">{preAuthorizationStatus(authorization.status)}</p></div><span className="text-sm font-semibold text-slate-800">{duration(authorization.authorized_minutes)}</span></div><p className="mt-2 break-words text-sm leading-5 text-slate-700">{authorization.reason}</p>{authorization.status === "reviewed" ? <p className="mt-2 text-xs leading-5 text-slate-500">Jornada revisada · tiempo efectivo: {duration(authorization.effective_work_minutes)} · excedente de horario observado: {duration(authorization.observed_schedule_excess_minutes)}. Al revisar, este registro deja de contar como anticipo pendiente; la autorización posterior vinculada a la jornada es el registro de referencia y no se suma otra vez al anticipo.</p> : null}</article>)}</div> : overtimePayload && !overtimeError ? <p className="mt-3 text-sm text-slate-500">Aún no hay autorizaciones anticipadas en el historial.</p> : null}
              {overtimePayload?.limited ? <p role="status" className="mt-3 text-xs text-amber-800">Se muestran las 1,000 autorizaciones anticipadas más recientes.</p> : null}
            </section>
            <section aria-labelledby="employee-overtime-after-work"><h3 id="employee-overtime-after-work" className="font-semibold text-slate-900">Autorizaciones después de la jornada</h3><div className="mt-2 divide-y divide-slate-100">{item.attendance.flatMap((session) => session.overtime.map((authorization) => <article key={authorization.id} className="py-3 text-sm"><div className="flex flex-wrap justify-between gap-2"><span className="font-medium">{date(session.local_work_date)} · {duration(authorization.minutes)}</span><span className="text-xs font-medium text-slate-500">{authorization.status === "approved" ? "Autorizada" : authorization.status === "pending" ? "Pendiente" : authorization.status === "rejected" ? "Rechazada" : authorization.status}</span></div>{authorization.reason ? <p className="mt-1 text-xs text-slate-500">{authorization.reason}</p> : null}</article>))}</div>{!item.attendance.some((session) => session.overtime.length > 0) ? <p className="mt-2 text-sm text-slate-500">No hay solicitudes posteriores asociadas a las jornadas recientes.</p> : null}</section>
          </section> : null}
          {tab === "correcciones" ? <EmployeeAdjustments key={item.company.id} companyId={item.company.id} targetAdjustmentId={searchParams.get("adjustmentId")} onApplied={() => { void load(page, undefined, true); }} /> : null}
          {tab === "notificaciones" ? <AttendanceNotificationCenter /> : null}
          {tab === "credencial" ? <section className={`${card} p-5 sm:p-6`}>
            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-xl bg-violet-50 text-violet-700"><ShieldCheck size={20} /></div>
              <div>
                <h2 className="text-lg font-bold">Mi credencial</h2>
                <p className="text-sm text-slate-600">Al llegar, muestra el QR en tu celular o en tu credencial impresa. El supervisor leerá el código para registrar tu asistencia.</p>
              </div>
            </div>
            <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50 p-4 text-center">
              <p role="status" className={`inline-flex rounded-full px-3 py-1 text-sm font-semibold ${item.credential.status === "active" ? "bg-emerald-100 text-emerald-900" : item.credential.status === "revoked" ? "bg-rose-100 text-rose-900" : "bg-slate-200 text-slate-800"}`}>{credentialLabel(item.credential.status)}</p>
              {item.credential.issuedAt ? <p className="mt-2 text-sm text-slate-600">Emitida el {timestamp(item.credential.issuedAt, item.branch?.timezone)}.</p> : null}
              {item.credential.revokedAt ? <p className="mt-1 text-sm text-slate-600">Revocada el {timestamp(item.credential.revokedAt, item.branch?.timezone)}.</p> : null}
              {tab === "credencial" && (!credentialMeta || credentialMeta.employeeId !== item.employee.id || credentialMeta.loading) ? <p role="status" className="mt-4 text-sm text-slate-600">Cargando QR…</p> : null}
              {credentialQr?.employeeId === item.employee.id && item.credential.status === "active" ? <CredentialCardExport qrDataUrl={credentialQr.dataUrl} getActiveQrDataUrl={getActiveCredentialQrDataUrl} employeeName={`${item.employee.firstName} ${item.employee.lastName}`} employeeNumber={item.employee.number} companyName={item.company.name} className="mt-4" /> : null}
              {credentialMeta?.employeeId === item.employee.id && credentialMeta.message ? <p role="alert" className="mt-4 text-sm text-rose-700">{credentialMeta.message}</p> : null}
              {credentialMeta?.employeeId === item.employee.id && !credentialMeta.loading && !credentialQr && !credentialMeta.message && item.credential.status === "not_issued" ? <p className="mt-4 text-sm leading-6 text-slate-600">Aún no tienes una credencial activa. Pide a la administración que la emita.</p> : null}
              {credentialMeta?.employeeId === item.employee.id && !credentialMeta.loading && !credentialQr && !credentialMeta.message && item.credential.status === "revoked" ? <p className="mt-4 text-sm leading-6 text-slate-600">Esta credencial está revocada. Pide a la administración una nueva.</p> : null}
              {credentialMeta?.employeeId === item.employee.id && !credentialMeta.loading && !credentialQr && !credentialMeta.message && item.credential.status === "active" && credentialMeta.recoverable === false ? <p className="mt-4 text-sm leading-6 text-amber-800">No podemos mostrar el QR. Pide a la administración que renueve la credencial; el QR anterior dejará de funcionar.</p> : null}
            </div>
          </section> : null}
        </div>
      </> : null}
      {tab === "historial" ? <div className="mt-5"><EmployeeLaborHistory key={item?.employee.id ?? "self-scoped"} timezone={item?.branch?.timezone ?? "America/Mexico_City"} refreshKey={historyRefreshKey} /></div> : null}
    </div>
    <div id="employee-more-mobile" aria-label="Más opciones" hidden={!moreOpen} className="fixed inset-x-3 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-40 grid gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl md:hidden">{secondaryTabs.map(({ id, label, icon: Icon }) => <button key={id} type="button" onClick={() => selectTab(id)} aria-current={tab === id ? "page" : undefined} className={`flex min-h-11 items-center gap-3 rounded-lg px-3 text-left text-sm font-medium ${tab === id ? "bg-blue-50 text-blue-800" : "text-slate-700 hover:bg-slate-50"}`}><Icon size={17} />{label}</button>)}</div>
    <nav aria-label="Navegación móvil" className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-4 border-t border-slate-200 bg-white/95 px-1 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden">
      {primaryTabs.map(({ id, label, icon: Icon }) => {
        const active = id === "horario" ? tab === "horario" || tab === "asistencias" : tab === id;
        return <button key={id} type="button" onClick={() => selectTab(id === "horario" && (tab === "horario" || tab === "asistencias") ? tab : id)} aria-label={label} aria-current={active ? "page" : undefined} className={`flex min-h-16 w-full flex-col items-center justify-center gap-1 px-1 text-xs font-semibold ${active ? "text-blue-700" : "text-slate-500"}`}><Icon size={19} /><span>{label}</span></button>;
      })}
      <button type="button" onClick={() => setMoreOpen((open) => !open)} aria-label="Más" aria-expanded={moreOpen} aria-controls="employee-more-mobile" aria-current={secondaryTabs.some(({ id }) => id === tab) ? "page" : undefined} className={`flex min-h-16 w-full flex-col items-center justify-center gap-1 px-1 text-xs font-semibold ${moreOpen || secondaryTabs.some(({ id }) => id === tab) ? "text-blue-700" : "text-slate-500"}`}><MoreHorizontal size={19} /><span>Más</span></button>
    </nav>
    <footer className="mx-auto max-w-5xl px-4 py-5 sm:px-6">
      <LegalDocumentLinks enabled={legalDocumentsAvailable} />
    </footer>
  </div>;
}

function credentialLabel(status: string) { return status === "active" ? "Activa" : status === "revoked" ? "Revocada" : "Aún no emitida"; }
function Summary({ label, value, detail }: { label: string; value: string; detail: string }) { return <div className="p-5"><p className="text-xs text-slate-500">{label}</p><p className="mt-1 text-xl font-bold text-slate-900">{value}</p><p className="mt-1 text-xs leading-5 text-slate-500">{detail}</p></div>; }
function Metric({ label, value }: { label: string; value: string }) { return <div className="rounded-xl border border-slate-100 bg-slate-50 p-4"><p className="text-xs text-slate-500">{label}</p><p className="mt-2 text-lg font-bold">{value}</p></div>; }
function Info({ label, value }: { label: string; value: string }) { return <div><p className="text-[11px] text-slate-500">{label}</p><p className="mt-1 text-sm font-semibold text-slate-800">{value}</p></div>; }

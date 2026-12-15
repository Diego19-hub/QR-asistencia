"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronLeft, ChevronRight, Clock3, LoaderCircle, Plus, X } from "lucide-react";

import { buildConfirmedOwnerDirectBatch, summarizeOwnerDirectMovements, type OwnerDirectMovement } from "@/lib/attendance/owner-direct-preparation";
import { localDateTimeCandidates, localDateTimeParts } from "@/lib/attendance/correction-local-time";
import { dateInTimeZone } from "@/lib/datetime";

type Branch = { id: string; name: string; timezone: string };
type Employee = { id: string; employee_number: string; first_name: string; last_name: string; active: boolean; branch_id: string | null };
type LocalMovement = { id: string; eventType: OwnerDirectMovement["eventType"]; date: string; time: string; breakRuleId?: string; offsetCandidate?: string };
type PreparedItem = {
  employee: { id: string; name: string };
  workDate: string;
  timezone: string;
  scheduleReference: { label: string; breaks: Array<{ breakRuleId?: string; countsAsWork: boolean }> } | null;
  templatePreview: { available: true; summary: { movements: OwnerDirectMovement[] } } | { available: false; reason: string } | null;
  requiresExplicitConfirmation: true;
  canSubmit: boolean;
  conflict: { message: string } | null;
};
type PreviewResponse = { items: PreparedItem[]; error?: { message?: string } };
type EmployeeResponse = { items: Employee[]; pagination: { page: number; pages: number }; error?: { message?: string } };
type ResultItem = { employeeId: string; sessionId?: string; employeeAcknowledgementStatus?: "pending" | "confirmed"; error?: string };
type DirectResponse = { items?: ResultItem[]; error?: { message?: string } };
type Props = { companyId: string; branches: Branch[]; onCreated: (workDate: string, branchId: string) => void };

const labels: Record<LocalMovement["eventType"], string> = { clock_in: "Entrada", break_start: "Inicio del descanso", break_end: "Fin del descanso", clock_out: "Salida" };
const inputClass = "min-h-11 w-full min-w-0 rounded-xl border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-blue-700 focus:outline-none focus:ring-4 focus:ring-blue-100";
const buttonClass = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl px-4 text-sm font-semibold focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:cursor-not-allowed disabled:opacity-50";

function formatDuration(minutes: number) {
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")} min`;
}

function movementFromInstant(movement: OwnerDirectMovement, timezone: string, id: string): LocalMovement {
  const parts = localDateTimeParts(movement.occurredAt, timezone);
  return { id, eventType: movement.eventType, date: parts.date, time: parts.time, ...(movement.breakRuleId ? { breakRuleId: movement.breakRuleId } : {}) };
}

function getMovementInstant(movement: LocalMovement, timezone: string): string | null {
  const candidates = localDateTimeCandidates(movement.date, movement.time, timezone);
  if (candidates.length === 1) return candidates[0]!.iso;
  return candidates.find((candidate) => candidate.iso === movement.offsetCandidate)?.iso ?? null;
}

export function OwnerDirectAttendanceWizard({ companyId, branches, onCreated }: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const requestIdRef = useRef<string | null>(null);
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [branchId, setBranchId] = useState("");
  const branch = branches.find((item) => item.id === branchId) ?? null;
  const [workDate, setWorkDate] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [employeePages, setEmployeePages] = useState(1);
  const [selected, setSelected] = useState<string[]>([]);
  const [preview, setPreview] = useState<PreparedItem[]>([]);
  const [mode, setMode] = useState<"template" | "custom">("template");
  const [movements, setMovements] = useState<Record<string, LocalMovement[]>>({});
  const [confirmed, setConfirmed] = useState<Record<string, boolean>>({});
  const [loadingEmployees, setLoadingEmployees] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [results, setResults] = useState<ResultItem[] | null>(null);

  useEffect(() => {
    if (open && !dialogRef.current?.open) dialogRef.current?.showModal();
    if (!open && dialogRef.current?.open) dialogRef.current.close();
  }, [open]);

  useEffect(() => {
    if (!open || !branchId) return;
    const controller = new AbortController();
    const params = new URLSearchParams({ companyId, picker: "true", page: String(page), pageSize: "20", active: "true", branchId });
    if (search.trim()) params.set("search", search.trim());
    void fetch(`/api/employees?${params}`, { cache: "no-store", signal: controller.signal })
      .then(async (response) => {
        const body = await response.json() as EmployeeResponse;
        if (!response.ok) throw new Error(body.error?.message || "No fue posible cargar los empleados.");
        if (controller.signal.aborted) return;
        setEmployees(body.items ?? []);
        setEmployeePages(body.pagination?.pages ?? 1);
      })
      .catch((cause: unknown) => { if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "No fue posible cargar los empleados."); })
      .finally(() => { if (!controller.signal.aborted) setLoadingEmployees(false); });
    return () => controller.abort();
  }, [branchId, companyId, open, page, search]);

  function resetDraft() {
    setStep(1); setBranchId(""); setWorkDate(""); setSearch(""); setPage(1); setEmployees([]); setSelected([]);
    setPreview([]); setMovements({}); setConfirmed({}); setResults(null); setError(""); setMode("template"); requestIdRef.current = null;
  }

  function close() {
    if (busy) return;
    if (!results && (selected.length > 0 || Object.values(confirmed).some(Boolean)) && !window.confirm("¿Cerrar y descartar esta captura sin enviar?")) return;
    setOpen(false); resetDraft();
  }

  function changeScope(next: Partial<{ branchId: string; workDate: string }>) {
    if (next.branchId !== undefined) setBranchId(next.branchId);
    if (next.workDate !== undefined) setWorkDate(next.workDate);
    if (next.branchId !== undefined) {
      setLoadingEmployees(Boolean(next.branchId)); setEmployees([]); setPage(1); setSearch(""); setEmployeePages(1);
    }
    setSelected([]); setPreview([]); setMovements({}); setConfirmed({}); setError(""); requestIdRef.current = null;
  }

  async function loadPreview() {
    if (!branch || !workDate || !selected.length || selected.length > 100) return;
    setBusy(true); setError("");
    try {
      const response = await fetch(`/api/attendance/direct/preview?companyId=${encodeURIComponent(companyId)}`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ branchId, workDate, employeeIds: selected }), cache: "no-store",
      });
      const body = await response.json() as PreviewResponse;
      if (!response.ok) throw new Error(body.error?.message || "No fue posible preparar esta captura.");
      setPreview(body.items);
      const initial: Record<string, LocalMovement[]> = {};
      for (const item of body.items) {
        const template = item.templatePreview?.available ? item.templatePreview.summary.movements : [];
        initial[item.employee.id] = template.map((movement, index) => movementFromInstant(movement, item.timezone, `${item.employee.id}-${index}`));
      }
      setMovements(initial); setMode("template"); setConfirmed({}); requestIdRef.current = null; setStep(2);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No fue posible preparar esta captura."); }
    finally { setBusy(false); }
  }

  function selectMode(next: "template" | "custom") {
    setMode(next); setConfirmed({}); requestIdRef.current = null;
    if (next === "custom") {
      setMovements(Object.fromEntries(preview.map((item) => [item.employee.id, [
        { id: `${item.employee.id}-entry`, eventType: "clock_in", date: workDate, time: "" },
        { id: `${item.employee.id}-exit`, eventType: "clock_out", date: workDate, time: "" },
      ]])));
    } else {
      setMovements(Object.fromEntries(preview.map((item) => [item.employee.id, item.templatePreview?.available
        ? item.templatePreview.summary.movements.map((movement, index) => movementFromInstant(movement, item.timezone, `${item.employee.id}-${index}`)) : []])));
    }
  }

  function updateMovement(employeeId: string, movementId: string, changes: Partial<LocalMovement>) {
    setMovements((current) => ({ ...current, [employeeId]: (current[employeeId] ?? []).map((movement) => movement.id === movementId ? { ...movement, ...changes } : movement) }));
    setConfirmed((current) => ({ ...current, [employeeId]: false })); requestIdRef.current = null;
  }

  function excludeEmployee(employeeId: string) {
    setSelected((current) => current.filter((id) => id !== employeeId));
    setPreview((current) => current.filter((item) => item.employee.id !== employeeId));
    setMovements((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== employeeId)));
    setConfirmed((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== employeeId)));
    requestIdRef.current = null;
  }

  function addBreak(employeeId: string) {
    const current = movements[employeeId] ?? [];
    const pair = crypto.randomUUID();
    const insertion = current.findIndex((movement) => movement.eventType === "clock_out");
    const pairMoves: LocalMovement[] = [
      { id: `${pair}-start`, eventType: "break_start", date: workDate, time: "" },
      { id: `${pair}-end`, eventType: "break_end", date: workDate, time: "" },
    ];
    const next = [...current]; next.splice(insertion < 0 ? next.length : insertion, 0, ...pairMoves);
    setMovements((value) => ({ ...value, [employeeId]: next })); setConfirmed((value) => ({ ...value, [employeeId]: false })); requestIdRef.current = null;
  }

  function removeBreak(employeeId: string, movement: LocalMovement) {
    const pairPrefix = movement.id.endsWith("-start") ? movement.id.slice(0, -6) : movement.id.slice(0, -4);
    setMovements((value) => ({ ...value, [employeeId]: (value[employeeId] ?? []).filter((item) => item.id !== `${pairPrefix}-start` && item.id !== `${pairPrefix}-end`) }));
    setConfirmed((value) => ({ ...value, [employeeId]: false })); requestIdRef.current = null;
  }

  const review = useMemo(() => preview.map((item) => {
    const draft = movements[item.employee.id] ?? [];
    const resolved = draft.map((movement) => ({ movement, instant: getMovementInstant(movement, item.timezone) }));
    const sorted = [...resolved].sort((a, b) => (a.instant ? Date.parse(a.instant) : Number.MAX_SAFE_INTEGER) - (b.instant ? Date.parse(b.instant) : Number.MAX_SAFE_INTEGER));
    const payloadMovements = sorted.map(({ movement, instant }) => instant ? ({ eventType: movement.eventType, occurredAt: instant, ...(movement.breakRuleId ? { breakRuleId: movement.breakRuleId } : {}) }) : null);
    const breakRules = new Map((item.scheduleReference?.breaks ?? []).filter((rule) => rule.breakRuleId).map((rule) => [rule.breakRuleId!, rule.countsAsWork]));
    const summary = payloadMovements.every(Boolean) ? summarizeOwnerDirectMovements(payloadMovements as OwnerDirectMovement[], breakRules) : null;
    const future = payloadMovements.some((movement) => movement && Date.parse(movement.occurredAt) > Date.now());
    const missingBreakEnd = draft.filter((movement) => movement.eventType === "break_start").length !== draft.filter((movement) => movement.eventType === "break_end").length;
    return { item, draft, payload: payloadMovements.filter((movement): movement is OwnerDirectMovement => Boolean(movement)), summary, future, missingTime: resolved.some(({ instant }) => !instant), missingBreakEnd };
  }), [preview, movements]);
  const canAdvanceToReview = review.length > 0 && review.every(({ item, summary, future, missingTime, missingBreakEnd }) => item.canSubmit && Boolean(summary) && !future && !missingTime && !missingBreakEnd);
  const canSubmit = canAdvanceToReview && review.every(({ item }) => confirmed[item.employee.id]);

  async function submit() {
    if (!canSubmit || busy || !branch) return;
    setBusy(true); setError("");
    const requestId = requestIdRef.current ?? crypto.randomUUID(); requestIdRef.current = requestId;
    const items = buildConfirmedOwnerDirectBatch(review.filter(({ item }) => !item.conflict).map(({ item, payload }) => ({
      employeeId: item.employee.id, workDate, movements: payload,
      scheduleTemplateConfirmed: mode === "template", ownerConfirmed: confirmed[item.employee.id] === true,
      breakRuleCountsAsWork: new Map((item.scheduleReference?.breaks ?? []).filter((rule) => rule.breakRuleId).map((rule) => [rule.breakRuleId!, rule.countsAsWork])),
    })));
    if (!items) { setBusy(false); setError("Revisa los movimientos y confirma cada empleado antes de registrar."); return; }
    try {
      const response = await fetch(`/api/attendance/direct?companyId=${encodeURIComponent(companyId)}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ branchId, requestId, items }) });
      const body = await response.json() as DirectResponse;
      if (!response.ok) throw new Error(body.error?.message || "No se pudo registrar la asistencia.");
      setResults(body.items ?? []); setStep(3); requestIdRef.current = null; onCreated(workDate, branchId);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "No se pudo registrar la asistencia."); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" onClick={() => { setOpen(true); setLoadingEmployees(Boolean(branches[0])); setWorkDate(branches[0] ? dateInTimeZone(new Date(), branches[0].timezone) : ""); setBranchId(branches[0]?.id ?? ""); }} className={`${buttonClass} bg-[#14264a] text-white shadow-sm hover:bg-blue-900`}>
      <Clock3 size={17} aria-hidden="true" /> Registrar asistencia
    </button>
    <dialog ref={dialogRef} aria-labelledby="direct-attendance-title" onCancel={(event) => { event.preventDefault(); close(); }} onClick={(event) => { if (event.target === dialogRef.current) close(); }} onClose={() => { if (open) setOpen(false); }} className="fixed inset-0 m-0 h-[100dvh] max-h-[100dvh] w-full max-w-none overflow-hidden bg-transparent p-0 text-slate-900 backdrop:bg-slate-950/50">
      {open ? <div className="mx-auto flex h-full w-full max-w-4xl flex-col overflow-hidden bg-white shadow-2xl sm:my-[3dvh] sm:h-[94dvh] sm:rounded-2xl sm:border sm:border-slate-200">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-slate-200 px-4 py-4 sm:px-6"><div className="min-w-0"><p className="text-xs font-bold uppercase tracking-wider text-blue-800">Captura directa · sin escanear QR</p><h2 id="direct-attendance-title" className="mt-1 text-xl font-bold tracking-tight sm:text-2xl">Registrar asistencia</h2><p className="mt-1 text-sm text-slate-600">Registra los horarios realmente trabajados. La plantilla solo sirve como referencia.</p></div><button type="button" onClick={close} aria-label="Cerrar captura" className="grid size-11 shrink-0 place-items-center rounded-xl border border-slate-300 hover:bg-slate-50"><X size={19} /></button></header>
        <nav aria-label="Pasos de registro" className="grid shrink-0 grid-cols-3 gap-1 border-b border-slate-200 px-3 py-3 sm:px-6">{["Fecha y empleados", "Movimientos", "Revisión"].map((label, index) => <div key={label} aria-current={step === index + 1 ? "step" : undefined} className={`min-w-0 rounded-xl px-2 py-2 text-center text-xs font-semibold sm:text-sm ${step === index + 1 ? "bg-blue-50 text-blue-950" : "text-slate-500"}`}><span className="mr-1">{index + 1}.</span>{label}</div>)}</nav>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 sm:px-6 sm:py-5">
          {error ? <p role="alert" className="mb-4 rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-900">{error}</p> : null}
          {step === 1 ? <section aria-labelledby="direct-step-one" className="space-y-5"><div><h3 id="direct-step-one" className="text-lg font-bold">¿Qué jornada vas a registrar?</h3><p className="mt-1 text-sm text-slate-600">Selecciona una fecha pasada o de hoy, una sucursal y hasta 100 empleados.</p></div>
            <div className="grid gap-4 sm:grid-cols-2"><label className="block text-sm font-semibold">Sucursal<select className={`${inputClass} mt-1`} value={branchId} onChange={(event) => changeScope({ branchId: event.target.value })}><option value="">Selecciona una sucursal</option>{branches.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label><label className="block text-sm font-semibold">Fecha laboral<input aria-label="Fecha laboral" className={`${inputClass} mt-1`} type="date" value={workDate} max={branch ? dateInTimeZone(new Date(), branch.timezone) : undefined} onChange={(event) => changeScope({ workDate: event.target.value })} /></label></div>
            <div className="rounded-2xl border border-slate-200 p-3 sm:p-4"><div className="flex flex-wrap items-center justify-between gap-2"><div><h4 className="font-bold">Empleados</h4><p className="text-xs text-slate-600">{selected.length} seleccionados · máximo 100</p></div>{loadingEmployees ? <span role="status" className="inline-flex items-center gap-2 text-xs text-slate-500"><LoaderCircle className="animate-spin" size={15} />Cargando</span> : null}</div>
              <label className="mt-3 block text-sm font-medium">Buscar empleado<input className={`${inputClass} mt-1`} value={search} onChange={(event) => { setLoadingEmployees(true); setSearch(event.target.value); setPage(1); }} placeholder="Nombre o número" /></label>
              <div aria-label="Empleados disponibles" className="mt-3 divide-y divide-slate-100 rounded-xl border border-slate-200">{employees.map((employee) => <label key={employee.id} className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2 hover:bg-slate-50"><input type="checkbox" className="size-5 accent-blue-900" checked={selected.includes(employee.id)} disabled={!selected.includes(employee.id) && selected.length >= 100} onChange={(event) => setSelected((value) => event.target.checked ? [...value, employee.id] : value.filter((id) => id !== employee.id))} /><span className="min-w-0"><span className="block truncate text-sm font-semibold">{employee.first_name} {employee.last_name}</span><span className="block text-xs text-slate-500">No. {employee.employee_number}</span></span></label>)}{!employees.length && !loadingEmployees ? <p className="p-4 text-center text-sm text-slate-600">No hay empleados activos disponibles en esta sucursal.</p> : null}</div>
              <div className="mt-3 flex items-center justify-between gap-3"><button type="button" disabled={page <= 1 || loadingEmployees} onClick={() => { setLoadingEmployees(true); setPage((value) => value - 1); }} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50">Anterior</button><span aria-live="polite" className="text-xs text-slate-600">Página {page} de {employeePages}</span><button type="button" disabled={page >= employeePages || loadingEmployees} onClick={() => { setLoadingEmployees(true); setPage((value) => value + 1); }} className="min-h-11 rounded-xl border border-slate-300 px-3 text-sm font-semibold disabled:opacity-50">Siguiente</button></div>
            </div><p className="rounded-xl bg-blue-50 p-3 text-sm leading-6 text-blue-950">Solo se registran jornadas cerradas con entrada, salida y descansos emparejados, cuando los hubo. No se crean marcas futuras ni jornadas abiertas.</p>
          </section> : null}
          {step === 2 ? <section aria-labelledby="direct-step-two" className="space-y-5"><div><h3 id="direct-step-two" className="text-lg font-bold">Prepara los horarios realmente trabajados</h3><p className="mt-1 text-sm text-slate-600">La jornada histórica es una plantilla informativa. Confirma o ajusta cada movimiento con base en lo ocurrido.</p></div>
            <fieldset className="grid gap-2 sm:grid-cols-2"><legend className="mb-2 text-sm font-semibold">Forma de preparar los movimientos</legend><label className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 ${mode === "template" ? "border-blue-700 bg-blue-50" : "border-slate-300"}`}><input type="radio" name="direct-mode" checked={mode === "template"} onChange={() => selectMode("template")} /><span><strong className="block text-sm">Jornada cumplida según horario</strong><span className="text-xs text-slate-600">Precarga el horario como referencia por empleado.</span></span></label><label className={`flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border p-3 ${mode === "custom" ? "border-blue-700 bg-blue-50" : "border-slate-300"}`}><input type="radio" name="direct-mode" checked={mode === "custom"} onChange={() => selectMode("custom")} /><span><strong className="block text-sm">Registrar movimientos personalizados</strong><span className="text-xs text-slate-600">Captura entrada, salida y descansos reales.</span></span></label></fieldset>
            <div className="space-y-4">{preview.map((item) => { const list = movements[item.employee.id] ?? []; const templateUnavailable = !item.templatePreview?.available; return <article key={item.employee.id} className="min-w-0 rounded-2xl border border-slate-200 p-3 sm:p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div className="min-w-0"><h4 className="truncate font-bold">{item.employee.name}</h4><p className="mt-1 text-xs text-slate-600">{item.workDate} · {item.timezone} · {item.scheduleReference?.label ?? "Sin horario histórico disponible"}</p></div>{item.conflict ? <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-semibold text-rose-900">Conflicto</span> : <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-900">Disponible</span>}</div>
              {item.conflict ? <div role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-sm text-rose-900"><p>{item.conflict.message} No se puede registrar a este empleado en esta captura.</p><button type="button" onClick={() => excludeEmployee(item.employee.id)} className="mt-2 min-h-11 rounded-lg border border-rose-300 bg-white px-3 font-semibold text-rose-900">Quitar de esta captura</button></div> : <>
                {mode === "template" && templateUnavailable ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-950">El horario histórico no está disponible para esta fecha. Captura los movimientos reales en modo personalizado.</p> : null}
                <ol aria-label={`Movimientos de ${item.employee.name}`} className="mt-3 space-y-2">{list.map((movement) => {
                  const candidates = movement.date && movement.time ? localDateTimeCandidates(movement.date, movement.time, item.timezone) : [];
                  return <li key={movement.id} className="grid min-w-0 grid-cols-1 items-end gap-2 rounded-xl bg-slate-50 p-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]"><span className="text-xs font-bold text-slate-700">{labels[movement.eventType]}</span><label className="block text-xs font-semibold text-slate-700">Fecha<input aria-label={`Fecha de ${labels[movement.eventType]} · ${item.employee.name}`} className={`${inputClass} mt-1`} type="date" value={movement.date} onChange={(event) => updateMovement(item.employee.id, movement.id, { date: event.target.value, offsetCandidate: undefined })} /></label><div className="flex min-w-0 items-end gap-2"><label className="min-w-0 flex-1 text-xs font-semibold text-slate-700">Hora<input aria-label={`Hora de ${labels[movement.eventType]} · ${item.employee.name}`} className={`${inputClass} mt-1`} type="time" value={movement.time} onChange={(event) => updateMovement(item.employee.id, movement.id, { time: event.target.value, offsetCandidate: undefined })} /></label>{candidates.length > 1 ? <label className="min-w-0 flex-1 text-xs font-semibold">Desfase UTC<select aria-label={`Desfase de ${labels[movement.eventType]} · ${item.employee.name}`} className={`${inputClass} mt-1`} value={movement.offsetCandidate ?? ""} onChange={(event) => updateMovement(item.employee.id, movement.id, { offsetCandidate: event.target.value })}><option value="">Elige una hora</option>{candidates.map((candidate) => <option key={candidate.iso} value={candidate.iso}>{new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", timeZoneName: "shortOffset" }).format(new Date(candidate.iso))}</option>)}</select></label> : null}{movement.eventType.startsWith("break_") ? <button type="button" aria-label={`Eliminar descanso de ${item.employee.name}`} onClick={() => removeBreak(item.employee.id, movement)} className="mb-0.5 grid size-11 shrink-0 place-items-center rounded-xl border border-slate-300 bg-white"><X size={17} /></button> : null}</div></li>;
                })}</ol>
                <button type="button" onClick={() => addBreak(item.employee.id)} className="mt-3 inline-flex min-h-11 items-center gap-2 rounded-xl border border-slate-300 px-3 text-sm font-semibold text-slate-800"><Plus size={16} />Agregar descanso</button>
                {mode === "template" && !templateUnavailable ? <p className="mt-2 text-xs text-slate-600">Revisa cada movimiento: la plantilla no constituye evidencia de asistencia.</p> : null}
              </>}</article>; })}</div>
          </section> : null}
          {step === 3 ? <section aria-labelledby="direct-step-three" className="space-y-4"><div><h3 id="direct-step-three" className="text-lg font-bold">Revisa y confirma por empleado</h3><p className="mt-1 text-sm text-slate-600">Confirma que cada horario coincide con lo realmente trabajado. La captura quedará pendiente de revisión por la persona empleada.</p></div>
            {results ? <div role="status" aria-live="polite" className="space-y-3">{preview.map((item) => { const result = results.find((entry) => entry.employeeId === item.employee.id); return <article key={item.employee.id} className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><h4 className="font-bold text-emerald-950">{item.employee.name}</h4><p className="mt-1 text-sm text-emerald-900">{workDate} · {branch?.name ?? "Sucursal"}</p><p className="mt-1 text-sm text-emerald-900">{result ? "Asistencia registrada" : "Resultado no disponible"} · {result?.employeeAcknowledgementStatus === "pending" ? "Pendiente de revisión por la persona empleada" : "Estado de conformidad no disponible"}</p></article>; })}</div> : review.map(({ item, draft, summary, future, missingTime, missingBreakEnd }) => <article key={item.employee.id} className="rounded-2xl border border-slate-200 p-4"><div className="flex flex-wrap items-start justify-between gap-2"><h4 className="font-bold">{item.employee.name}</h4>{summary && !future && !item.conflict ? <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-900">Listo para confirmar</span> : <span className="rounded-full bg-amber-50 px-3 py-1 text-xs font-bold text-amber-950">Falta información</span>}</div>
              <ol className="mt-3 space-y-2">{draft.map((movement) => { const instant = getMovementInstant(movement, item.timezone); const candidateCount = movement.date && movement.time ? localDateTimeCandidates(movement.date, movement.time, item.timezone).length : 0; return <li key={movement.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm"><span>{labels[movement.eventType]}</span><span className="font-semibold">{movement.date || "Fecha pendiente"} · {movement.time || "Hora pendiente"}{candidateCount > 1 ? " · hora ambigua" : ""}{candidateCount === 0 && movement.time ? " · hora no válida" : ""}{instant && Date.parse(instant) > Date.now() ? " · futura" : ""}</span></li>; })}</ol>
              {summary ? <dl className="mt-3 grid grid-cols-2 gap-2 text-sm sm:grid-cols-3"><div className="rounded-lg bg-blue-50 p-3"><dt className="text-xs text-slate-600">Entrada</dt><dd className="mt-1 font-bold">{localDateTimeParts(summary.entryAt, item.timezone).date} · {localDateTimeParts(summary.entryAt, item.timezone).time}</dd></div><div className="rounded-lg bg-blue-50 p-3"><dt className="text-xs text-slate-600">Salida</dt><dd className="mt-1 font-bold">{localDateTimeParts(summary.exitAt, item.timezone).date} · {localDateTimeParts(summary.exitAt, item.timezone).time}</dd></div><div className="rounded-lg bg-blue-50 p-3"><dt className="text-xs text-slate-600">Descansos</dt><dd className="mt-1 font-bold">{formatDuration(summary.breakMinutes)} · {formatDuration(summary.nonWorkingBreakMinutes)} no laborados</dd></div><div className="col-span-2 rounded-lg bg-blue-50 p-3 sm:col-span-1"><dt className="text-xs text-slate-600">Tiempo efectivo</dt><dd className="mt-1 font-bold">{formatDuration(summary.effectiveWorkMinutes)}</dd></div></dl> : null}
              {item.conflict ? <p className="mt-3 text-sm text-rose-900">Conflicto: {item.conflict.message}</p> : missingTime ? <p className="mt-3 text-sm text-amber-950">Completa fecha y hora válidas para cada movimiento.</p> : missingBreakEnd ? <p className="mt-3 text-sm text-amber-950">Completa o elimina el descanso incompleto.</p> : future ? <p className="mt-3 text-sm text-amber-950">La captura no admite movimientos futuros.</p> : !summary ? <p className="mt-3 text-sm text-amber-950">Revisa el orden: entrada, descansos emparejados y salida, sin horarios superpuestos.</p> : null}
              {!results ? <label className="mt-4 flex min-h-12 cursor-pointer items-start gap-3 rounded-xl border border-slate-200 p-3"><input type="checkbox" className="mt-0.5 size-5 accent-blue-900" checked={confirmed[item.employee.id] === true} disabled={!summary || future || Boolean(item.conflict)} onChange={(event) => { setConfirmed((value) => ({ ...value, [item.employee.id]: event.target.checked })); requestIdRef.current = null; }} /><span className="text-sm font-semibold leading-5">Confirmo que estos son los movimientos realmente trabajados por esta persona.</span></label> : null}
            </article>)}
          </section> : null}
        </div>
        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-200 bg-white px-4 py-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-6"><div aria-live="polite" className="text-xs text-slate-600">{step === 1 ? `${selected.length} empleados` : step === 2 ? `${preview.filter((item) => item.canSubmit).length} sin conflicto de ${preview.length}` : results ? "Captura completada" : `${Object.values(confirmed).filter(Boolean).length} de ${preview.length} confirmados`}</div><div className="flex w-full gap-2 sm:w-auto">{step > 1 && !results ? <button type="button" disabled={busy} onClick={() => setStep(step === 3 ? 2 : 1)} className={`${buttonClass} flex-1 border border-slate-300 text-slate-800 sm:flex-none`}><ChevronLeft size={16} />Atrás</button> : null}{step === 1 ? <button type="button" disabled={!branchId || !workDate || !selected.length || busy || !branches.length} onClick={loadPreview} className={`${buttonClass} flex-1 bg-[#14264a] text-white sm:flex-none`}>{busy ? <LoaderCircle size={17} className="animate-spin" /> : null}Preparar movimientos<ChevronRight size={16} /></button> : null}{step === 2 ? <button type="button" disabled={!canAdvanceToReview || busy} onClick={() => setStep(3)} className={`${buttonClass} flex-1 bg-[#14264a] text-white sm:flex-none`}>Revisar y confirmar<ChevronRight size={16} /></button> : null}{step === 3 && !results ? <button type="button" disabled={!canSubmit || busy} onClick={submit} className={`${buttonClass} flex-1 bg-emerald-800 text-white sm:flex-none`}>{busy ? <LoaderCircle size={17} className="animate-spin" /> : <Check size={17} />}Registrar jornada{busy ? "…" : ""}</button> : null}{results ? <button type="button" onClick={close} className={`${buttonClass} flex-1 bg-[#14264a] text-white sm:flex-none`}>Listo</button> : null}</div></footer>
      </div> : null}
    </dialog>
  </>;
}

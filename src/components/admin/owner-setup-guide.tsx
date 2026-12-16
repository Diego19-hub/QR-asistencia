"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { ArrowRight, Check, ClipboardList, QrCode, Store, Users, X } from "lucide-react";

import { useAdminContext } from "@/components/admin/admin-context";

type ProgressStep = { id: string; title: string; requirement: "required" | "optional" | "not_applicable"; status: "verified" | "pending" | "unavailable" | "not_applicable"; summary: string; href?: string };
type SetupProgress = { status: "complete" | "in_progress" | "unavailable"; steps: ProgressStep[] };
type GuideStep = { label: string; href?: string; requirement: ProgressStep["requirement"]; status: ProgressStep["status"]; summary: string; action: string; icon: typeof Store };

function guideSteps(progress: SetupProgress): GuideStep[] {
  const find = (id: string): ProgressStep | undefined => progress.steps.find((item) => item.id === id);
  const fallback = (id: string, title: string): ProgressStep => ({ id, title, requirement: "required", status: "unavailable", summary: "No se pudo comprobar este paso." });
  const company = find("company") ?? fallback("company", "Empresa");
  const branch = find("branches") ?? fallback("branches", "Sucursal");
  const schedule = find("schedules") ?? fallback("schedules", "Horario");
  const employee = find("employees") ?? fallback("employees", "Empleados");
  const credential = find("credentials") ?? fallback("credentials", "Credencial QR");
  const businessStatus = [company, branch].some((item) => item.status === "unavailable")
    ? "unavailable"
    : [company, branch].some((item) => item.status === "pending") ? "pending" : "verified";
  const businessIssue = company.status !== "verified" ? company : branch.status !== "verified" ? branch : null;
  const businessSummary = businessStatus === "verified"
    ? "La empresa está disponible y hay una sucursal activa."
    : businessIssue ? `${businessIssue.title}: ${businessIssue.summary}` : "No se pudo comprobar la empresa y su sucursal.";
  return [
    { label: "Empresa y sucursal", href: company.href ?? branch.href, requirement: "required", status: businessStatus, summary: businessSummary, action: "Configurar", icon: Store },
    { label: "Horario", href: schedule.href, requirement: "optional", status: schedule.status, summary: schedule.status === "verified" ? "Ya hay un horario activo." : schedule.summary, action: "Configurar", icon: ClipboardList },
    { label: "Primer empleado", href: employee.href, requirement: "required", status: employee.status, summary: employee.summary, action: "Agregar", icon: Users },
    { label: "Credencial QR", href: credential.href ?? employee.href, requirement: credential.requirement, status: credential.status, summary: credential.status === "not_applicable" ? "Este paso se habilita al agregar un empleado." : credential.summary, action: credential.status === "not_applicable" ? "Ver empleados" : "Generar", icon: QrCode },
  ];
}

const allowedSetupRoutes = new Set(["/admin/configuracion", "/admin/configuracion#asistencia", "/admin/configuracion#avanzada", "/admin/horarios", "/admin/empleados"]);

export function OwnerSetupGuide() {
  const { company } = useAdminContext();
  const [progress, setProgress] = useState<SetupProgress | null>(null);
  const [dismissed, setDismissed] = useState<boolean | null>(null);
  const [reopenRequested, setReopenRequested] = useState(false);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const storageKey = `qr-owner-setup-dismissed:${company.companyId}`;

  useEffect(() => {
    if (company.role !== "owner") return;
    const frame = window.requestAnimationFrame(() => {
      const requested = window.location.hash === "#guia-inicial";
      if (requested) setReopenRequested(true);
      try {
        if (requested) window.localStorage.removeItem(storageKey);
        setDismissed(requested ? false : window.localStorage.getItem(storageKey) === "true");
      } catch { setDismissed(false); }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [company.role, storageKey]);

  useEffect(() => {
    const reopen = () => {
      if (window.location.hash !== "#guia-inicial") return;
      try { window.localStorage.removeItem(storageKey); } catch { /* La guía puede reabrirse sin persistir el cierre. */ }
      setDismissed(false);
      setReopenRequested(true);
      window.requestAnimationFrame(() => document.getElementById("guia-inicial")?.scrollIntoView({ block: "center" }));
    };
    window.addEventListener("hashchange", reopen);
    return () => window.removeEventListener("hashchange", reopen);
  }, [storageKey]);

  const loadProgress = useCallback(async (signal: AbortSignal) => {
    const response = await fetch("/api/help/setup-progress", { cache: "no-store", signal });
    const body = await response.json() as { progress?: SetupProgress; error?: string };
    if (!response.ok || !body.progress || !Array.isArray(body.progress.steps)) throw new Error(body.error ?? "No fue posible consultar el progreso.");
    if (!body.progress.steps.every((item) => item && typeof item.id === "string" && typeof item.title === "string"
      && ["required", "optional", "not_applicable"].includes(item.requirement)
      && ["verified", "pending", "unavailable", "not_applicable"].includes(item.status)
      && typeof item.summary === "string" && (item.href === undefined || typeof item.href === "string"))) throw new Error("No se pudo revisar el avance.");
    if (!signal.aborted) {
      setProgress({ ...body.progress, steps: body.progress.steps.map((item) => ({ ...item, href: item.href && allowedSetupRoutes.has(item.href) ? item.href : undefined })) });
      setError("");
    }
  }, []);

  useEffect(() => {
    if (company.role !== "owner" || dismissed !== false) return;
    const controller = new AbortController();
    const task = window.setTimeout(() => {
      loadProgress(controller.signal).catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setError(reason instanceof Error ? reason.message : "No fue posible consultar el progreso.");
          setProgress(null);
        }
      });
    }, 0);
    return () => { window.clearTimeout(task); controller.abort(); };
  }, [company.role, dismissed, loadProgress, retry]);

  const steps = progress ? guideSteps(progress) : [];
  const requiredSteps = steps.filter((step) => step.requirement === "required" && step.status !== "not_applicable");
  const completed = requiredSteps.filter((step) => step.status === "verified").length;
  const isComplete = progress?.status === "complete";
  const dismiss = () => {
    try { window.localStorage.setItem(storageKey, "true"); } catch { /* El cierre sigue vigente durante esta visita. */ }
    setDismissed(true);
    setReopenRequested(false);
    if (window.location.hash === "#guia-inicial") window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}`);
  };

  if (company.role !== "owner" || (dismissed !== false && !reopenRequested) || (isComplete && !reopenRequested)) return null;

  return <section id="guia-inicial" aria-labelledby="owner-setup-title" className="rounded-2xl border border-blue-200 bg-gradient-to-br from-blue-50 to-white p-4 shadow-[0_2px_12px_rgba(24,39,75,.035)] sm:p-5">
    <div className="flex items-start justify-between gap-3">
      <div><p className="text-xs font-semibold text-blue-700">Para empezar</p><h2 id="owner-setup-title" className="mt-1 text-base font-bold text-slate-950">Configura lo básico de tu negocio</h2><p className="mt-1 text-sm text-slate-600">Avanza a tu ritmo. Puedes usar la aplicación mientras tanto.</p></div>
      <button type="button" onClick={dismiss} aria-label="Cerrar guía de configuración" className="grid size-9 shrink-0 place-items-center rounded-lg text-slate-500 hover:bg-white hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><X size={18} /></button>
    </div>
    {progress ? <>
      <div className="mt-4 flex items-center gap-3"><progress className="h-2 flex-1 accent-blue-700" max={Math.max(requiredSteps.length, 1)} value={completed} aria-label="Progreso de los pasos necesarios" /><span className="shrink-0 text-xs font-semibold text-slate-600">{completed} de {requiredSteps.length} pasos necesarios. Horario opcional.</span></div>
      <ol className="mt-3 grid gap-2 sm:grid-cols-2">
        {steps.map(({ label, href, requirement, status, summary, icon: Icon, action }, index) => {
          const done = status === "verified";
          const statusText = done ? "Listo" : status === "pending" ? "Pendiente" : status === "unavailable" ? "No se pudo comprobar" : "Después del empleado";
          return <li key={label} className="flex min-w-0 items-start gap-3 rounded-xl border border-slate-200/80 bg-white px-3 py-2.5">
          <span className={`mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg ${done ? "bg-emerald-50 text-emerald-700" : "bg-slate-50 text-slate-500"}`}>{done ? <Check size={16} aria-label="Completado" /> : <Icon size={16} />}</span>
          <span className="min-w-0 flex-1"><span className="block text-xs font-semibold text-slate-800">{index + 1}. {label} {requirement === "optional" ? <span className="font-normal text-violet-700">(opcional)</span> : null}</span><span className={`mt-0.5 block text-[11px] ${done ? "text-emerald-700" : "text-slate-500"}`}>{statusText}</span><span className="mt-1 block text-xs leading-5 text-slate-600">{summary}</span></span>
          {!done && href && allowedSetupRoutes.has(href) ? <Link href={href} className="inline-flex min-h-9 shrink-0 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500">{action}<ArrowRight size={14} /></Link> : null}
          </li>;
        })}
      </ol>
    </> : error ? <div role="status" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900"><span>No se pudo actualizar el progreso. Puedes continuar usando la aplicación.</span><button type="button" onClick={() => setRetry((value) => value + 1)} className="min-h-9 rounded-lg px-2 font-semibold hover:bg-amber-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-600">Reintentar</button></div> : <p className="mt-4 text-xs text-slate-500" role="status">Consultando tu progreso…</p>}
  </section>;
}

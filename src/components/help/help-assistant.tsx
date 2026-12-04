"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { usePathname } from "next/navigation";
import { BotMessageSquare, CircleHelp, Maximize2, Minus, Send, X } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import type { ManualHelpGuide } from "@/lib/help/manual-assistant";

type Message = {
  kind: "user" | "assistant";
  text: string;
  found?: boolean;
  references?: { heading: string; href: string }[];
  diagnostic?: DiagnosticResult;
  suggestions?: string[];
  providerStatus?: "not_configured" | "manual_only" | "used" | "unavailable" | "insufficient_context" | "privacy_blocked";
  retryQuestion?: string;
};
type DiagnosticId = "employees" | "qr_credential" | "schedules" | "branches" | "terminals" | "permissions" | "attendance" | "reports";
type DiagnosticOption = { id: DiagnosticId; title: string; href: string };
type DiagnosticResult = { id: DiagnosticId; title: string; status: "ok" | "issue" | "unavailable" | "needs_input"; summary: string; cause?: string; steps: string[]; href?: string; clarification?: string };
type SetupStep = { id: string; title: string; requirement: "required" | "optional" | "not_applicable"; status: "verified" | "pending" | "unavailable" | "not_applicable"; summary: string; href?: string; guideId?: string; diagnosticId?: DiagnosticId };
type SetupProgress = { status: "complete" | "in_progress" | "unavailable"; steps: SetupStep[]; nextStepId?: string };
const helpRoutes: Record<string, string> = {
  "/login": "Inicio de sesión",
  "/seleccionar-empresa": "Elegir empresa",
  "/admin/configuracion": "Configuración",
  "/admin/configuracion#asistencia": "Configuración de asistencia",
  "/admin/configuracion#avanzada": "Usuarios y accesos",
  "/admin/empleados": "Empleados",
  "/admin/horarios": "Horarios",
  "/scanner": "Escáner",
  "/terminal": "Terminal autónoma",
  "/admin/supervisores": "Supervisores y dispositivos",
  "/mi-qr": "Mi QR",
  "/admin/asistencias": "Asistencias",
  "/admin/reportes": "Reportes",
  "/admin/horas-extra": "Horas extra",
};
const pages = [
  ["/login", "Inicio de sesión"], ["/seleccionar-empresa", "Selección de empresa"], ["/admin", "Panel"],
  ["/admin/configuracion", "Configuración"], ["/admin/supervisores", "Supervisores y dispositivos"],
  ["/admin/empleados", "Empleados"], ["/admin/horarios", "Horarios"], ["/admin/asistencias", "Asistencias"],
  ["/admin/reportes", "Reportes"], ["/admin/horas-extra", "Horas extra"], ["/scanner", "Escáner"], ["/mi-qr", "Portal del empleado"],
] as const;

function currentPage(pathname: string) {
  if (pathname.startsWith("/admin/empleados/")) return "/admin/empleados";
  return pages.some(([path]) => path === pathname) ? pathname : "/admin";
}

export function HelpAssistant() {
  const pathname = usePathname();
  const employeePortal = pathname === "/mi-qr";
  const [activePanel, setActivePanel] = useState<"chat" | "report" | null>(null);
  const [externalModalOpen, setExternalModalOpen] = useState(false);
  const [chatMinimized, setChatMinimized] = useState(false);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [asking, setAsking] = useState(false);
  const [initialSuggestions, setInitialSuggestions] = useState<string[]>([]);
  const [guides, setGuides] = useState<ManualHelpGuide[]>([]);
  const [diagnostics, setDiagnostics] = useState<DiagnosticOption[]>([]);
  const [setupAvailable, setSetupAvailable] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [setupProgress, setSetupProgress] = useState<SetupProgress | null>(null);
  const [setupLoading, setSetupLoading] = useState(false);
  const [setupError, setSetupError] = useState("");
  const [diagnosticResult, setDiagnosticResult] = useState<DiagnosticResult | null>(null);
  const [runningDiagnostic, setRunningDiagnostic] = useState<DiagnosticId | null>(null);
  const [activeGuide, setActiveGuide] = useState<ManualHelpGuide | null>(null);
  const [guideStepIndex, setGuideStepIndex] = useState(0);
  const [completedGuideSteps, setCompletedGuideSteps] = useState<number[]>([]);
  const [guideAnnouncementVersion, setGuideAnnouncementVersion] = useState(0);
  const [guideAnnouncement, setGuideAnnouncement] = useState("");
  const [suggestionsLoaded, setSuggestionsLoaded] = useState(false);
  const [suggestionsError, setSuggestionsError] = useState("");
  const [suggestionsRetryVersion, setSuggestionsRetryVersion] = useState(0);
  const [description, setDescription] = useState("");
  const [page, setPage] = useState("/admin");
  const [sending, setSending] = useState(false);
  const [reportMessage, setReportMessage] = useState("");
  const [reportError, setReportError] = useState("");
  const helpButtonRef = useRef<HTMLButtonElement>(null);
  const reportButtonRef = useRef<HTMLButtonElement>(null);
  const lastTriggerRef = useRef<"chat" | "report" | null>(null);
  const panelWasOpen = useRef(false);
  const scopeToken = useRef<string | null>(null);
  const contextRequest = useRef(0);
  const diagnosticRequest = useRef(0);
  const setupRequest = useRef(0);

  useEffect(() => {
    if (activePanel === "chat") {
      document.getElementById(chatMinimized ? "chat-minimize-toggle" : "help-question")?.focus();
      panelWasOpen.current = true;
    } else if (activePanel === "report") {
      document.getElementById("help-report-description")?.focus();
      panelWasOpen.current = true;
    } else if (panelWasOpen.current) {
      (lastTriggerRef.current === "report" ? reportButtonRef : helpButtonRef).current?.focus();
      panelWasOpen.current = false;
    }
  }, [activePanel, chatMinimized]);

  useEffect(() => {
    if (!activePanel) return;
    const onKeyDown = (event: KeyboardEvent) => { if (event.key === "Escape") setActivePanel(null); };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activePanel]);

  useEffect(() => {
    const updateModalState = () => {
      const open = document.querySelector('[role="dialog"][aria-modal="true"], [role="alertdialog"][aria-modal="true"]') !== null;
      setExternalModalOpen((current) => current === open ? current : open);
    };
    updateModalState();
    const observer = new MutationObserver(updateModalState);
    observer.observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["role", "aria-modal"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (activePanel !== "chat") return;
    const controller = new AbortController();
    const refreshContext = async () => {
      const requestId = ++contextRequest.current;
      try {
        const response = await fetch(`/api/help/suggestions?page=${encodeURIComponent(currentPage(pathname))}`, { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("No se pudieron cargar las preguntas recomendadas.");
        const body = await response.json() as { suggestions?: string[]; guides?: ManualHelpGuide[]; diagnostics?: DiagnosticOption[]; setupAvailable?: boolean; scopeToken?: string };
        if (requestId !== contextRequest.current) return;
        if (typeof body.scopeToken === "string") {
          if (scopeToken.current && scopeToken.current !== body.scopeToken) {
            setMessages([]);
            setQuestion("");
            setActiveGuide(null);
            setDiagnosticResult(null);
            setSetupProgress(null);
            setSetupError("");
            setCompletedGuideSteps([]);
            setGuideStepIndex(0);
          }
          scopeToken.current = body.scopeToken;
        }
        setInitialSuggestions(Array.isArray(body.suggestions) ? body.suggestions.slice(0, 6) : []);
        setGuides(Array.isArray(body.guides) ? body.guides.filter((guide) => guide
          && typeof guide.id === "string" && typeof guide.title === "string" && typeof guide.question === "string"
          && typeof guide.heading === "string" && Object.hasOwn(helpRoutes, guide.href)
          && Array.isArray(guide.steps) && guide.steps.length > 0 && guide.steps.length <= 8
          && guide.steps.every((step) => typeof step === "string" && step.length <= 600)).slice(0, 6) : []);
        setDiagnostics(Array.isArray(body.diagnostics) ? body.diagnostics.filter((item) => item
          && ["employees", "qr_credential", "schedules", "branches", "terminals", "permissions", "attendance", "reports"].includes(item.id)
          && typeof item.title === "string" && Object.hasOwn(helpRoutes, item.href)).slice(0, 8) : []);
        setSetupAvailable(body.setupAvailable === true);
        setSuggestionsError("");
      } catch {
        if (!controller.signal.aborted && requestId === contextRequest.current) {
          setInitialSuggestions([]);
          setGuides([]);
          setDiagnostics([]);
          setSetupAvailable(false);
          setSetupProgress(null);
          setDiagnosticResult(null);
          setActiveGuide(null);
          setCompletedGuideSteps([]);
          setGuideStepIndex(0);
          setSuggestionsError("No se pudieron cargar las preguntas recomendadas. Puedes intentarlo de nuevo.");
        }
      } finally { if (!controller.signal.aborted) setSuggestionsLoaded(true); }
    };
    const browserClient = createClient();
    const { data: authListener } = browserClient.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") {
        scopeToken.current = null;
        setMessages([]);
        setInitialSuggestions([]);
        setGuides([]);
        setDiagnostics([]);
        setSetupAvailable(false);
        setSetupProgress(null);
        setSetupError("");
        setDiagnosticResult(null);
        setActiveGuide(null);
        setCompletedGuideSteps([]);
        setGuideStepIndex(0);
        setSuggestionsLoaded(false);
      } else if (event === "SIGNED_IN" || event === "USER_UPDATED") {
        void refreshContext();
      }
    });
    const onFocus = () => { if (document.visibilityState === "visible") void refreshContext(); };
    void refreshContext();
    const interval = window.setInterval(() => void refreshContext(), 30_000);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      controller.abort();
      contextRequest.current += 1;
      window.clearInterval(interval);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
      authListener.subscription.unsubscribe();
    };
  }, [activePanel, pathname, suggestionsRetryVersion]);

  async function askQuestion(input: string, addUserMessage = true) {
    const value = input.trim();
    if (!value || asking) return;
    const priorMessages = messages;
    if (addUserMessage) setMessages((items) => [...items, { kind: "user" as const, text: value }].slice(-12));
    setQuestion(""); setAsking(true);
    try {
      const history = priorMessages.slice(-6).map((message) => ({ role: message.kind, content: message.text.slice(0, 400) }));
      while (history.reduce((sum, item) => sum + item.content.length, 0) > 1_200) history.shift();
      const response = await fetch("/api/help/answer", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question: value, history, page: currentPage(pathname) }), cache: "no-store" });
      const body = await response.json() as { answer?: string; found?: boolean; error?: string; suggestions?: string[]; references?: Message["references"]; diagnostic?: DiagnosticResult; providerStatus?: Message["providerStatus"]; scopeToken?: string };
      if (!response.ok || !body.answer) throw new Error(body.error ?? "La ayuda no está disponible en este momento.");
      const references = Array.isArray(body.references) ? body.references.filter((reference) => reference && typeof reference.heading === "string" && Object.hasOwn(helpRoutes, reference.href)).slice(0, 4) : [];
      const diagnostic = body.diagnostic;
      if (diagnostic && (!(["employees", "qr_credential", "schedules", "branches", "terminals", "permissions", "attendance", "reports"] as string[]).includes(diagnostic.id)
        || !["ok", "issue", "unavailable", "needs_input"].includes(diagnostic.status)
        || typeof diagnostic.title !== "string" || typeof diagnostic.summary !== "string"
        || !Array.isArray(diagnostic.steps) || !diagnostic.steps.every((step) => typeof step === "string")
        || (diagnostic.href !== undefined && !Object.hasOwn(helpRoutes, diagnostic.href)))) throw new Error("El resultado del diagnóstico no es válido.");
      const assistantMessage: Message = { kind: "assistant", text: body.answer!, found: body.found, references, diagnostic, suggestions: Array.isArray(body.suggestions) ? body.suggestions.slice(0, 3) : [], providerStatus: body.providerStatus };
      if (typeof body.scopeToken === "string" && scopeToken.current && scopeToken.current !== body.scopeToken) {
        setMessages([{ kind: "assistant", text: "Cambió la sesión o la empresa activa. Vuelve a enviar la pregunta para continuar." }]);
        return;
      }
      if (typeof body.scopeToken === "string") scopeToken.current = body.scopeToken;
      setMessages((items) => [...items, assistantMessage].slice(-12));
    } catch (reason) {
      const detail = reason instanceof Error ? reason.message : "La ayuda no está disponible en este momento.";
      setMessages((items) => [...items, { kind: "assistant" as const, text: `No se pudo obtener una respuesta del servicio. ${detail} Puedes volver a intentarlo.`, retryQuestion: value }].slice(-12));
    } finally { setAsking(false); }
  }

  function ask(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void askQuestion(question);
  }

  async function runDiagnostic(id: DiagnosticId) {
    if (runningDiagnostic) return;
    const requestId = ++diagnosticRequest.current;
    setRunningDiagnostic(id);
    setDiagnosticResult(null);
    try {
      const employeeMatch = pathname.match(/^\/admin\/empleados\/([0-9a-f-]{36})(?:\/|$)/i);
      const response = await fetch("/api/help/diagnostics", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ diagnostic: id, ...(id === "qr_credential" && employeeMatch ? { employeeId: employeeMatch[1] } : {}) }),
        cache: "no-store",
      });
      const body = await response.json() as { diagnostic?: DiagnosticResult; scopeToken?: string; error?: string };
      if (!response.ok || !body.diagnostic) throw new Error(body.error ?? "No se pudo completar el diagnóstico.");
      if (requestId !== diagnosticRequest.current) return;
      if (body.scopeToken && scopeToken.current && body.scopeToken !== scopeToken.current) {
        setDiagnosticResult({ id, title: "Diagnóstico", status: "unavailable", summary: "Cambió la sesión o la empresa activa. Vuelve a cargar la ayuda antes de continuar.", steps: [] });
        return;
      }
      const item = body.diagnostic;
      if (item.id !== id || typeof item.title !== "string" || typeof item.summary !== "string"
        || !["ok", "issue", "unavailable", "needs_input"].includes(item.status)
        || !Array.isArray(item.steps) || !item.steps.every((step) => typeof step === "string")
        || (item.href !== undefined && !Object.hasOwn(helpRoutes, item.href))) throw new Error("La respuesta del diagnóstico no es válida.");
      setDiagnosticResult(item);
    } catch (reason) {
      if (requestId === diagnosticRequest.current) {
        setDiagnosticResult({ id, title: "Diagnóstico", status: "unavailable", summary: reason instanceof Error ? reason.message : "El diagnóstico no está disponible.", steps: [] });
      }
    } finally {
      if (requestId === diagnosticRequest.current) setRunningDiagnostic(null);
    }
  }

  async function loadSetupProgress() {
    if (setupLoading) return;
    const requestId = ++setupRequest.current;
    setSetupLoading(true);
    setSetupError("");
    try {
      const response = await fetch("/api/help/setup-progress", { cache: "no-store" });
      const body = await response.json() as { progress?: SetupProgress; scopeToken?: string; error?: string };
      if (!response.ok || !body.progress || !Array.isArray(body.progress.steps)) throw new Error(body.error ?? "No se pudo consultar el progreso.");
      if (requestId !== setupRequest.current) return;
      if (body.scopeToken && scopeToken.current && body.scopeToken !== scopeToken.current) {
        setSetupProgress(null);
        throw new Error("Cambió la sesión o la empresa activa. Actualiza el contexto de ayuda y vuelve a intentarlo.");
      }
      const steps = body.progress.steps.filter((item) => item && typeof item.id === "string" && typeof item.title === "string"
        && ["required", "optional", "not_applicable"].includes(item.requirement)
        && ["verified", "pending", "unavailable", "not_applicable"].includes(item.status)
        && typeof item.summary === "string" && (item.href === undefined || Object.hasOwn(helpRoutes, item.href))
        && (item.guideId === undefined || typeof item.guideId === "string"));
      if (steps.length !== body.progress.steps.length || !["complete", "in_progress", "unavailable"].includes(body.progress.status)) throw new Error("La respuesta de progreso no es válida.");
      setSetupProgress({ ...body.progress, steps });
    } catch (reason) {
      if (requestId === setupRequest.current) setSetupError(reason instanceof Error ? reason.message : "El progreso no está disponible.");
    } finally {
      if (requestId === setupRequest.current) setSetupLoading(false);
    }
  }

  function beginSetupGuide(step: SetupStep) {
    const guide = guides.find((item) => item.id === step.guideId && item.href === step.href);
    if (guide) beginGuide(guide);
  }

  function beginGuide(guide: ManualHelpGuide) {
    if (!Object.hasOwn(helpRoutes, guide.href) || !guide.steps.length) return;
    setActiveGuide(guide);
    setGuideStepIndex(0);
    setCompletedGuideSteps([]);
    setGuideAnnouncement(`Guía iniciada: ${guide.title}. Paso 1 de ${guide.steps.length}.`);
    setGuideAnnouncementVersion((version) => version + 1);
  }

  function abandonGuide() {
    setActiveGuide(null);
    setGuideStepIndex(0);
    setCompletedGuideSteps([]);
    setGuideAnnouncement("Guía abandonada. El progreso temporal se borró.");
    setGuideAnnouncementVersion((version) => version + 1);
  }

  function moveGuideBack() {
    if (guideStepIndex > 0) {
      setGuideStepIndex((index) => index - 1);
      setGuideAnnouncement("Volviste al paso anterior.");
      setGuideAnnouncementVersion((version) => version + 1);
    }
  }

  function repeatGuideStep() {
    if (!activeGuide || guideStepIndex >= activeGuide.steps.length) return;
    setGuideAnnouncement(`Se repite el paso ${guideStepIndex + 1}: ${activeGuide.steps[guideStepIndex]}`);
    setGuideAnnouncementVersion((version) => version + 1);
  }

  function continueGuide() {
    if (!activeGuide || guideStepIndex >= activeGuide.steps.length) return;
    setCompletedGuideSteps((steps) => steps.includes(guideStepIndex) ? steps : [...steps, guideStepIndex]);
    if (guideStepIndex + 1 < activeGuide.steps.length) {
      setGuideStepIndex((index) => index + 1);
      setGuideAnnouncement(`Marcaste el paso ${guideStepIndex + 1} como realizado. Paso ${guideStepIndex + 2} de ${activeGuide.steps.length}.`);
    } else {
      setGuideStepIndex(activeGuide.steps.length);
      setGuideAnnouncement("Guía completada; los pasos marcados no se verificaron automáticamente.");
    }
    setGuideAnnouncementVersion((version) => version + 1);
  }

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    const form = new FormData(event.currentTarget);
    setSending(true); setReportError(""); setReportMessage("");
    try {
      const response = await fetch("/api/help/report", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ description, page, website: form.get("website") }), cache: "no-store" });
      const body = await response.json() as { message?: string; error?: string };
      if (!response.ok) throw new Error(body.error ?? "No se pudo enviar el reporte.");
      setReportMessage(body.message ?? "Reporte enviado."); setDescription("");
    } catch (reason) { setReportError(reason instanceof Error ? reason.message : "No se pudo enviar el reporte."); }
    finally { setSending(false); }
  }

  function openPanel(panel: "chat" | "report") {
    lastTriggerRef.current = panel;
    if (panel === "report") setPage(currentPage(pathname));
    if (panel === "chat" && activePanel === "chat" && chatMinimized) {
      setChatMinimized(false);
      return;
    }
    if (panel !== "chat") setChatMinimized(false);
    setActivePanel((current) => current === panel ? null : panel);
  }

  const panelPosition = employeePortal
    ? "bottom-[11rem] max-h-[min(66dvh,calc(100dvh-12rem))] md:bottom-36 md:max-h-[min(76dvh,680px)]"
    : "bottom-[8.5rem] max-h-[min(76dvh,calc(100dvh-11rem))] sm:bottom-36 sm:max-h-[min(76dvh,680px)]";
  const minimizedPosition = employeePortal ? "bottom-[11rem] md:bottom-36" : "bottom-[8.5rem] sm:bottom-36";

  return <>
    <div hidden={externalModalOpen} className={`relative z-[60] mx-4 flex justify-end gap-2 ${employeePortal ? "mb-24" : "mb-4"}`}>
      <button ref={helpButtonRef} type="button" aria-haspopup="dialog" aria-controls="help-dialog" aria-expanded={activePanel === "chat" && !chatMinimized} onClick={() => openPanel("chat")} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-blue-700 px-3 text-xs font-semibold text-white shadow-lg transition hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 active:scale-[.98] sm:px-5 sm:text-sm">
        <CircleHelp size={18} aria-hidden="true" />Ayuda
      </button>
      <button ref={reportButtonRef} type="button" aria-label="Reportar un problema" title="Reportar un problema" aria-haspopup="dialog" aria-controls="report-dialog" aria-expanded={activePanel === "report"} onClick={() => openPanel("report")} className="inline-flex size-11 items-center justify-center rounded-full border border-blue-200 bg-white text-sm font-semibold text-blue-800 shadow-lg transition hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 active:scale-[.98] sm:h-11 sm:w-auto sm:gap-2 sm:px-5">
        <Send size={16} aria-hidden="true" /><span className="sr-only sm:not-sr-only">Reportar un problema</span>
      </button>
    </div>

    {activePanel === "chat" ? <section id="help-dialog" role="dialog" aria-modal="false" aria-labelledby="help-assistant-title" className={`fixed inset-x-3 ${chatMinimized ? minimizedPosition : panelPosition} z-[60] flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl ${chatMinimized ? "h-auto" : ""} sm:inset-x-auto sm:right-6 sm:w-[min(460px,calc(100vw-2rem))]`}>
      <header className="flex items-center justify-between border-b border-slate-100 bg-gradient-to-r from-blue-50 via-white to-white px-4 py-3"><div className="flex items-center gap-3"><span className="grid size-10 place-items-center rounded-xl bg-blue-100 text-blue-800"><BotMessageSquare size={20} aria-hidden="true" /></span><h2 id="help-assistant-title" className="text-base font-bold text-slate-950">Chatbot</h2></div><div className="flex items-center gap-1"><button id="chat-minimize-toggle" type="button" onClick={() => setChatMinimized((value) => !value)} aria-label={chatMinimized ? "Restaurar Chatbot" : "Minimizar Chatbot"} className="grid size-10 place-items-center rounded-lg text-slate-600 transition hover:bg-blue-100 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 active:bg-blue-200"><span className="sr-only">{chatMinimized ? "Restaurar" : "Minimizar"}</span>{chatMinimized ? <Maximize2 size={18} aria-hidden="true" /> : <Minus size={18} aria-hidden="true" />}</button><button type="button" onClick={() => { setChatMinimized(false); setActivePanel(null); }} aria-label="Cerrar Chatbot" className="grid size-10 place-items-center rounded-lg text-slate-600 transition hover:bg-slate-200 hover:text-slate-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 active:bg-slate-300"><X size={18} aria-hidden="true" /></button></div></header>
      {!chatMinimized ? <>
        <div aria-live="polite" aria-relevant="additions text" className="min-h-36 flex-1 space-y-4 overflow-y-auto bg-slate-50/70 p-4 sm:p-5">
          {!messages.length ? <><p className="rounded-2xl border border-blue-100 bg-white p-4 text-base leading-7 text-slate-700 shadow-sm">Hola. Elige una pregunta recomendada o escribe la tuya. Responderé con pasos que aparecen en el manual de usuario.</p>{initialSuggestions.length ? <section aria-label="Preguntas recomendadas" className="space-y-2"><h3 className="text-sm font-bold text-slate-700">Preguntas recomendadas</h3><div className="grid grid-cols-1 gap-2 sm:grid-cols-2">{initialSuggestions.map((suggestion) => <button key={suggestion} type="button" disabled={asking} onClick={() => void askQuestion(suggestion)} className="min-h-11 rounded-xl border border-blue-200 bg-white px-3 py-2 text-left text-sm font-medium leading-5 text-blue-900 transition hover:border-blue-400 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 active:bg-blue-100 disabled:cursor-wait disabled:opacity-60">{suggestion}</button>)}</div></section> : suggestionsError ? <div className="space-y-2"><p role="alert" className="text-sm text-rose-800">{suggestionsError}</p><button type="button" onClick={() => { setSuggestionsLoaded(false); setSuggestionsError(""); setSuggestionsRetryVersion((version) => version + 1); }} className="min-h-11 rounded-lg border border-blue-200 bg-white px-4 text-sm font-semibold text-blue-900 hover:bg-blue-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200">Reintentar preguntas</button></div> : !suggestionsLoaded ? <p role="status" className="text-sm text-slate-600">Cargando preguntas recomendadas…</p> : <p role="status" className="text-sm text-slate-600">No hay preguntas recomendadas para este acceso. Escribe una consulta sobre la página disponible.</p>}</> : null}
          {diagnostics.length ? <details open={!messages.length && !guides.length} className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-3">
            <summary className="cursor-pointer rounded-lg font-semibold text-emerald-950 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200">Comprobar configuración</summary>
            <p className="my-2 text-sm leading-5 text-slate-700">Revisiones de solo lectura. Se consulta solo el alcance autorizado de tu sesión; no se envían datos a Gemini.</p>
            <ul className="grid gap-2 sm:grid-cols-2">{diagnostics.map((item) => <li key={item.id}><button type="button" disabled={Boolean(runningDiagnostic)} onClick={() => void runDiagnostic(item.id)} className="min-h-11 w-full rounded-lg border border-emerald-200 bg-white px-3 py-2 text-left text-sm font-medium text-emerald-950 hover:bg-emerald-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 disabled:cursor-wait disabled:opacity-60">{runningDiagnostic === item.id ? `Comprobando ${item.title}…` : `Revisar ${item.title}`}</button></li>)}</ul>
            {diagnosticResult ? <section aria-live="polite" aria-label={`Resultado: ${diagnosticResult.title}`} className="mt-3 space-y-2 rounded-lg border border-slate-200 bg-white p-3">
              <div className="flex flex-wrap items-center gap-2"><h3 className="font-semibold text-slate-950">{diagnosticResult.title}</h3><span className={`rounded-full px-2 py-1 text-xs font-semibold ${diagnosticResult.status === "ok" ? "bg-emerald-100 text-emerald-900" : diagnosticResult.status === "issue" ? "bg-amber-100 text-amber-950" : "bg-slate-100 text-slate-800"}`}>{diagnosticResult.status === "ok" ? "Comprobación correcta" : diagnosticResult.status === "issue" ? "Problema comprobado" : diagnosticResult.status === "needs_input" ? "Falta seleccionar un elemento" : "No disponible"}</span></div>
              <p className="text-sm leading-6 text-slate-800">{diagnosticResult.summary}</p>
              {diagnosticResult.cause ? <p className="text-sm text-slate-700"><strong>Causa verificada:</strong> {diagnosticResult.cause}</p> : null}
              {diagnosticResult.steps.length ? <ol className="list-decimal space-y-1 pl-5 text-sm leading-5 text-slate-700">{diagnosticResult.steps.map((step, index) => <li key={`${index}-${step}`}>{step}</li>)}</ol> : null}
              <div className="flex flex-wrap gap-2">{diagnosticResult.href && Object.hasOwn(helpRoutes, diagnosticResult.href) ? <a href={diagnosticResult.href} className="inline-flex min-h-10 items-center rounded-lg border border-blue-200 bg-blue-50 px-3 text-sm font-semibold text-blue-900 underline-offset-2 hover:bg-blue-100 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200">Abrir {helpRoutes[diagnosticResult.href]}</a> : null}<button type="button" disabled={Boolean(runningDiagnostic)} onClick={() => void runDiagnostic(diagnosticResult.id)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-200 disabled:opacity-60">Repetir diagnóstico</button></div>
            </section> : null}
          </details> : null}
          {setupAvailable ? <section aria-label="Configuración inicial de empresa" className="rounded-xl border border-violet-200 bg-violet-50/70 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2"><div><h3 className="font-semibold text-violet-950">Configuración inicial de empresa</h3><p className="mt-1 text-sm text-slate-700">Revisa el avance real y abre una guía existente. El asistente solo consulta; no configura módulos.</p></div><button type="button" onClick={() => { setSetupOpen(true); if (!setupProgress) void loadSetupProgress(); }} disabled={setupLoading} className="min-h-10 rounded-lg border border-violet-300 bg-white px-3 text-sm font-semibold text-violet-950 hover:bg-violet-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 disabled:opacity-60">{setupLoading && !setupProgress ? "Consultando…" : setupProgress ? "Mostrar progreso" : "Consultar progreso"}</button></div>
            {setupOpen ? <div className="mt-3 space-y-3">
              {setupError ? <p role="alert" className="rounded-lg border border-rose-200 bg-white p-3 text-sm text-rose-800">{setupError}</p> : null}
              {setupProgress ? <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-3"><p role="status" className="text-sm font-semibold text-slate-900">{setupProgress.status === "complete" ? "Requisitos obligatorios comprobados" : setupProgress.status === "in_progress" ? "Configuración en curso" : "Hay información que no se pudo comprobar"}</p><button type="button" onClick={() => void loadSetupProgress()} disabled={setupLoading} className="min-h-10 rounded-lg border border-violet-200 px-3 text-sm font-semibold text-violet-950 hover:bg-violet-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-violet-200 disabled:opacity-60">{setupLoading ? "Actualizando…" : "Actualizar progreso"}</button></div>
                <ol className="space-y-2">{setupProgress.steps.map((item, index) => {
                  const statusText = item.status === "verified" ? "Verificado por el servidor" : item.status === "pending" ? "Pendiente" : item.status === "unavailable" ? "No disponible" : "No aplica";
                  const requirementText = item.requirement === "required" ? "Obligatorio" : item.requirement === "optional" ? "Opcional" : "No aplica";
                  const guide = guides.find((candidate) => candidate.id === item.guideId && candidate.href === item.href);
                  return <li key={item.id} className={`rounded-lg border bg-white p-3 ${setupProgress.nextStepId === item.id ? "border-violet-400 ring-1 ring-violet-200" : "border-slate-200"}`}>
                    <div className="flex flex-wrap items-center gap-2"><span className="grid size-6 place-items-center rounded-full bg-slate-100 text-xs font-bold text-slate-700">{index + 1}</span><h4 className="font-semibold text-slate-950">{item.title}</h4><span className="rounded-full bg-violet-100 px-2 py-1 text-xs font-semibold text-violet-950">{requirementText}</span><span className={`rounded-full px-2 py-1 text-xs font-semibold ${item.status === "verified" ? "bg-emerald-100 text-emerald-900" : item.status === "pending" ? "bg-amber-100 text-amber-950" : "bg-slate-100 text-slate-800"}`}>{statusText}</span>{setupProgress.nextStepId === item.id ? <span className="text-xs font-semibold text-violet-900">Siguiente recomendado</span> : null}</div>
                    <p className="mt-2 text-sm leading-5 text-slate-700">{item.summary}</p>
                    {item.href && Object.hasOwn(helpRoutes, item.href) ? <div className="mt-2 flex flex-wrap gap-2"><a href={item.href} className="inline-flex min-h-10 items-center rounded-lg border border-blue-200 bg-blue-50 px-3 text-sm font-semibold text-blue-900 underline-offset-2 hover:bg-blue-100 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200">Abrir {helpRoutes[item.href]}</a>{guide ? <button type="button" onClick={() => beginSetupGuide(item)} className="min-h-10 rounded-lg border border-indigo-200 px-3 text-sm font-semibold text-indigo-950 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Iniciar guía existente</button> : null}</div> : null}
                  </li>;
                })}</ol>
                <p className="text-xs leading-5 text-slate-600">Los resultados se limitan al acceso actual de esta empresa. “No disponible” no significa que exista un problema. Los conteos y el estado se vuelven a consultar al actualizar.</p>
              </> : !setupError ? <p role="status" className="text-sm text-slate-600">El progreso no se guarda; se consulta a partir del estado actual.</p> : null}
            </div> : null}
          </section> : null}
          {!activeGuide && guides.length ? <details open={!messages.length} className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3">
            <summary className="cursor-pointer rounded-lg font-semibold text-indigo-950 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Guías paso a paso <span className="font-normal text-indigo-800">({guides.length})</span></summary>
            <p className="my-2 text-sm leading-5 text-slate-700">Elige un procedimiento. El asistente no ejecuta cambios.</p>
            <ul className="grid gap-2 sm:grid-cols-2">{guides.map((guide) => <li key={guide.id}><button type="button" disabled={asking} onClick={() => beginGuide(guide)} className="min-h-11 w-full rounded-lg border border-indigo-200 bg-white px-3 py-2 text-left text-sm font-medium text-indigo-950 hover:bg-indigo-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200 disabled:opacity-60">Iniciar guía: {guide.title}</button></li>)}</ul>
          </details> : null}
          {activeGuide ? <section aria-label={`Guía interactiva: ${activeGuide.title}`} className="space-y-3 rounded-xl border border-indigo-200 bg-white p-4 shadow-sm">
            <div className="flex items-start justify-between gap-3"><div><h3 className="font-bold text-indigo-950">{activeGuide.title}</h3><p className="text-sm text-slate-600">Progreso temporal, guardado solo mientras el chatbot permanece abierto en esta sesión.</p></div><button type="button" onClick={abandonGuide} className="min-h-10 shrink-0 rounded-lg px-3 text-sm font-semibold text-slate-700 underline hover:bg-slate-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Abandonar</button></div>
            <progress className="h-2 w-full accent-indigo-700" max={activeGuide.steps.length} value={completedGuideSteps.length} aria-label="Progreso de pasos marcados por ti" />
            <p className="text-sm font-medium text-slate-700">{Math.min(guideStepIndex + 1, activeGuide.steps.length)} de {activeGuide.steps.length} pasos · {completedGuideSteps.length} marcado{completedGuideSteps.length === 1 ? "" : "s"} por ti</p>
            {guideStepIndex < activeGuide.steps.length ? <div className="space-y-3 rounded-lg bg-indigo-50 p-3" aria-live="polite">
              <h4 className="font-semibold text-slate-950">Paso {guideStepIndex + 1}</h4>
              <p className="text-sm leading-6 text-slate-800">{activeGuide.steps[guideStepIndex]}</p>
              {completedGuideSteps.includes(guideStepIndex) ? <p className="text-sm font-medium text-emerald-800">Marcado por ti como realizado. El sistema no verificó esta acción.</p> : <p className="text-sm text-slate-600">Este paso queda pendiente hasta que tú lo marques como realizado.</p>}
              <a href={activeGuide.href} className="inline-flex min-h-10 items-center rounded-lg border border-indigo-300 bg-white px-3 text-sm font-semibold text-indigo-900 underline-offset-2 hover:bg-indigo-100 hover:underline focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Abrir {helpRoutes[activeGuide.href]}</a>
            </div> : <p role="status" className="rounded-lg bg-emerald-50 p-3 text-sm font-medium leading-6 text-emerald-900">Terminaste la guía según los pasos que marcaste. El asistente no puede verificar desde aquí si guardaste cambios. <a href={activeGuide.href} className="font-semibold underline">Abrir {helpRoutes[activeGuide.href]}</a></p>}
            <p key={guideAnnouncementVersion} role="status" aria-live="polite" className="sr-only">{guideAnnouncement}</p>
            {guideStepIndex < activeGuide.steps.length ? <div className="flex flex-wrap gap-2">
              <button type="button" disabled={guideStepIndex === 0} onClick={moveGuideBack} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200 disabled:cursor-not-allowed disabled:opacity-50">Anterior</button>
              <button type="button" onClick={repeatGuideStep} className="min-h-11 rounded-lg border border-slate-300 px-3 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Repetir instrucción</button>
              <button type="button" onClick={() => void askQuestion(`${activeGuide.question} Me cuesta el paso ${guideStepIndex + 1}: ${activeGuide.steps[guideStepIndex]}`)} className="min-h-11 rounded-lg border border-indigo-300 px-3 text-sm font-medium text-indigo-900 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Necesito ayuda con este paso</button>
              <button type="button" onClick={continueGuide} className="min-h-11 rounded-lg bg-indigo-700 px-4 text-sm font-semibold text-white hover:bg-indigo-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-300">{guideStepIndex + 1 === activeGuide.steps.length ? "Marcar realizado y terminar" : "Marcar realizado y continuar"}</button>
            </div> : <div className="flex flex-wrap gap-2"><button type="button" onClick={() => beginGuide(activeGuide)} className="min-h-11 rounded-lg border border-indigo-300 px-3 text-sm font-semibold text-indigo-900 hover:bg-indigo-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-200">Repetir guía desde el inicio</button><button type="button" onClick={abandonGuide} className="min-h-11 rounded-lg bg-indigo-700 px-4 text-sm font-semibold text-white hover:bg-indigo-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-indigo-300">Cerrar guía</button></div>}
          </section> : null}
          {messages.map((message, index) => <article key={`${message.kind}-${index}`} className={`max-w-[92%] rounded-2xl p-4 text-base leading-7 shadow-sm ${message.kind === "user" ? "ml-auto bg-blue-700 text-white" : "mr-auto border border-slate-200 bg-white text-slate-800"}`}><p className={`mb-1 text-sm font-bold ${message.kind === "user" ? "text-blue-100" : "text-blue-800"}`}>{message.kind === "user" ? "Tú" : "Chatbot"}</p><p role={message.retryQuestion ? "alert" : undefined} className="whitespace-pre-wrap">{message.text}</p>{message.kind === "assistant" && message.diagnostic ? <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3" aria-label={`Diagnóstico automático: ${message.diagnostic.title}`}><span className="text-sm font-semibold text-slate-700">{message.diagnostic.status === "ok" ? "Verificado por el servidor" : message.diagnostic.status === "issue" ? "Problema comprobado por el servidor" : message.diagnostic.status === "needs_input" ? "Hace falta información" : "No disponible"}</span>{message.diagnostic.href && Object.hasOwn(helpRoutes, message.diagnostic.href) ? <a href={message.diagnostic.href} className="text-sm font-semibold text-blue-800 underline underline-offset-2">Abrir {helpRoutes[message.diagnostic.href]}</a> : null}<button type="button" disabled={Boolean(runningDiagnostic)} onClick={() => void runDiagnostic(message.diagnostic!.id)} className="min-h-10 rounded-lg border border-slate-300 px-3 text-sm font-semibold text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:opacity-60">Repetir diagnóstico</button></div> : null}{message.kind === "assistant" && message.references?.length ? <nav aria-label="Secciones y módulos relacionados" className="mt-3 border-t border-slate-100 pt-3"><p className="mb-2 text-sm font-semibold text-slate-700">Consulta la sección y abre el módulo:</p><ul className="flex flex-wrap gap-2">{message.references.map((reference, refIndex) => <li key={`${reference.href}-${refIndex}`}><a href={reference.href} className="inline-flex min-h-9 items-center rounded-lg border border-blue-200 bg-blue-50 px-3 py-1 text-sm font-medium text-blue-900 underline-offset-2 hover:bg-blue-100 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600">{reference.heading} · {helpRoutes[reference.href]}</a></li>)}</ul></nav> : null}{message.kind === "assistant" && message.providerStatus ? <p role="status" className="mt-3 border-t border-slate-100 pt-2 text-sm font-medium text-slate-600">{message.providerStatus === "privacy_blocked" ? "Respuesta local: Gemini está deshabilitado mientras PRIV-009 siga pendiente." : message.providerStatus === "not_configured" ? "Gemini no está configurado; esta respuesta usa el manual." : message.providerStatus === "unavailable" ? "Gemini no respondió; se muestra la respuesta de respaldo del manual." : message.providerStatus === "insufficient_context" ? "Gemini no encontró información suficiente; se conserva la respuesta del manual." : message.providerStatus === "manual_only" ? "Se consultó el manual directamente." : "Respuesta preparada con el manual como fuente."}</p> : null}{message.retryQuestion ? <button type="button" disabled={asking} onClick={() => void askQuestion(message.retryQuestion!, false)} className="mt-3 min-h-11 rounded-lg border border-blue-200 bg-blue-50 px-4 text-sm font-semibold text-blue-900 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 disabled:opacity-60">Reintentar pregunta</button> : null}{message.kind === "assistant" && message.found ? <p className="mt-3 border-t border-slate-100 pt-2 text-sm font-medium text-slate-600">Información del manual de usuario</p> : null}{message.kind === "assistant" && message.suggestions?.length ? <section aria-label="Preguntas relacionadas" className="mt-3 border-t border-slate-100 pt-3"><h3 className="mb-2 text-sm font-bold text-slate-700">Preguntas relacionadas</h3><div className="flex flex-col gap-2">{message.suggestions.slice(0, 3).map((suggestion) => <button key={`${index}-${suggestion}`} type="button" disabled={asking} onClick={() => void askQuestion(suggestion)} className="min-h-11 rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-left text-sm font-medium leading-5 text-blue-900 transition hover:border-blue-400 hover:bg-blue-100 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-200 active:bg-blue-200 disabled:cursor-wait disabled:opacity-60">{suggestion}</button>)}</div></section> : null}</article>)}
          {asking ? <p role="status" className="text-base text-slate-600">Buscando en el manual…</p> : null}
        </div>
        <form onSubmit={(event) => void ask(event)} className="border-t border-slate-200 bg-white p-3 sm:p-4"><div className="flex gap-2"><label htmlFor="help-question" className="sr-only">Pregunta</label><input id="help-question" value={question} maxLength={300} onChange={(event) => setQuestion(event.target.value)} placeholder="Escribe tu pregunta" className="min-w-0 flex-1 rounded-xl border border-slate-300 px-4 py-3 text-base outline-none placeholder:text-slate-500 focus:border-blue-700 focus:ring-2 focus:ring-blue-100" /><button type="submit" disabled={asking || !question.trim()} aria-label="Enviar pregunta" className="grid size-12 shrink-0 place-items-center rounded-xl bg-blue-700 text-white transition hover:bg-blue-800 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 active:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50"><Send size={18} aria-hidden="true" /></button></div><p className="mt-2 text-sm leading-5 text-slate-600">Privacidad: no incluyas nombres ni datos de empresa o trabajador, correos, RFC, NSS, contraseñas, PIN o tokens. El historial breve se mantiene solo en memoria mientras conversas. Gemini está deshabilitado; la pregunta y el contexto no se envían a proveedores externos mientras PRIV-009 siga pendiente.</p></form>
      </> : null}
    </section> : null}

    {activePanel === "report" ? <section id="report-dialog" role="dialog" aria-modal="false" aria-labelledby="report-dialog-title" className={`fixed inset-x-3 ${panelPosition} z-[60] flex flex-col overflow-y-auto rounded-2xl border border-slate-200 bg-white shadow-2xl sm:inset-x-auto sm:right-6 sm:w-[min(420px,calc(100vw-2rem))]`}>
      <header className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3"><div><h2 id="report-dialog-title" className="text-sm font-bold text-slate-900">Reportar un problema</h2><p className="text-xs text-slate-500">Describe el error y la página</p></div><button type="button" onClick={() => setActivePanel(null)} aria-label="Cerrar formulario de reporte" className="grid size-10 place-items-center rounded-lg text-slate-600 hover:bg-slate-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500"><X size={18} /></button></header>
      <form onSubmit={(event) => void submitReport(event)} className="space-y-3 p-4">
        <p className="text-sm leading-5 text-slate-600">Describe qué ocurrió y en qué página. No incluyas contraseñas, PIN, tokens, cookies, nombres, correos ni otros datos personales.</p>
        <label className="block text-sm font-semibold text-slate-700">Página<select value={page} onChange={(event) => setPage(event.target.value)} className="mt-1 h-11 w-full rounded-lg border border-slate-300 bg-white px-3 text-base font-normal"><option value={page}>Página actual ({page})</option>{pages.filter(([path]) => path !== page).map(([path, label]) => <option key={path} value={path}>{label} ({path})</option>)}</select></label>
        <label htmlFor="help-report-description" className="block text-sm font-semibold text-slate-700">Descripción<textarea id="help-report-description" required minLength={10} maxLength={1200} rows={4} value={description} onChange={(event) => setDescription(event.target.value)} className="mt-1 w-full resize-y rounded-lg border border-slate-300 p-3 text-base font-normal" placeholder="¿Qué pasó? ¿Qué esperabas que ocurriera?" /></label>
        <label aria-hidden="true" className="absolute -left-[10000px] h-px w-px overflow-hidden">Sitio web<input tabIndex={-1} autoComplete="off" name="website" value="" readOnly /></label>
        {reportError || reportMessage ? <p role={reportError ? "alert" : "status"} className={`rounded-lg p-3 text-sm ${reportError ? "bg-rose-50 text-rose-800" : "bg-emerald-50 text-emerald-800"}`}>{reportError || reportMessage}</p> : null}
        <div className="flex justify-end"><button type="submit" disabled={sending} className="min-h-11 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white transition hover:bg-blue-800 active:bg-blue-900 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-blue-300 disabled:cursor-wait disabled:opacity-50">{sending ? "Enviando…" : "Enviar reporte"}</button></div>
      </form>
    </section> : null}
  </>;
}

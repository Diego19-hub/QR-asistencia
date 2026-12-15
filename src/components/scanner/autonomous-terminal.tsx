"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import { Camera, CameraOff, CheckCircle2, CircleAlert, LoaderCircle, QrCode, ShieldCheck, Wifi, WifiOff } from "lucide-react";
import { staleSessionClockOutConfirmation, type OpenSessionWarning } from "@/lib/attendance/open-session-confirmation";
import {
  hashEmployeeQr,
  offlineClockIsCertain,
  verifyOfflineCapabilityBundle,
  type OfflineCapabilityBundle,
  type VerifiedOfflineCapability,
} from "@/lib/scanner/offline-capability-client";
import {
  enqueueOfflineCapture,
  listOfflineCaptures,
  loadOfflineCapability,
  offlineQueueCapacity,
  saveOfflineCapability,
  type OfflineCapturePayload,
  type StoredOfflineCapture,
} from "@/lib/scanner/offline-queue";

type EventType = "clock_in" | "break_start" | "break_end" | "clock_out";
type Action = { type: EventType; label: string };
type BreakRule = { id: string; code: string; name: string; countsAsWork: boolean };
type Preview = { employeeName: string; allowedActions: Action[]; breakRules: BreakRule[]; openSessionWarning?: OpenSessionWarning | null };
type Terminal = { label: string; branchName: string; timezone: string; requireEmployeePin: boolean };
type Status = "loading" | "pairing" | "active" | "revoked" | "error";
type OfflineState = "unavailable" | "loading" | "ready" | "expired" | "invalid" | "time_uncertain" | "pin_disabled" | "storage_full";
type OfflineStoredState = { bundle: OfflineCapabilityBundle; trustedKey: OfflineCapabilityBundle["verificationKey"]; terminal: Terminal; serverDateMs: number };

const labels: Record<EventType, string> = {
  clock_in: "Entrada al trabajo", break_start: "Inicio de descanso",
  break_end: "Fin de descanso", clock_out: "Salida del trabajo",
};
const OFFLINE_CAPTURE_ENABLED = false;
const REVOKED_TERMINAL_SESSION_KEY = "qr-autonomous-terminal-revoked";
const buttonClass = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#14264a] px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-900 disabled:cursor-not-allowed disabled:opacity-50";

function terminalWasRevokedInThisTab() {
  try { return sessionStorage.getItem(REVOKED_TERMINAL_SESSION_KEY) === "true"; }
  catch { return false; }
}

function rememberTerminalRevocation(revoked: boolean) {
  try {
    if (revoked) sessionStorage.setItem(REVOKED_TERMINAL_SESSION_KEY, "true");
    else sessionStorage.removeItem(REVOKED_TERMINAL_SESSION_KEY);
  } catch { /* The server remains authoritative when browser storage is unavailable. */ }
}

function stopTracks(video: HTMLVideoElement | null) {
  const stream = video?.srcObject;
  if (stream instanceof MediaStream) stream.getTracks().forEach((track) => track.stop());
  if (video) video.srcObject = null;
}

async function responseBody(response: Response) {
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const error = new Error(body?.error?.message ?? "No fue posible completar la operación.") as Error & { status?: number; code?: string };
    error.status = response.status;
    error.code = body?.error?.code;
    throw error;
  }
  return body;
}

function beepAfterAcceptance() {
  try {
    const AudioContextConstructor = window.AudioContext;
    if (!AudioContextConstructor) return;
    const audio = new AudioContextConstructor();
    const oscillator = audio.createOscillator();
    const gain = audio.createGain();
    oscillator.frequency.value = 880;
    gain.gain.value = 0.08;
    oscillator.connect(gain); gain.connect(audio.destination);
    oscillator.start(); oscillator.stop(audio.currentTime + 0.12);
    window.setTimeout(() => void audio.close(), 250);
  } catch { /* Audio feedback is optional; server confirmation is authoritative. */ }
}

function declaredLocalTime() {
  const now = new Date();
  const offsetMinutes = -now.getTimezoneOffset();
  const sign = offsetMinutes >= 0 ? "+" : "-";
  const absoluteOffset = Math.abs(offsetMinutes);
  const offset = `${sign}${String(Math.floor(absoluteOffset / 60)).padStart(2, "0")}:${String(absoluteOffset % 60).padStart(2, "0")}`;
  return {
    capturedAtLocal: new Date(now.getTime() + offsetMinutes * 60_000).toISOString().replace("Z", offset),
    localTimeZone: Intl.DateTimeFormat().resolvedOptions().timeZone || "unknown",
  };
}

export function AutonomousTerminal() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const generationRef = useRef(0);
  const cameraStartingRef = useRef(false);
  const scanHandledRef = useRef(false);
  const operationBusyRef = useRef(false);
  const employeeWorkflowRef = useRef(false);
  const noCodeSinceRef = useRef(0);
  const contextRequestRef = useRef(false);
  const idempotencyRef = useRef("");
  const successTimerRef = useRef<number | null>(null);
  const offlineCapabilityRef = useRef<VerifiedOfflineCapability | null>(null);
  const offlineClockAnchorRef = useRef<{ localWallMs: number; monotonicMs: number; serverDateMs: number; expiresAt: number } | null>(null);
  const offlineCaptureRef = useRef(false);
  const [offlineState, setOfflineState] = useState<OfflineState>("unavailable");
  const [serviceWorkerReady, setServiceWorkerReady] = useState(false);
  const [offlineQrHash, setOfflineQrHash] = useState("");
  const [offlineEventType, setOfflineEventType] = useState<EventType | "">("");
  const [offlineCaptures, setOfflineCaptures] = useState<StoredOfflineCapture[]>([]);
  const [offlineCapacity, setOfflineCapacity] = useState({ count: 0, usedBytes: 0, availableItems: 100, availableBytes: 256 * 1024, full: false });
  const [offlineSavedSequence, setOfflineSavedSequence] = useState<number | null>(null);
  const [status, setStatus] = useState<Status>("loading");
  const [online, setOnline] = useState(true);
  const [terminal, setTerminal] = useState<Terminal | null>(null);
  const [error, setError] = useState("");
  const [videoActive, setVideoActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [busy, setBusy] = useState(false);
  const [employeeQr, setEmployeeQr] = useState("");
  const [pin, setPin] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selectedEvent, setSelectedEvent] = useState<EventType | "">("");
  const [breakRuleId, setBreakRuleId] = useState("");
  const [success, setSuccess] = useState<{ employeeName: string; eventType: EventType; occurredAt: string } | null>(null);

  const clearEmployee = useCallback(() => {
    employeeWorkflowRef.current = false;
    setEmployeeQr(""); setPin(""); setPreview(null); setSelectedEvent(""); setBreakRuleId(""); setOfflineQrHash(""); setOfflineEventType("");
    idempotencyRef.current = "";
  }, []);

  const stopCamera = useCallback(() => {
    generationRef.current += 1;
    cameraStartingRef.current = false;
    controlsRef.current?.stop(); controlsRef.current = null;
    stopTracks(videoRef.current);
    setVideoActive(false); setCameraStarting(false);
  }, []);

  const refreshOfflineQueue = useCallback(async () => {
    const [captures, capacity] = await Promise.all([listOfflineCaptures(), offlineQueueCapacity()]);
    setOfflineCaptures(captures); setOfflineCapacity(capacity);
    if (capacity.full) setOfflineState("storage_full");
  }, []);

  const refreshOfflineCapability = useCallback(async (terminalInfo: Terminal) => {
    if (!OFFLINE_CAPTURE_ENABLED) return;
    offlineCapabilityRef.current = null; offlineClockAnchorRef.current = null;
    if (terminalInfo.requireEmployeePin) { setOfflineState("pin_disabled"); return; }
    if (!navigator.onLine) { setOfflineState("time_uncertain"); return; }
    setOfflineState("loading");
    try {
      const response = await fetch("/api/autonomous-terminal/offline-capability", { cache: "no-store" });
      const localWallMs = Date.now();
      const monotonicMs = performance.now();
      const body = await responseBody(response) as OfflineCapabilityBundle;
      const prior = await loadOfflineCapability<OfflineStoredState>();
      const pinnedKey = prior?.trustedKey ?? prior?.bundle.verificationKey ?? body.verificationKey;
      const verified = await verifyOfflineCapabilityBundle(body, response.headers.get("date"), localWallMs, pinnedKey);
      const serverDateMs = Date.parse(response.headers.get("date") ?? "");
      await saveOfflineCapability({ bundle: body, trustedKey: pinnedKey, terminal: terminalInfo, serverDateMs } satisfies OfflineStoredState);
      offlineCapabilityRef.current = verified;
      offlineClockAnchorRef.current = { localWallMs, monotonicMs, serverDateMs, expiresAt: verified.expiresAt };
      setOfflineState(offlineClockIsCertain(offlineClockAnchorRef.current) ? "ready" : "time_uncertain");
      await refreshOfflineQueue();
    } catch (reason) {
      offlineCapabilityRef.current = null; offlineClockAnchorRef.current = null;
      const failure = reason as Error & { code?: string };
      setOfflineState(failure.code === "offline_disabled_by_pin_policy" ? "pin_disabled" : failure.message.includes("venció") ? "expired" : "unavailable");
      setError(failure.message || "No fue posible validar la autorización offline. El registro online sigue disponible.");
    }
  }, [refreshOfflineQueue]);

  const restoreOfflineState = useCallback(async () => {
    if (!OFFLINE_CAPTURE_ENABLED) return;
    try {
      const [stored, captures, capacity] = await Promise.all([
        loadOfflineCapability<OfflineStoredState>(), listOfflineCaptures(), offlineQueueCapacity(),
      ]);
      setOfflineCaptures(captures); setOfflineCapacity(capacity);
      if (!stored) return;
      setTerminal(stored.terminal); setStatus("active");
      if (stored.terminal.requireEmployeePin) { setOfflineState("pin_disabled"); return; }
      const issuedAt = stored.bundle.lease.payload.issuedAt;
      if (typeof issuedAt !== "number") throw new Error("La autorización offline guardada es inválida.");
      offlineCapabilityRef.current = await verifyOfflineCapabilityBundle(
        stored.bundle, new Date(stored.serverDateMs).toUTCString(), issuedAt, stored.trustedKey,
      );
      // A page reload resets the monotonic anchor. Keep the encrypted queue visible,
      // but require a new online authorization before accepting more captures.
      setOfflineState(capacity.full ? "storage_full" : "time_uncertain");
    } catch (reason) {
      offlineCapabilityRef.current = null; offlineClockAnchorRef.current = null;
      setOfflineState("invalid");
      setStatus("error");
      setError(reason instanceof Error ? `No se pudo restaurar la autorización offline cifrada: ${reason.message}` : "No se pudo restaurar la autorización offline cifrada.");
    }
  }, []);

  const offlineCaptureAllowed = useCallback(() => {
    const anchor = offlineClockAnchorRef.current;
    return OFFLINE_CAPTURE_ENABLED && (!navigator.onLine || offlineCaptureRef.current) && serviceWorkerReady && !!terminal && !terminal.requireEmployeePin
      && offlineState === "ready" && !offlineCapacity.full && !!offlineCapabilityRef.current && !!anchor
      && offlineClockIsCertain(anchor);
  }, [offlineCapacity.full, offlineState, serviceWorkerReady, terminal]);

  useEffect(() => {
    let mounted = true;
    const restoreTimer = window.setTimeout(() => void restoreOfflineState(), 0);
    if (!OFFLINE_CAPTURE_ENABLED && "serviceWorker" in navigator) {
      void navigator.serviceWorker.getRegistrations().then((registrations) => Promise.all(registrations
        .filter((registration) => registration.active?.scriptURL === new URL("/sw.js", location.origin).href)
        .map((registration) => registration.unregister())));
      void caches.delete("qr-terminal-static-v1");
    }
    const warmStaticShell = async () => {
      if (!navigator.serviceWorker.controller) return;
      const staticUrls = new Set([
        ...performance.getEntriesByType("resource").map((entry) => entry.name),
        ...Array.from(document.querySelectorAll<HTMLScriptElement | HTMLLinkElement>("script[src],link[rel='stylesheet'][href],link[rel='preload'][href]"))
          .map((element) => element instanceof HTMLScriptElement ? element.src : element.href),
      ].map((resource) => new URL(resource, location.href))
        .filter((url) => url.origin === location.origin && url.pathname.startsWith("/_next/static/")));
      const warmed = await Promise.all([...staticUrls].map(async (url) => {
        try { const response = await fetch(url.href, { cache: "reload" }); return response.ok; }
        catch { return false; }
      }));
      try { await fetch("/terminal", { cache: "reload" }); } catch { /* A prior shell cache may still support offline reload. */ }
      const cache = await caches.open("qr-terminal-static-v1");
      const shellCached = !!await cache.match(new URL("/terminal", location.origin).href);
      const assetsCached = warmed.every(Boolean) && (await Promise.all([...staticUrls].map((url) => cache.match(url.href)))).every(Boolean);
      if (mounted) setServiceWorkerReady(shellCached && assetsCached);
    };
    const controllerChanged = () => void warmStaticShell();
    if (OFFLINE_CAPTURE_ENABLED && "serviceWorker" in navigator && window.isSecureContext) {
      navigator.serviceWorker.addEventListener("controllerchange", controllerChanged);
      void navigator.serviceWorker.register("/sw.js", { scope: "/" })
        .then(() => navigator.serviceWorker.ready)
        .then(() => warmStaticShell())
        .catch(() => { if (mounted) setServiceWorkerReady(false); });
    }
    const checkClock = () => {
      if (!offlineClockAnchorRef.current || !offlineCapabilityRef.current || navigator.onLine) return;
      const certain = offlineClockIsCertain(offlineClockAnchorRef.current);
      setOfflineState((current) => current === "storage_full" ? current : certain ? "ready" : "time_uncertain");
    };
    const timer = window.setInterval(checkClock, 5_000);
    return () => {
      mounted = false; window.clearInterval(timer);
      window.clearTimeout(restoreTimer);
      navigator.serviceWorker?.removeEventListener("controllerchange", controllerChanged);
    };
  }, [restoreOfflineState]);

  const loadContext = useCallback(async () => {
    if (!navigator.onLine || contextRequestRef.current) return;
    contextRequestRef.current = true;
    try {
      const body = await responseBody(await fetch("/api/autonomous-terminal/context", { cache: "no-store" }));
      const terminalInfo = body.terminal as Terminal;
      rememberTerminalRevocation(false);
      offlineCaptureRef.current = false; setOnline(navigator.onLine);
      setTerminal(terminalInfo); setStatus("active"); setError("");
      if (terminalInfo.requireEmployeePin) setOfflineState("pin_disabled");
      else if (!offlineCapabilityRef.current || !offlineClockAnchorRef.current
        || offlineCapabilityRef.current.expiresAt - Date.now() < 10 * 60 * 1000) void refreshOfflineCapability(terminalInfo);
    } catch (reason) {
      const failure = reason as Error & { status?: number; code?: string };
      clearEmployee();
      if (failure.status === 401) {
        setTerminal(null);
        const wasRevoked = terminalWasRevokedInThisTab();
        setStatus(wasRevoked ? "revoked" : "pairing");
        setError(wasRevoked ? "Esta terminal fue revocada o su sucursal dejó de estar activa. Solicita una nueva autorización." : "");
      }
      else if (failure.status === 403 || failure.code === "terminal_revoked") {
        rememberTerminalRevocation(true);
        setTerminal(null); setStatus("revoked"); setError("Esta terminal fue revocada o su sucursal dejó de estar activa. Solicita una nueva autorización."); stopCamera();
      }
      else if (!navigator.onLine && terminal && offlineCapabilityRef.current) {
        setStatus("active"); setError("");
        setOfflineState(offlineClockAnchorRef.current && offlineClockIsCertain(offlineClockAnchorRef.current) ? "ready" : "time_uncertain");
      } else { setStatus("error"); setError(navigator.onLine ? failure.message : "Sin conexión. No hay una autorización offline válida para esta terminal."); }
    } finally { contextRequestRef.current = false; }
  }, [clearEmployee, refreshOfflineCapability, stopCamera, terminal]);

  useEffect(() => {
    const video = videoRef.current;
    // `offline` may have fired before hydration after an offline page reload.
    const connectionSyncTimer = window.setTimeout(() => {
      setOnline(navigator.onLine);
      offlineCaptureRef.current = !navigator.onLine;
    }, 0);
    const initialContextTimer = window.setTimeout(() => void loadContext(), 0);
    const interval = window.setInterval(() => void loadContext(), 12_000);
    const handleOffline = () => {
      offlineCaptureRef.current = true; setOnline(false); clearEmployee();
      if (!offlineCaptureAllowed()) {
        if (offlineCapabilityRef.current && offlineClockAnchorRef.current && !offlineClockIsCertain(offlineClockAnchorRef.current)) setOfflineState("time_uncertain");
        stopCamera(); setError("Sin conexión. La captura está deshabilitada hasta validar nuevamente la autorización.");
      }
      else setError("");
    };
    const handleOnline = () => { offlineCaptureRef.current = false; setOnline(true); void loadContext(); };
    window.addEventListener("offline", handleOffline); window.addEventListener("online", handleOnline);
    return () => {
      window.clearInterval(interval); window.removeEventListener("offline", handleOffline); window.removeEventListener("online", handleOnline);
      generationRef.current += 1; controlsRef.current?.stop(); controlsRef.current = null; stopTracks(video);
      window.clearTimeout(initialContextTimer); window.clearTimeout(connectionSyncTimer);
      if (successTimerRef.current !== null) window.clearTimeout(successTimerRef.current);
    };
  }, [clearEmployee, loadContext, offlineCaptureAllowed, stopCamera]);

  async function pairCredential(credential: string) {
    operationBusyRef.current = true; setBusy(true); setError("");
    try {
      const body = await responseBody(await fetch("/api/autonomous-terminal/pair", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential }), cache: "no-store",
      }));
      rememberTerminalRevocation(false);
      setTerminal(body.terminal as Terminal); setStatus("active");
      void refreshOfflineCapability(body.terminal as Terminal);
    } catch (reason) {
      const failure = reason as Error & { code?: string };
      setError(failure.message || "El QR no pertenece a una terminal activa autorizada.");
    } finally {
      operationBusyRef.current = false; setBusy(false);
      // The credential exists only in this callback/request body; it is never React state.
      scanHandledRef.current = true; noCodeSinceRef.current = 0;
    }
  }

  async function prepareOfflineQr(qrToken: string) {
    if (!offlineCaptureAllowed() || !offlineCapabilityRef.current) {
      setError("La autorización offline está vencida, incompleta o no puede comprobar la hora. Conecta la terminal para renovarla.");
      return;
    }
    setBusy(true); setError("");
    try {
      const qrHash = await hashEmployeeQr(qrToken);
      if (!offlineCapabilityRef.current.qrHashes.has(qrHash)) {
        setError("Este QR no aparece en el manifiesto vigente de esta sucursal.");
        return;
      }
      employeeWorkflowRef.current = true;
      setOfflineQrHash(qrHash); setOfflineEventType(""); setEmployeeQr(""); setPin(""); setPreview(null);
    } catch {
      setOfflineState("invalid");
      setError("No fue posible verificar el QR con el manifiesto local.");
    } finally { setBusy(false); }
  }

  async function saveOfflineCapture() {
    if (!offlineQrHash || !offlineEventType || !offlineCapabilityRef.current || !offlineCaptureAllowed()) {
      setError("La captura offline está deshabilitada porque la autorización o la hora ya no son confiables.");
      return;
    }
    operationBusyRef.current = true; setBusy(true); setError("");
    try {
      const capacity = await offlineQueueCapacity();
      setOfflineCapacity(capacity);
      if (capacity.full) { setOfflineState("storage_full"); throw new Error("La cola offline está llena. Conecta la terminal antes de capturar más movimientos."); }
      const payload: OfflineCapturePayload = {
        employeeQrHash: offlineQrHash,
        ...declaredLocalTime(),
        eventType: offlineEventType,
        breakRuleId: null,
      };
      const capture = await enqueueOfflineCapture(crypto.randomUUID(), offlineCapabilityRef.current.leaseId, payload);
      await refreshOfflineQueue();
      setOfflineSavedSequence(capture.sequence);
      clearEmployee(); scanHandledRef.current = true;
      window.setTimeout(() => setOfflineSavedSequence(null), 3000);
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "No se pudo cifrar y guardar la captura offline.";
      if (/cola offline está llena/i.test(message)) setOfflineState("storage_full");
      setError(message);
    } finally { operationBusyRef.current = false; setBusy(false); }
  }

  async function loadPreview(qrToken: string, pinValue: string) {
    operationBusyRef.current = true; setBusy(true); setError("");
    try {
      const body = await responseBody(await fetch("/api/autonomous-terminal/attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "preview", qrToken, ...(pinValue ? { pin: pinValue } : {}) }), cache: "no-store",
      }));
      const result = body.result as Preview;
      setPreview(result); setSelectedEvent(result.openSessionWarning ? "" : result.allowedActions[0]?.type ?? "");
      const defaultRule = result.breakRules.find((rule) => rule.countsAsWork && /comida|alimento/i.test(`${rule.code} ${rule.name}`))
        ?? result.breakRules.find((rule) => rule.countsAsWork) ?? result.breakRules[0];
      setBreakRuleId(defaultRule?.id ?? "");
    } catch (reason) {
      const failure = reason as Error & { status?: number; code?: string };
      if ((reason instanceof TypeError || !navigator.onLine) && terminal && !terminal.requireEmployeePin
        && offlineCapabilityRef.current && offlineClockAnchorRef.current) {
        offlineCaptureRef.current = true; setOnline(false);
        await prepareOfflineQr(qrToken);
        return;
      }
      setError(failure.status === 403 ? "La terminal está revocada o el empleado no está autorizado para esta sucursal." : failure.message);
      clearEmployee();
      if (failure.status === 403) void loadContext();
    } finally { operationBusyRef.current = false; setBusy(false); }
  }

  async function handleQr(value: string) {
    if (scanHandledRef.current || operationBusyRef.current) return;
    scanHandledRef.current = true;
    if (status === "pairing") {
      if (!online) { setError("La vinculación requiere conexión a internet."); return; }
      if (!/^[A-Za-z0-9_-]{43}$/.test(value)) { setError("Escanea el QR temporal de autorización de una terminal."); return; }
      await pairCredential(value);
      return;
    }
    if (status !== "active" || !terminal) return;
    if (!/^[A-Za-z0-9_-]{40,60}$/.test(value)) { setError("El QR del empleado no tiene un formato válido."); return; }
    if (!online || offlineCaptureRef.current) {
      if (terminal.requireEmployeePin) { setError("Esta empresa requiere PIN; el registro offline permanece deshabilitado."); return; }
      await prepareOfflineQr(value);
      return;
    }
    employeeWorkflowRef.current = true;
    setEmployeeQr(value); setPin(""); setPreview(null); setSelectedEvent(""); setBreakRuleId(""); setError("");
    if (!terminal.requireEmployeePin) await loadPreview(value, "");
  }

  async function startCamera() {
    const video = videoRef.current;
    if (!video || !online || !["pairing", "active"].includes(status) || cameraStartingRef.current || controlsRef.current) return;
    const generation = ++generationRef.current;
    cameraStartingRef.current = true; setCameraStarting(true); setError("");
    try {
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(undefined, video, (result) => {
        if (generation !== generationRef.current) return;
        if (!result) {
          if (scanHandledRef.current && !operationBusyRef.current && !employeeWorkflowRef.current) {
            if (!noCodeSinceRef.current) noCodeSinceRef.current = Date.now();
            if (Date.now() - noCodeSinceRef.current > 650) scanHandledRef.current = false;
          }
          return;
        }
        noCodeSinceRef.current = 0;
        void handleQr(result.getText());
      });
      if (generation !== generationRef.current || !cameraStartingRef.current) { controls.stop(); stopTracks(video); return; }
      controlsRef.current = controls; cameraStartingRef.current = false; setCameraStarting(false); setVideoActive(true);
    } catch (reason) {
      cameraStartingRef.current = false; setCameraStarting(false); setVideoActive(false); stopTracks(video);
      const name = reason instanceof Error ? reason.name : "";
      setError(name === "NotAllowedError" ? "Se denegó el permiso de cámara. Habilítalo en el navegador e inténtalo de nuevo." : name === "NotFoundError" ? "No se encontró una cámara disponible." : "No se pudo abrir la cámara. Revisa el permiso y usa HTTPS o localhost.");
    }
  }

  async function verifyPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!employeeQr || !terminal?.requireEmployeePin || !/^\d{6,12}$/.test(pin)) return;
    await loadPreview(employeeQr, pin);
  }

  async function confirmMovement() {
    if (!employeeQr || !preview || !selectedEvent || busy || operationBusyRef.current) return;
    if (selectedEvent === "break_start" && !breakRuleId) { setError("Selecciona la regla correspondiente al descanso."); return; }
    if (selectedEvent === "clock_out" && preview.openSessionWarning
      && !window.confirm(staleSessionClockOutConfirmation(preview.openSessionWarning))) return;
    operationBusyRef.current = true; scanHandledRef.current = true; setBusy(true); setError("");
    idempotencyRef.current ||= crypto.randomUUID();
    try {
      const body = await responseBody(await fetch("/api/autonomous-terminal/attendance", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "confirm", qrToken: employeeQr, ...(terminal?.requireEmployeePin ? { pin } : {}), event: selectedEvent, idempotencyKey: idempotencyRef.current, breakRuleId: selectedEvent === "break_start" ? breakRuleId : null }),
        cache: "no-store",
      }));
      const result = body.result as { employeeName: string; eventType: EventType; occurredAt: string };
      setSuccess(result); beepAfterAcceptance(); clearEmployee();
      successTimerRef.current = window.setTimeout(() => { setSuccess(null); successTimerRef.current = null; }, 2400);
      void loadContext();
    } catch (reason) {
      const failure = reason as Error & { status?: number };
      setError(failure.message); clearEmployee();
      if (failure.status === 403) void loadContext();
      scanHandledRef.current = true;
    } finally { operationBusyRef.current = false; setBusy(false); }
  }

  const selected = preview?.allowedActions.find((action) => action.type === selectedEvent);
  const offlineStateText: Record<OfflineState, string> = {
    unavailable: "Sin autorización offline válida",
    loading: "Validando autorización offline…",
    ready: "Autorización offline válida para esta sesión",
    expired: "Lease vencido; conecta la terminal para renovar",
    invalid: "Autorización o cola local inválida; nuevas capturas bloqueadas",
    time_uncertain: "Hora no verificable; nuevas capturas bloqueadas",
    pin_disabled: "Deshabilitado porque la empresa requiere PIN",
    storage_full: "Almacenamiento local lleno; conecta la terminal",
  };
  const canCaptureOffline = OFFLINE_CAPTURE_ENABLED && !online && serviceWorkerReady && !!terminal && !terminal.requireEmployeePin
    && offlineState === "ready" && !offlineCapacity.full;

  return <main className="min-h-screen bg-slate-50 px-4 py-5 text-slate-900 sm:py-8">
    <div className="mx-auto max-w-xl space-y-4">
      <header className="rounded-2xl bg-[#14264a] p-5 text-white shadow-sm sm:p-7">
        <div className="flex items-center gap-3"><div className="grid size-11 place-items-center rounded-xl bg-white/10"><QrCode size={22} /></div><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-cyan-200">QR-asistencia</p><h1 className="text-xl font-bold sm:text-2xl">Terminal de autoservicio</h1></div></div>
        <p className="mt-3 text-sm leading-6 text-blue-100">Escanea tu gafete o QR digital para registrar asistencia. Se requiere conexión a internet; la captura offline está deshabilitada.</p>
      </header>
      <section aria-live="polite" className={`flex items-center justify-between rounded-xl border p-3 text-sm ${online ? "border-slate-200 bg-white" : "border-amber-300 bg-amber-50"}`}>
        <div className="flex items-center gap-2">{online ? <Wifi size={17} className="text-emerald-700" /> : <WifiOff size={17} className="text-amber-700" />}<span>{online ? "Conexión disponible" : canCaptureOffline ? "Sin conexión · las capturas quedarán pendientes" : "Sin conexión · nuevas capturas deshabilitadas"}</span></div>
        {status === "active" && terminal ? <span className="text-right text-xs text-slate-600">{terminal.label} · {terminal.branchName}</span> : null}
      </section>
      {error ? <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><CircleAlert size={17} className="shrink-0" />{error}</div> : null}
      {status === "loading" ? <p role="status" className="rounded-xl border bg-white p-5 text-sm text-slate-600">Validando la terminal…</p> : null}
      {status === "error" ? <button type="button" onClick={() => void loadContext()} className={`${buttonClass} w-full`}>Reintentar validación</button> : null}
      {status === "revoked" ? <section role="alert" className="rounded-xl border border-rose-200 bg-white p-5"><h2 className="font-semibold">Terminal no autorizada</h2><p className="mt-1 text-sm text-slate-600">Solicita a la persona propietaria una terminal activa para esta sucursal.</p><button type="button" onClick={() => { rememberTerminalRevocation(false); setError(""); setStatus("pairing"); }} className="mt-4 w-full rounded-xl border border-slate-300 px-4 py-3 text-sm font-semibold text-slate-800">Vincular una terminal nueva</button></section> : null}
      {status === "pairing" ? <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><h2 className="font-semibold">Vincular terminal</h2><p className="mt-1 text-sm leading-6 text-slate-600">Solicita a la persona propietaria que muestre el QR de autorización y escanéalo aquí. El código se intercambia por una cookie protegida y no se guarda en el navegador.</p></section> : null}
      {status === "active" && terminal ? <section className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-4"><ShieldCheck className="shrink-0 text-emerald-700" size={20} /><div><p className="text-sm font-semibold text-emerald-950">Terminal autorizada</p><p className="text-xs text-emerald-800">{terminal.branchName}{terminal.requireEmployeePin ? " · Se solicitará el PIN configurado por la empresa" : ""}</p></div></section> : null}
      {OFFLINE_CAPTURE_ENABLED && status === "active" && terminal && !terminal.requireEmployeePin ? <section aria-live="polite" className="space-y-2 rounded-xl border border-slate-200 bg-white p-4 text-sm">
        <div className="flex items-center justify-between gap-3"><h2 className="font-semibold">Captura offline</h2><span className={`text-xs font-medium ${offlineState === "ready" ? "text-emerald-700" : "text-amber-800"}`}>{offlineStateText[offlineState]}</span></div>
        <p className="text-xs text-slate-600">Service Worker: {serviceWorkerReady ? "recursos estáticos preparados" : "preparando recursos o no disponible"}. La autorización usa un lease firmado de hasta ocho horas.</p>
        <p className="text-xs text-slate-600">Cola cifrada: {offlineCapacity.count}/100 capturas · disponibles {offlineCapacity.availableItems} · {(offlineCapacity.availableBytes / 1024).toFixed(0)} KiB.</p>
        {offlineCaptures.length ? <div className="rounded-lg bg-amber-50 p-3 text-xs text-amber-950"><p className="font-semibold">{offlineCaptures.length} capturas pendientes — no son asistencias confirmadas</p><ol className="mt-2 space-y-1">{offlineCaptures.map((capture) => <li key={capture.id}>#{capture.sequence} · {labels[capture.payload.eventType]} · hora local declarada {capture.payload.capturedAtLocal} ({capture.payload.localTimeZone})</li>)}</ol></div> : <p className="text-xs text-slate-500">No hay capturas pendientes.</p>}
        {offlineSavedSequence !== null ? <p role="status" className="rounded-lg bg-amber-50 p-3 font-medium text-amber-900">Captura #{offlineSavedSequence} cifrada y guardada como pendiente. No se confirmó asistencia.</p> : null}
      </section> : null}
      {(["pairing", "active"].includes(status) && (online || canCaptureOffline)) ? <section className="space-y-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5">
        <div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-slate-950"><video ref={videoRef} muted playsInline className="size-full object-cover" />{videoActive ? <div className="pointer-events-none absolute inset-0 grid place-items-center"><div className="size-[62%] rounded-2xl border-2 border-white/90 shadow-[0_0_0_999px_rgba(2,6,23,.35)]" /></div> : <div className="absolute inset-0 grid place-items-center text-center text-white"><div><CameraOff className="mx-auto mb-2 opacity-70" size={30} /><p className="text-sm">La cámara se activa al iniciar la terminal.</p></div></div>}</div>
        <p className="text-center text-sm text-slate-600">{status === "pairing" ? "Centra el QR temporal de autorización en el marco." : "Centra el QR del empleado. La cámara permanecerá lista para el siguiente registro."}</p>
        <button type="button" disabled={cameraStarting || busy || (!online && !canCaptureOffline)} onClick={() => videoActive ? stopCamera() : void startCamera()} className={`${buttonClass} w-full`}>{cameraStarting ? <><LoaderCircle className="animate-spin" size={18} />Iniciando cámara…</> : videoActive ? <><CameraOff size={18} />Pausar cámara</> : <><Camera size={18} />{status === "pairing" ? "Escanear QR de vinculación" : online ? "Iniciar escáner" : "Escanear captura pendiente"}</>}</button>
      </section> : null}
      {offlineQrHash ? <section className="space-y-4 rounded-2xl border border-amber-300 bg-white p-5 shadow-sm"><div><p className="text-xs font-semibold uppercase tracking-wide text-amber-800">Captura pendiente</p><h2 className="mt-1 font-semibold">Declara el movimiento observado</h2><p className="mt-1 text-sm text-slate-600">Sin conexión no se consultan transiciones ni se confirma el estado laboral. Esta selección se guarda como evidencia y puede requerir revisión.</p></div><fieldset><legend className="text-sm font-medium">Movimiento declarado</legend><div className="mt-2 grid gap-2">{Object.entries(labels).map(([type, label]) => <label key={type} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 ${offlineEventType === type ? "border-amber-500 bg-amber-50" : "border-slate-200"}`}><input type="radio" name="offline-event" value={type} checked={offlineEventType === type} onChange={() => setOfflineEventType(type as EventType)} className="size-4" /><span className="text-sm font-medium">{label}</span></label>)}</div></fieldset>{offlineEventType === "break_start" ? <p className="text-xs text-amber-800">La regla de descanso no se puede validar offline; la captura queda pendiente de revisión.</p> : null}<button type="button" disabled={busy || !offlineEventType || !canCaptureOffline} onClick={() => void saveOfflineCapture()} className={`${buttonClass} w-full`}>{busy ? <LoaderCircle className="animate-spin" size={18} /> : <CheckCircle2 size={18} />}Guardar captura pendiente</button><button type="button" disabled={busy} onClick={clearEmployee} className="w-full py-2 text-sm text-slate-500">Cancelar y borrar el QR de memoria</button></section> : null}
      {status === "active" && terminal?.requireEmployeePin && employeeQr && !preview ? <form onSubmit={(event) => void verifyPin(event)} className="space-y-3 rounded-2xl border border-slate-200 bg-white p-5"><h2 className="font-semibold">Verificación del empleado</h2><label className="block text-sm font-medium">PIN del empleado<input autoFocus inputMode="numeric" type="password" autoComplete="off" pattern="[0-9]{6,12}" minLength={6} maxLength={12} value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 12))} className="mt-2 h-12 w-full rounded-xl border border-slate-200 px-4 text-lg tracking-[.25em]" required /></label><button disabled={busy || pin.length < 6} className={`${buttonClass} w-full`}>{busy ? <LoaderCircle className="animate-spin" size={18} /> : <ShieldCheck size={18} />}Validar PIN</button><button type="button" onClick={clearEmployee} className="w-full py-2 text-sm text-slate-500">Cancelar y borrar</button></form> : null}
      {preview && !success ? <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Empleado validado</p><h2 className="mt-1 text-xl font-semibold">{preview.employeeName}</h2></div>{preview.openSessionWarning ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-950">Hay una jornada anterior sin cierre ({preview.openSessionWarning.workDate}). {preview.openSessionWarning.scheduleVerified ? "Su fin programado ya pasó." : "No hay un fin programado histórico verificable."} Elige si registrar ahora el movimiento pendiente de esa jornada o iniciar otra. La hora anterior no se inventará y los movimientos se conservarán.</p> : null}{preview.allowedActions.length ? <><fieldset><legend className="text-sm font-medium">Siguiente movimiento</legend><div className="mt-2 grid gap-2">{preview.allowedActions.map((action) => <label key={action.type} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 ${selectedEvent === action.type ? "border-blue-400 bg-blue-50" : "border-slate-200"}`}><input type="radio" name="terminal-event" value={action.type} checked={selectedEvent === action.type} onChange={() => setSelectedEvent(action.type)} className="size-4 text-blue-700" /><span className="text-sm font-medium">{action.label}</span></label>)}</div></fieldset>{selectedEvent === "break_start" ? <label className="block text-sm font-medium">Tipo de descanso<select value={breakRuleId} onChange={(event) => setBreakRuleId(event.target.value)} className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 bg-white px-3">{preview.breakRules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name} · {rule.countsAsWork ? "cuenta como trabajo" : "no computable"}</option>)}</select></label> : null}<button type="button" disabled={busy || !selected} onClick={() => void confirmMovement()} className={`${buttonClass} w-full`}>{busy ? <LoaderCircle className="animate-spin" size={18} /> : <CheckCircle2 size={18} />}Confirmar {selected?.label.toLowerCase() ?? "movimiento"}</button><button type="button" disabled={busy} onClick={clearEmployee} className="w-full py-2 text-sm text-slate-500">Cancelar y borrar datos</button></> : <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No hay un movimiento permitido en este momento. Retira el gafete y vuelve a escanear.</p>}</section> : null}
      {success ? <section role="status" className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm"><div className="flex items-start gap-3"><CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={23} /><div><h2 className="font-semibold">Movimiento registrado</h2><p className="mt-1 text-sm text-slate-700">{success.employeeName} · {labels[success.eventType]}</p><p className="mt-1 text-xs text-slate-500">Hora oficial: {new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: terminal?.timezone }).format(new Date(success.occurredAt))}</p></div></div></section> : null}
    </div>
  </main>;
}

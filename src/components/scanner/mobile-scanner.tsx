"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { BrowserQRCodeReader, type IScannerControls } from "@zxing/browser";
import { Camera, CameraOff, CheckCircle2, CircleAlert, Clock3, LoaderCircle, RotateCcw, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { isCurrentContextRequest } from "@/lib/http/request-origin";
import { staleSessionClockOutConfirmation, type OpenSessionWarning } from "@/lib/attendance/open-session-confirmation";
import { captureScannerOperation, createScannerOperationGuard, invalidateScannerContext, isCurrentScannerOperation, updateScannerContext } from "@/lib/scanner/context-operation-guard";
import { authorizeManualQrRearm, consumeQrScan, createRepeatedQrGuard, recordQrMovement, shouldIgnoreQrToken } from "@/lib/scanner/repeated-qr-guard";

type Branch = { id: string; name: string; timezone: string };
type Action = { type: "clock_in" | "break_start" | "break_end" | "clock_out"; label: string };
type BreakRule = { id: string; code: string; name: string; countsAsWork: boolean };
type Movement = { employeeName: string; eventType: Action["type"]; occurredAt: string };
type Context = { companyId: string; companyName: string; supervisorName: string; actorRole: "owner" | "supervisor"; authorized: boolean; requireEmployeePin: boolean; branchId: string | null; branchName: string | null; timezone: string | null; branches: Branch[]; requestStatus: string; recentMovements: Movement[] };
type Preview = { employeeName: string; allowedActions: Action[]; breakRules: BreakRule[]; openSessionWarning?: OpenSessionWarning | null };
type Success = { employeeName: string; eventType: Action["type"]; occurredAt: string; duplicate?: boolean };
type ContextLoadState = "loading" | "loaded" | "error";
type PinSetupMode = "initial" | "change" | "reset";
type PinSetupAuthorization = { authorizationToken: string; employeeName: string; mode: PinSetupMode; expiresAt: string };
const MAX_AUTOMATIC_CONTEXT_FAILURES = 3;
const SUCCESS_CONFIRMATION_MS = 3000;

class ApiResponseError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message);
  }
}

const eventLabels: Record<Action["type"], string> = { clock_in: "Entrada al trabajo", break_start: "Salida a comer", break_end: "Regreso de comida", clock_out: "Salida del trabajo" };
const buttonClass = "inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 text-sm font-semibold text-white shadow-sm transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-50";

async function readJson<T>(response: Response): Promise<T> {
  const body = await response.json().catch(() => null);
  if (!response.ok) throw new ApiResponseError(body?.error?.message ?? "No fue posible completar la operación.", response.status, body?.error?.code);
  return body as T;
}

function stopVideoTracks(video: HTMLVideoElement | null, fallbackStream: MediaStream | null = null) {
  const stream = video?.srcObject instanceof MediaStream ? video.srcObject : fallbackStream;
  if (stream) {
    for (const track of stream.getTracks()) track.stop();
  }
  if (video && video.srcObject === stream) video.srcObject = null;
}

function cameraErrorMessage(reason: unknown) {
  const name = reason instanceof Error ? reason.name : "";
  if (name === "NotFoundError" || name === "DevicesNotFoundError") return "No se encontró una cámara disponible en este dispositivo.";
  if (name === "NotAllowedError" || name === "SecurityError") return "Se denegó el permiso de cámara. Habilítalo en el navegador e inténtalo de nuevo.";
  if (name === "NotReadableError" || name === "TrackStartError") return "La cámara está ocupada por otra aplicación. Ciérrala e inténtalo de nuevo.";
  if (name === "OverconstrainedError") return "La cámara no admite la configuración solicitada. Prueba otra cámara o dispositivo.";
  return "No se pudo abrir la cámara. Revisa el permiso del navegador y usa HTTPS o localhost.";
}

function contextErrorMessage(reason: unknown, retriesExhausted = false) {
  if (!(reason instanceof ApiResponseError)) return "No fue posible validar el dispositivo. Revisa tu conexión e inténtalo de nuevo.";
  if (reason.code === "scanner_schema_not_ready") return "La configuración de autorización del escáner requiere una actualización de base de datos. El acceso seguirá bloqueado hasta que la persona propietaria la aplique.";
  if (reason.status === 404) return "La ruta de autorización del escáner no está disponible en esta versión de Testing. Contacta a la persona propietaria para actualizarla.";
  if (reason.status === 401) return "Tu sesión expiró. Inicia sesión nuevamente para validar el escáner.";
  if (reason.status === 403) return reason.code === "supervisor_forbidden"
    ? "El acceso del dispositivo o de la membresía fue revocado. Contacta a la persona propietaria."
    : "El dispositivo no está autorizado para esta empresa.";
  if (reason.status === 409) return "Selecciona una empresa y el rol de supervisor antes de abrir el escáner.";
  if (reason.status === 429) return "Hay demasiadas comprobaciones. Espera un momento y vuelve a validar el escáner.";
  if (reason.status >= 500) return retriesExhausted
    ? "No fue posible comprobar la autorización tras tres intentos automáticos. Revisa la conexión y vuelve a intentar."
    : "El servicio de autorización está temporalmente indisponible. Se volverá a comprobar hasta tres veces.";
  return "No fue posible validar el dispositivo. Revisa tu acceso e inténtalo de nuevo.";
}

export function MobileScanner() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const controlsRef = useRef<IScannerControls | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);
  const scanHandledRef = useRef(false);
  const repeatedQrGuardRef = useRef(createRepeatedQrGuard());
  const successResumeTimeoutRef = useRef<number | null>(null);
  const operationGuardRef = useRef(createScannerOperationGuard());
  const activeContextRef = useRef<Context | null>(null);
  const companyIdRef = useRef("");
  const previewRequestRef = useRef<AbortController | null>(null);
  const startCameraRef = useRef<(() => Promise<void>) | null>(null);
  const resumeCameraAfterRenderRef = useRef(false);
  const [contexts, setContexts] = useState<Context[]>([]);
  const [companyId, setCompanyId] = useState("");
  const [selectedBranchId, setSelectedBranchId] = useState("");
  const selectedBranchIdRef = useRef("");
  const context = contexts.find((item) => item.companyId === companyId) ?? contexts[0];
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [contextLoadState, setContextLoadState] = useState<ContextLoadState>("loading");
  const [busy, setBusy] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);
  const [cameraStarting, setCameraStarting] = useState(false);
  const [qrToken, setQrToken] = useState("");
  const [pin, setPin] = useState("");
  const [pinSetupMode, setPinSetupMode] = useState<PinSetupMode | null>(null);
  const [pinSetupAuthorization, setPinSetupAuthorization] = useState<PinSetupAuthorization | null>(null);
  const [pinSetupCurrentPin, setPinSetupCurrentPin] = useState("");
  const [pinSetupNewPin, setPinSetupNewPin] = useState("");
  const [pinSetupConfirmation, setPinSetupConfirmation] = useState("");
  const [pinResetReason, setPinResetReason] = useState("");
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selectedAction, setSelectedAction] = useState<Action["type"] | "">("");
  const [breakRuleId, setBreakRuleId] = useState("");
  const [success, setSuccess] = useState<Success | null>(null);
  const [contextRetryAvailable, setContextRetryAvailable] = useState(false);
  const idempotencyRef = useRef("");
  const contextRequestRef = useRef<AbortController | null>(null);
  const contextRequestIdRef = useRef(0);
  const contextFailureCountRef = useRef(0);
  const contextLoadedOnceRef = useRef(false);
  const pollContextRef = useRef(true);
  const cameraStartingRef = useRef(false);
  const cameraGenerationRef = useRef(0);
  const contextAuthorizedRef = useRef(false);

  const cancelPendingResume = useCallback(() => {
    if (successResumeTimeoutRef.current !== null) {
      window.clearTimeout(successResumeTimeoutRef.current);
      successResumeTimeoutRef.current = null;
    }
  }, []);

  const stopCamera = useCallback(() => {
    cameraGenerationRef.current += 1;
    cameraStartingRef.current = false;
    controlsRef.current?.stop();
    controlsRef.current = null;
    stopVideoTracks(videoRef.current, cameraStreamRef.current);
    cameraStreamRef.current = null;
    setCameraStarting(false);
    setCameraActive(false);
  }, [setCameraActive]);

  const clearScannedEmployee = useCallback((clearError = true) => {
    cancelPendingResume();
    previewRequestRef.current?.abort();
    previewRequestRef.current = null;
    resumeCameraAfterRenderRef.current = false;
    stopCamera();
    setBusy(false); setQrToken(""); setPin(""); setPinSetupMode(null); setPinSetupAuthorization(null);
    setPinSetupCurrentPin(""); setPinSetupNewPin(""); setPinSetupConfirmation(""); setPinResetReason("");
    setPreview(null); setSelectedAction(""); setBreakRuleId(""); setSuccess(null); idempotencyRef.current = "";
    if (clearError) setError("");
  }, [cancelPendingResume, stopCamera]);

  const resetForContextChange = useCallback(() => {
    cancelPendingResume();
    previewRequestRef.current?.abort();
    previewRequestRef.current = null;
    clearScannedEmployee(false);
  }, [cancelPendingResume, clearScannedEmployee]);

  const loadContext = useCallback(async (branchId = selectedBranchIdRef.current) => {
    if (contextRequestRef.current) return;
    const controller = new AbortController();
    contextRequestRef.current = controller;
    const requestId = ++contextRequestIdRef.current;
    if (!contextLoadedOnceRef.current) setContextLoadState("loading");
    try {
      const response = await fetch("/api/supervisor/scanner/context", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(branchId ? { branchId } : {}), cache: "no-store", signal: controller.signal });
      const body = await readJson<{ contexts: Context[] }>(response);
      if (!isCurrentContextRequest(requestId, contextRequestIdRef.current, controller.signal)) return;
      const nextCompanyId = body.contexts.some((item) => item.companyId === companyIdRef.current)
        ? companyIdRef.current
        : body.contexts[0]?.companyId ?? "";
      const nextContext = body.contexts.find((item) => item.companyId === nextCompanyId) ?? null;
      const contextChanged = updateScannerContext(nextContext
        ? { companyId: nextContext.companyId, branchId: nextContext.branchId, authorized: nextContext.authorized, authorizationKey: `${nextContext.actorRole}:${nextContext.requireEmployeePin}:${nextContext.requestStatus}` }
        : null, operationGuardRef.current);
      if (contextChanged) resetForContextChange();
      companyIdRef.current = nextCompanyId;
      activeContextRef.current = nextContext;
      contextAuthorizedRef.current = Boolean(nextContext?.authorized);
      setContexts(body.contexts);
      setCompanyId(nextCompanyId);
      const ownerBranchId = nextContext?.actorRole === "owner" ? nextContext.branchId ?? branchId : "";
      selectedBranchIdRef.current = ownerBranchId;
      setSelectedBranchId(ownerBranchId);
      setError("");
      pollContextRef.current = true;
      contextFailureCountRef.current = 0;
      setContextRetryAvailable(false);
      contextLoadedOnceRef.current = true;
      setContextLoadState("loaded");
    } catch (reason) {
      if (!isCurrentContextRequest(requestId, contextRequestIdRef.current, controller.signal)) return;
      // A stale authorization must never keep the camera usable when the server
      // cannot confirm the current membership/device context.
      updateScannerContext(null, operationGuardRef.current);
      activeContextRef.current = null;
      contextAuthorizedRef.current = false;
      resetForContextChange();
      const schemaUnavailable = reason instanceof ApiResponseError && reason.code === "scanner_schema_not_ready";
      const nonRetryable = reason instanceof ApiResponseError && ([401, 403, 404, 409].includes(reason.status) || schemaUnavailable);
      let retriesExhausted = false;
      if (nonRetryable) {
        pollContextRef.current = false;
        setContextRetryAvailable(schemaUnavailable || reason.status === 404);
      } else {
        contextFailureCountRef.current += 1;
        retriesExhausted = contextFailureCountRef.current >= MAX_AUTOMATIC_CONTEXT_FAILURES;
        if (retriesExhausted) {
          pollContextRef.current = false;
          setContextRetryAvailable(true);
        }
      }
      setContexts([]);
      setCompanyId("");
      setContextLoadState("error");
      setError(contextErrorMessage(reason, retriesExhausted));
    } finally {
      if (requestId === contextRequestIdRef.current) contextRequestRef.current = null;
    }
  }, [resetForContextChange]);

  function retryContext() {
    contextFailureCountRef.current = 0;
    pollContextRef.current = true;
    setContextRetryAvailable(false);
    void loadContext(selectedBranchIdRef.current);
  }

  function selectCompany(nextCompanyId: string) {
    const nextContext = contexts.find((item) => item.companyId === nextCompanyId) ?? null;
    updateScannerContext(nextContext
      ? { companyId: nextContext.companyId, branchId: nextContext.branchId, authorized: nextContext.authorized, authorizationKey: `${nextContext.actorRole}:${nextContext.requireEmployeePin}:${nextContext.requestStatus}` }
      : null, operationGuardRef.current);
    companyIdRef.current = nextCompanyId;
    activeContextRef.current = nextContext;
    contextAuthorizedRef.current = Boolean(nextContext?.authorized);
    resetForContextChange();
    setCompanyId(nextCompanyId);
  }

  function selectBranch(nextBranchId: string) {
    invalidateScannerContext(operationGuardRef.current);
    activeContextRef.current = null;
    contextAuthorizedRef.current = false;
    resetForContextChange();
    selectedBranchIdRef.current = nextBranchId;
    setSelectedBranchId(nextBranchId);
    setContextLoadState(nextBranchId ? "loading" : "loaded");
    setContexts((current) => current.map((item) => item.actorRole === "owner" ? { ...item, authorized: false, branchId: null, branchName: null, recentMovements: [] } : item));
    contextRequestIdRef.current += 1;
    contextRequestRef.current?.abort();
    contextRequestRef.current = null;
    void loadContext(nextBranchId);
  }

  useEffect(() => {
    const initialLoad = window.setTimeout(() => void loadContext(selectedBranchIdRef.current), 0);
    const interval = window.setInterval(() => { if (pollContextRef.current) void loadContext(selectedBranchIdRef.current); }, 12000);
    const video = videoRef.current;
    return () => {
      contextRequestIdRef.current += 1;
      contextRequestRef.current?.abort();
      window.clearTimeout(initialLoad);
      window.clearInterval(interval);
      if (successResumeTimeoutRef.current !== null) window.clearTimeout(successResumeTimeoutRef.current);
      cameraGenerationRef.current += 1;
      cameraStartingRef.current = false;
      controlsRef.current?.stop();
      controlsRef.current = null;
      stopVideoTracks(video, cameraStreamRef.current);
      cameraStreamRef.current = null;
    };
  }, [loadContext]);

  useEffect(() => {
    function handleOffline() {
      contextRequestIdRef.current += 1;
      contextRequestRef.current?.abort();
      contextRequestRef.current = null;
      invalidateScannerContext(operationGuardRef.current);
      activeContextRef.current = null;
      contextAuthorizedRef.current = false;
      setContexts([]);
      setCompanyId("");
      setContextLoadState("error");
      clearScannedEmployee(false);
      setError("Sin conexión. La autorización del escáner se comprobará al recuperar la red.");
    }
    function refreshContext() {
      if (pollContextRef.current) void loadContext();
    }
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", refreshContext);
    window.addEventListener("focus", refreshContext);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", refreshContext);
      window.removeEventListener("focus", refreshContext);
    };
  }, [clearScannedEmployee, loadContext]);

  useEffect(() => {
    if (success || !resumeCameraAfterRenderRef.current) return;
    resumeCameraAfterRenderRef.current = false;
    if (captureScannerOperation(operationGuardRef.current) && contextAuthorizedRef.current) {
      void startCameraRef.current?.();
    }
  }, [success]);

  async function startCamera() {
    const video = videoRef.current;
    const cameraContext = activeContextRef.current;
    const operation = captureScannerOperation(operationGuardRef.current);
    if (!video || !cameraContext?.authorized || !operation || !contextAuthorizedRef.current || cameraStartingRef.current || controlsRef.current) return;
    const generation = ++cameraGenerationRef.current;
    cameraStartingRef.current = true;
    setCameraStarting(true);
    setError("");
    scanHandledRef.current = false;
    try {
      const reader = new BrowserQRCodeReader();
      const controls = await reader.decodeFromVideoDevice(undefined, video, (result) => {
        if (generation !== cameraGenerationRef.current || !isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;
        if (!result || scanHandledRef.current) return;
        const value = result.getText();
        if (shouldIgnoreQrToken(value, repeatedQrGuardRef.current)) return;
        consumeQrScan(value, repeatedQrGuardRef.current);
        scanHandledRef.current = true;
        if (!/^[A-Za-z0-9_-]{40,60}$/.test(value)) {
          stopCamera();
          setError("El código no corresponde a una credencial QR válida.");
          return;
        }
        stopCamera();
        setQrToken(value);
        setPin("");
        setPreview(null);
        setSelectedAction("");
        setBreakRuleId("");
        if (cameraContext.actorRole === "owner" && pinSetupMode) {
          void authorizePinSetup(value, pinSetupMode, cameraContext, operation);
          return;
        }
        if (cameraContext.requireEmployeePin === false) void loadPreview(value, "", cameraContext, operation);
      });
      if (generation !== cameraGenerationRef.current || !cameraStartingRef.current || !isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) {
        controls.stop();
        stopVideoTracks(video);
        return;
      }
      controlsRef.current = controls;
      cameraStreamRef.current = video.srcObject instanceof MediaStream ? video.srcObject : null;
      cameraStartingRef.current = false;
      setCameraStarting(false);
      setCameraActive(true);
    } catch (reason) {
      if (generation !== cameraGenerationRef.current || !isCurrentScannerOperation(operation, operationGuardRef.current)) {
        stopVideoTracks(video);
        return;
      }
      cameraStartingRef.current = false;
      setCameraStarting(false);
      setCameraActive(false);
      stopVideoTracks(video);
      setError(cameraErrorMessage(reason));
    }
  }

  function clearEmployee() {
    clearScannedEmployee();
  }

  function pauseCameraManually() {
    authorizeManualQrRearm(repeatedQrGuardRef.current);
    stopCamera();
  }

  function returnToScannerManually() {
    cancelPendingResume();
    resumeCameraAfterRenderRef.current = Boolean(captureScannerOperation(operationGuardRef.current) && contextAuthorizedRef.current);
    setSuccess(null);
  }

  async function authorizePinSetup(token: string, mode: PinSetupMode, contextValue: Context, operation: ReturnType<typeof captureScannerOperation>) {
    if (!operation || !contextValue.branchId) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/attendance/pin-setup", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ action: "authorize", branchId: contextValue.branchId, qrToken: token, mode,
          ...(mode === "reset" ? { resetReason: pinResetReason.trim() } : {}) }),
      });
      const body = await response.json() as { authorizationToken?: string; authorization?: { employeeName?: string; expiresAt?: string; mode?: PinSetupMode }; error?: { message?: string } };
      if (!response.ok || !body.authorizationToken || !body.authorization?.employeeName || !body.authorization.expiresAt) {
        throw new Error(body.error?.message ?? "No fue posible autorizar la configuración del PIN.");
      }
      if (!isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;
      setPinSetupAuthorization({ authorizationToken: body.authorizationToken, employeeName: body.authorization.employeeName,
        mode: body.authorization.mode ?? mode, expiresAt: body.authorization.expiresAt });
      setPinSetupMode(null); setPinSetupCurrentPin(""); setPinSetupNewPin(""); setPinSetupConfirmation("");
      setNotice("");
    } catch (reason) {
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) setError(reason instanceof Error ? reason.message : "No fue posible autorizar la configuración del PIN.");
    } finally {
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) setBusy(false);
    }
  }

  async function completePinSetup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const currentContext = activeContextRef.current;
    const operation = captureScannerOperation(operationGuardRef.current);
    const authorization = pinSetupAuthorization;
    if (!currentContext?.branchId || currentContext.actorRole !== "owner" || !authorization || !operation || busy) return;
    if (pinSetupNewPin !== pinSetupConfirmation) { setError("Los PIN nuevos no coinciden."); return; }
    if (!/^\d{6,12}$/.test(pinSetupNewPin) || (authorization.mode === "change" && !/^\d{6,12}$/.test(pinSetupCurrentPin))) {
      setError("El PIN debe contener de 6 a 12 dígitos."); return;
    }
    setBusy(true); setError("");
    const requestId = crypto.randomUUID();
    try {
      const response = await fetch("/api/attendance/pin-setup", {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store",
        body: JSON.stringify({ action: "complete", branchId: currentContext.branchId, qrToken,
          authorizationToken: authorization.authorizationToken, requestId,
          ...(authorization.mode === "change" ? { currentPin: pinSetupCurrentPin } : {}), newPin: pinSetupNewPin }),
      });
      const body = await response.json() as { error?: { message?: string } };
      if (!response.ok) throw new Error(body.error?.message ?? "No fue posible guardar el PIN.");
      if (!isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;
      setPinSetupCurrentPin(""); setPinSetupNewPin(""); setPinSetupConfirmation(""); setPin(""); setQrToken("");
      setPinSetupAuthorization(null); setPinSetupMode(null); setError("");
      setNotice(`PIN configurado para ${authorization.employeeName}. El valor no se muestra ni se conserva en el dispositivo.`);
    } catch (reason) {
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) setError(reason instanceof Error ? reason.message : "No fue posible guardar el PIN.");
    } finally {
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) setBusy(false);
    }
  }

  async function loadPreview(token: string, pinValue: string, contextValue: Context, operation: ReturnType<typeof captureScannerOperation>) {
    if (!operation || !isCurrentScannerOperation(operation, operationGuardRef.current)) return;
    previewRequestRef.current?.abort();
    const controller = new AbortController();
    previewRequestRef.current = controller;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/attendance/scan", { method: "POST", headers: { "Content-Type": "application/json" }, signal: controller.signal, body: JSON.stringify({ action: "preview", companyId: contextValue.companyId, branchId: contextValue.branchId, qrToken: token, ...(pinValue ? { pin: pinValue } : {}) }) });
      const body = await readJson<{ result: Preview }>(response);
      if (!isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;
      setPreview(body.result);
      setSelectedAction(body.result.openSessionWarning ? "" : body.result.allowedActions[0]?.type ?? "");
      const defaultRule = body.result.breakRules.find((rule) => rule.countsAsWork && /comida|alimento/i.test(`${rule.code} ${rule.name}`)) ?? body.result.breakRules.find((rule) => rule.countsAsWork) ?? body.result.breakRules[0];
      setBreakRuleId(defaultRule?.id ?? "");
    } catch (reason) {
      if (isCurrentScannerOperation(operation, operationGuardRef.current) && !controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : "No fue posible validar la credencial.");
      }
    } finally {
      if (previewRequestRef.current === controller) previewRequestRef.current = null;
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) setBusy(false);
    }
  }

  async function verifyPin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const currentContext = activeContextRef.current;
    const operation = captureScannerOperation(operationGuardRef.current);
    if (currentContext?.requireEmployeePin !== true || !operation) return;
    await loadPreview(qrToken, pin, currentContext, operation);
  }

  async function confirmMovement() {
    const currentContext = activeContextRef.current;
    const operation = captureScannerOperation(operationGuardRef.current);
    if (!currentContext || !operation || !isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current || !preview || !selectedAction) return;
    if (selectedAction === "break_start" && !breakRuleId) { setError("Selecciona la regla que corresponde a este descanso."); return; }
    if (selectedAction === "clock_out" && preview.openSessionWarning
      && !window.confirm(staleSessionClockOutConfirmation(preview.openSessionWarning))) return;
    if (!idempotencyRef.current) idempotencyRef.current = crypto.randomUUID();
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/attendance/scan", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "confirm", companyId: currentContext.companyId, branchId: currentContext.branchId, qrToken, ...(currentContext.requireEmployeePin === true ? { pin } : {}), event: selectedAction, breakRuleId: selectedAction === "break_start" ? breakRuleId : null, idempotencyKey: idempotencyRef.current }) });
      const body = await readJson<{ result: Success }>(response);
      // A confirmed request may finish after the operator changes scope. Do not
      // show its stale result, but keep its QR blocked for this scanner session.
      recordQrMovement(qrToken, repeatedQrGuardRef.current);
      if (!isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;
      stopCamera();
      setSuccess(body.result); setQrToken(""); setPin(""); setPreview(null); setSelectedAction(""); idempotencyRef.current = "";
      cancelPendingResume();
      successResumeTimeoutRef.current = window.setTimeout(() => {
        successResumeTimeoutRef.current = null;
        if (!isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;
        resumeCameraAfterRenderRef.current = true;
        setSuccess(null);
      }, SUCCESS_CONFIRMATION_MS);
      void loadContext();
    } catch (reason) {
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) {
        setError(reason instanceof Error ? reason.message : "No se pudo registrar el movimiento.");
      }
    } finally {
      if (isCurrentScannerOperation(operation, operationGuardRef.current)) setBusy(false);
    }
  }

  startCameraRef.current = startCamera;
  const selected = preview?.allowedActions.find((action) => action.type === selectedAction);

  return <div className="mx-auto max-w-2xl space-y-5">
    <header className="flex items-start justify-between gap-3"><div><p className="text-xs font-semibold uppercase tracking-[.14em] text-blue-700">Registro de jornada</p><h1 className="mt-2 text-2xl font-bold tracking-tight text-slate-950">Escáner {context?.actorRole === "owner" ? "del propietario" : "del supervisor"}</h1><p className="mt-1 text-sm text-slate-500">Escanea la credencial y confirma el movimiento{context && context.requireEmployeePin !== false ? " con el PIN del empleado" : ""}.</p><Link href="/seleccionar-empresa" prefetch={false} className="mt-2 inline-block text-xs font-semibold text-blue-700 hover:text-blue-900">Cambiar empresa o rol</Link></div><div className="grid size-11 shrink-0 place-items-center rounded-2xl bg-blue-50 text-blue-700"><ShieldCheck size={21} /></div></header>
    {contexts.length > 1 ? <label className="block text-xs font-medium text-slate-600">Empresa<select value={companyId} onChange={(event) => selectCompany(event.target.value)} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">Selecciona empresa</option>{contexts.map((item) => <option key={item.companyId} value={item.companyId}>{item.companyName}</option>)}</select></label> : null}
    {error ? <div role="alert" className="flex gap-2 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800"><CircleAlert className="shrink-0" size={17} />{error}</div> : null}
    {contextRetryAvailable && contextLoadState === "error" ? <button type="button" onClick={retryContext} className={buttonClass}>Reintentar comprobación del escáner</button> : null}
    {!contexts.length && contextLoadState === "loading" ? <p role="status" className="rounded-2xl border border-slate-200 bg-white p-5 text-sm text-slate-600">Validando el acceso al escáner…</p> : null}
    {!contexts.length && contextLoadState === "loaded" ? <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"><strong>Sin acceso al escáner.</strong><p className="mt-1">Se requiere una membresía activa de propietario o supervisor.</p></section> : null}
    {context?.actorRole === "owner" && context.branches.length > 0 ? <label className="block text-xs font-medium text-slate-600">Sucursal para registrar asistencia<select value={selectedBranchId} onChange={(event) => selectBranch(event.target.value)} className="mt-1 h-11 w-full rounded-xl border border-slate-200 bg-white px-3 text-sm"><option value="">Selecciona una sucursal</option>{context.branches.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}</option>)}</select></label> : null}
    {context && !context.branches.length ? <section className="rounded-2xl border border-amber-200 bg-amber-50 p-5 text-sm text-amber-900"><strong>Sin sucursales activas.</strong><p className="mt-1">No hay sucursales disponibles para registrar asistencia.</p></section> : null}
    {context?.actorRole === "supervisor" && context.branches.length > 0 && !context.authorized ? <section role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">No fue posible habilitar automáticamente este navegador. Actualiza la página o contacta a la persona propietaria si se revocó su acceso.</section> : null}
    {context?.actorRole === "owner" && selectedBranchId && contextLoadState === "loading" ? <p role="status" aria-live="polite" className="rounded-xl border border-slate-200 bg-white p-4 text-sm text-slate-600">Validando el acceso del navegador a esta sucursal…</p> : null}
    {context?.actorRole === "owner" && selectedBranchId && contextLoadState === "loaded" && !context.authorized ? <section role="status" className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">No fue posible autorizar el navegador para esta sucursal. Actualiza la página o vuelve a seleccionarla.</section> : null}
    {context?.authorized ? <>
      <section className="flex items-center justify-between rounded-2xl border border-emerald-200 bg-emerald-50 p-4"><div><p className="text-sm font-semibold text-emerald-900">{context.companyName} · {context.branchName}</p><p className="mt-1 text-xs text-emerald-800">{context.supervisorName} · Dispositivo autorizado</p></div><span className="rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-semibold text-emerald-800">ACTIVO</span></section>
      {context.actorRole === "owner" && !success && !pinSetupAuthorization ? <section className="space-y-3 rounded-2xl border border-indigo-200 bg-indigo-50 p-4 sm:p-5"><div><h2 className="font-semibold text-indigo-950">PIN personal del empleado</h2><p className="mt-1 text-sm text-indigo-900">El propietario autoriza; después entrega el dispositivo al empleado para que escanee su gafete y escriba su PIN.</p></div><div className="grid gap-2 sm:grid-cols-3"><button type="button" disabled={busy || cameraActive} onClick={() => { setPinSetupMode("initial"); setError(""); setPinResetReason(""); }} className={`min-h-11 rounded-xl border px-3 text-xs font-semibold ${pinSetupMode === "initial" ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-200 bg-white text-indigo-900"}`}>Configurar por primera vez</button><button type="button" disabled={busy || cameraActive} onClick={() => { setPinSetupMode("change"); setError(""); setPinResetReason(""); }} className={`min-h-11 rounded-xl border px-3 text-xs font-semibold ${pinSetupMode === "change" ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-200 bg-white text-indigo-900"}`}>Cambiar con PIN vigente</button><button type="button" disabled={busy || cameraActive} onClick={() => { setPinSetupMode("reset"); setError(""); }} className={`min-h-11 rounded-xl border px-3 text-xs font-semibold ${pinSetupMode === "reset" ? "border-indigo-700 bg-indigo-700 text-white" : "border-indigo-200 bg-white text-indigo-900"}`}>Autorizar restablecimiento</button></div>{pinSetupMode === "reset" ? <label className="block text-xs font-medium text-indigo-950">Motivo del restablecimiento<input value={pinResetReason} onChange={(event) => setPinResetReason(event.target.value.slice(0, 300))} minLength={8} maxLength={300} required placeholder="Describe por qué se restablece el PIN" className="mt-1.5 h-11 w-full rounded-xl border border-indigo-200 bg-white px-3 text-sm" /></label> : null}{pinSetupMode ? <p role="status" className="rounded-xl bg-white/75 p-3 text-xs leading-5 text-indigo-950">{pinSetupMode === "change" ? "La persona empleada tendrá que introducir su PIN vigente antes de elegir uno nuevo." : pinSetupMode === "reset" ? "El permiso dura cinco minutos, solo sirve para este gafete, empresa, sucursal y dispositivo, y se consume una sola vez. El propietario no captura el nuevo PIN." : "El permiso dura cinco minutos, solo sirve para este gafete, empresa, sucursal y dispositivo, y se consume una sola vez."} Entrega el dispositivo al empleado antes de continuar.</p> : null}{notice ? <p role="status" className="rounded-xl bg-white p-3 text-sm text-emerald-900">{notice}</p> : null}</section> : null}
      {success ? <section role="status" className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm"><div className="flex items-start gap-3"><CheckCircle2 className="mt-0.5 shrink-0 text-emerald-600" size={23} /><div><h2 className="font-semibold text-slate-950">Movimiento registrado</h2><p className="mt-1 text-sm text-slate-700">{success.employeeName} · {eventLabels[success.eventType]}</p><p className="mt-1 text-xs text-slate-500">Hora oficial: {new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: context.timezone ?? undefined }).format(new Date(success.occurredAt))}</p>{success.duplicate ? <p className="mt-1 text-xs text-slate-500">Se devolvió el registro existente por reintento.</p> : null}<p className="mt-2 text-xs text-slate-500">El escáner se reactivará en unos segundos. Para volver a registrar con esta misma credencial, cierra y vuelve a abrir la cámara.</p></div></div><button onClick={returnToScannerManually} className={`${buttonClass} mt-5 w-full`}><RotateCcw size={17} />Volver al escáner ahora</button></section> : null}
      {!preview && !success && !pinSetupAuthorization ? <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 shadow-sm sm:p-5"><div className="relative aspect-[4/3] overflow-hidden rounded-xl bg-slate-950"><video ref={videoRef} muted playsInline className="size-full object-cover" />{!cameraActive ? <div className="absolute inset-0 grid place-items-center text-center text-white"><div><CameraOff className="mx-auto mb-2 opacity-70" size={30} /><p className="text-sm">La cámara se activa solo al iniciar el escaneo.</p></div></div> : <div className="pointer-events-none absolute inset-0 grid place-items-center"><div className="size-[62%] rounded-2xl border-2 border-white/90 shadow-[0_0_0_999px_rgba(2,6,23,.35)]" /></div>}</div><p className="text-center text-sm text-slate-600">{pinSetupMode ? "Entrega el dispositivo al empleado y alinea su gafete QR. El permiso se limita a esta sucursal y navegador." : "Alinea el código QR del empleado dentro del marco. Escanear no registra la asistencia."}</p><button disabled={cameraStarting || busy || (pinSetupMode === "reset" && pinResetReason.trim().length < 8)} onClick={() => cameraActive ? pauseCameraManually() : void startCamera()} className={`${buttonClass} w-full`}>{cameraStarting ? <><LoaderCircle className="animate-spin" size={18} />Abriendo cámara…</> : cameraActive ? <><CameraOff size={18} />Cerrar cámara</> : <><Camera size={18} />{pinSetupMode ? "Escanear gafete para configurar PIN" : "Abrir cámara"}</>}</button>{pinSetupMode ? <button type="button" onClick={() => setPinSetupMode(null)} className="w-full py-2 text-sm text-slate-500">Cancelar configuración</button> : null}</section> : null}
      {pinSetupAuthorization && qrToken && !success ? <form onSubmit={(event) => void completePinSetup(event)} className="space-y-4 rounded-2xl border border-indigo-200 bg-white p-5 shadow-sm"><div><p className="text-xs font-semibold uppercase tracking-wide text-indigo-700">Configuración presencial autorizada</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{pinSetupAuthorization.employeeName}</h2><p className="mt-1 text-sm text-slate-600">El propietario ya autorizó este gafete. El PIN nuevo se procesa como contraseña y no se muestra después de guardarlo.</p><p className="mt-1 text-xs text-slate-500">Vence {new Intl.DateTimeFormat("es-MX", { timeStyle: "short", timeZone: context.timezone ?? undefined }).format(new Date(pinSetupAuthorization.expiresAt))}.</p></div>{pinSetupAuthorization.mode === "change" ? <label className="block text-sm font-medium text-slate-700">PIN vigente<input autoFocus inputMode="numeric" type="password" autoComplete="off" value={pinSetupCurrentPin} onChange={(event) => setPinSetupCurrentPin(event.target.value.replace(/\D/g, "").slice(0, 12))} className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 px-4 text-lg tracking-[.25em]" required /></label> : null}<label className="block text-sm font-medium text-slate-700">PIN nuevo<input autoFocus={pinSetupAuthorization.mode !== "change"} inputMode="numeric" type="password" minLength={6} maxLength={12} autoComplete="new-password" value={pinSetupNewPin} onChange={(event) => setPinSetupNewPin(event.target.value.replace(/\D/g, "").slice(0, 12))} className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 px-4 text-lg tracking-[.25em]" required /></label><label className="block text-sm font-medium text-slate-700">Confirma el PIN nuevo<input inputMode="numeric" type="password" minLength={6} maxLength={12} autoComplete="new-password" value={pinSetupConfirmation} onChange={(event) => setPinSetupConfirmation(event.target.value.replace(/\D/g, "").slice(0, 12))} className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 px-4 text-lg tracking-[.25em]" required /></label><button disabled={busy || pinSetupNewPin.length < 6 || pinSetupConfirmation.length < 6} className={`${buttonClass} w-full`}>{busy ? <LoaderCircle className="animate-spin" size={18} /> : <ShieldCheck size={18} />}Guardar PIN personal</button><button type="button" disabled={busy} onClick={clearEmployee} className="w-full py-2 text-sm text-slate-500">Cancelar y borrar datos temporales</button><p className="text-xs leading-5 text-slate-500">Solo se conserva el hash. El propietario puede autorizar otro restablecimiento, pero no consultar el PIN. El PIN no es prueba definitiva de identidad.</p></form> : null}
      {qrToken && context.requireEmployeePin && !success && !preview && !pinSetupAuthorization && !pinSetupMode ? <form onSubmit={verifyPin} className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div><h2 className="font-semibold text-slate-950">Verificación del empleado</h2><p className="mt-1 text-sm text-slate-500">Introduce el PIN para consultar los movimientos permitidos.</p></div><label className="block text-sm font-medium text-slate-700">PIN del empleado<input autoFocus inputMode="numeric" type="password" pattern="[0-9]{6,12}" minLength={6} maxLength={12} autoComplete="off" value={pin} onChange={(event) => setPin(event.target.value.replace(/\D/g, "").slice(0, 12))} className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 px-4 text-lg tracking-[.25em]" required /></label><button disabled={busy || pin.length < 6} className={`${buttonClass} w-full`}>{busy ? <LoaderCircle className="animate-spin" size={18} /> : <ShieldCheck size={18} />}Validar PIN</button><button type="button" onClick={clearEmployee} className="w-full py-2 text-sm text-slate-500">Cancelar y borrar lectura</button></form> : null}
      {preview && !success ? <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div><p className="text-xs font-semibold uppercase tracking-wide text-blue-700">Empleado validado</p><h2 className="mt-1 text-xl font-semibold text-slate-950">{preview.employeeName}</h2></div>{preview.openSessionWarning ? <p role="alert" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-xs leading-5 text-amber-950">Hay una jornada anterior sin cierre ({preview.openSessionWarning.workDate}). {preview.openSessionWarning.scheduleVerified ? "Su fin programado ya pasó." : "No hay un fin programado histórico verificable."} Elige si registrar ahora el movimiento pendiente de esa jornada o iniciar otra. La hora anterior no se inventará y los movimientos se conservarán.</p> : null}{preview.allowedActions.length ? <><fieldset><legend className="text-sm font-medium text-slate-700">Selecciona el movimiento</legend><div className="mt-2 grid gap-2">{preview.allowedActions.map((action) => <label key={action.type} className={`flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 ${selectedAction === action.type ? "border-blue-400 bg-blue-50" : "border-slate-200"}`}><input type="radio" name="movement" value={action.type} checked={selectedAction === action.type} onChange={() => setSelectedAction(action.type)} className="size-4 text-blue-700" /><span className="text-sm font-medium text-slate-800">{action.label}</span></label>)}</div></fieldset>{selectedAction === "break_start" ? <label className="block text-sm font-medium text-slate-700">Tipo de descanso<select value={breakRuleId} onChange={(event) => setBreakRuleId(event.target.value)} className="mt-1.5 h-12 w-full rounded-xl border border-slate-200 bg-white px-3">{preview.breakRules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name} · {rule.countsAsWork ? "cuenta como trabajo" : "no computable"}</option>)}</select></label> : null}<div className="rounded-xl bg-amber-50 p-3 text-xs leading-5 text-amber-900">Confirma que el empleado esté presente. La hora oficial se asigna en el servidor al confirmar.</div><button disabled={busy || !selected} onClick={() => void confirmMovement()} className={`${buttonClass} w-full`}>{busy ? <LoaderCircle className="animate-spin" size={18} /> : <CheckCircle2 size={18} />}Confirmar {selected?.label.toLowerCase() ?? "movimiento"}</button></> : <p className="rounded-xl bg-slate-50 p-4 text-sm text-slate-600">No hay movimientos válidos para este estado. Vuelve a escanear después de revisar la jornada.</p>}<button disabled={busy} onClick={clearEmployee} className="w-full py-2 text-sm text-slate-500">Cancelar y volver al escáner</button></section> : null}
      <section className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm"><div className="flex items-center gap-2"><Clock3 size={17} className="text-blue-700" /><h2 className="font-semibold text-slate-900">Últimos movimientos</h2></div>{context.recentMovements?.length ? <ul className="mt-3 divide-y divide-slate-100">{context.recentMovements.slice(0, 8).map((movement, index) => <li key={`${movement.occurredAt}:${index}`} className="flex justify-between gap-3 py-2.5 text-sm"><span className="truncate text-slate-800">{movement.employeeName}<span className="ml-2 text-xs text-slate-500">{eventLabels[movement.eventType]}</span></span><time className="shrink-0 text-xs text-slate-500">{new Intl.DateTimeFormat("es-MX", { timeStyle: "short", timeZone: context.timezone ?? undefined }).format(new Date(movement.occurredAt))}</time></li>)}</ul> : <p className="mt-3 text-sm text-slate-500">Aún no hay movimientos recientes registrados desde este dispositivo.</p>}</section>
    </> : null}
  </div>;
}

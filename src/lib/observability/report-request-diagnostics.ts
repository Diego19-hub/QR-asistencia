import { monitorEventLoopDelay } from "node:perf_hooks";

type DependencyKind = "rpc" | "query" | "auth";
type DependencySample = { kind: DependencyKind; name: string; calls: number; durationMs: number; totalDurationMs?: number; peakConcurrency?: number; errorCode?: string };
type PhaseSample = { phase: string; durationMs: number };
type ProcessDiagnostics = { eventLoop: ReturnType<typeof monitorEventLoopDelay>; activeRequests: number; peakConcurrentRequests: number };

const processStateKey = Symbol.for("qr.report.request.diagnostics");
const globalState = globalThis as unknown as Record<PropertyKey, unknown>;
const processDiagnostics = (globalState[processStateKey] as ProcessDiagnostics | undefined) ?? (() => {
  const state: ProcessDiagnostics = { eventLoop: monitorEventLoopDelay({ resolution: 100 }), activeRequests: 0, peakConcurrentRequests: 0 };
  state.eventLoop.enable();
  globalState[processStateKey] = state;
  return state;
})();

function safeCode(value: unknown) {
  if (typeof value !== "string") return undefined;
  if (/^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(value)) return value;
  return value.length <= 48 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+){1,5}$/.test(value) ? value : undefined;
}

export function createReportRequestDiagnostics(route: "GET /api/reports" | "GET /api/reports/export" | "GET /api/reports/labor-weeks", format?: "pdf" | "xlsx" | "json") {
  const requestId = globalThis.crypto.randomUUID();
  const startedAt = performance.now();
  processDiagnostics.activeRequests += 1;
  processDiagnostics.peakConcurrentRequests = Math.max(processDiagnostics.peakConcurrentRequests, processDiagnostics.activeRequests);
  const phases: PhaseSample[] = [];
  const dependencies: DependencySample[] = [];
  let failurePhase: string | undefined;
  let failureCode: string | undefined;
  let currentPhase = "request";
  let currentPhaseStartedAt = startedAt;
  let phaseRecorded = false;
  let finished = false;

  const setPhase = (phase: string) => {
    if (!phaseRecorded) phases.push({ phase: currentPhase, durationMs: Math.round(performance.now() - currentPhaseStartedAt) });
    currentPhase = phase;
    currentPhaseStartedAt = performance.now();
    phaseRecorded = false;
  };

  return {
    requestId,
    async phase<T>(phase: string, operation: () => Promise<T>): Promise<T> {
      setPhase(phase);
      try {
        return await operation();
      } catch (error) {
        failurePhase = currentPhase;
        failureCode = safeCode(error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : undefined);
        throw error;
      } finally { phases.push({ phase, durationMs: Math.round(performance.now() - currentPhaseStartedAt) }); phaseRecorded = true; }
    },
    setPhase,
    dependency(kind: DependencyKind, name: string, durationMs: number, errorCode?: unknown, calls = 1, peakConcurrency?: number, totalDurationMs?: number) {
      dependencies.push({ kind, name, calls: Math.max(0, Math.round(calls)), durationMs: Math.max(0, Math.round(durationMs)),
        ...(totalDurationMs !== undefined ? { totalDurationMs: Math.max(0, Math.round(totalDurationMs)) } : {}),
        ...(peakConcurrency ? { peakConcurrency } : {}), ...(safeCode(errorCode) ? { errorCode: safeCode(errorCode) } : {}) });
    },
    failed(phase: string, errorCode?: unknown) {
      failurePhase = phase;
      failureCode = safeCode(errorCode);
    },
    finish(status: number, responseErrorCode?: unknown) {
      if (finished) return;
      finished = true;
      if (!phaseRecorded) phases.push({ phase: currentPhase, durationMs: Math.round(performance.now() - currentPhaseStartedAt) });
      processDiagnostics.activeRequests = Math.max(0, processDiagnostics.activeRequests - 1);
      if (status >= 400 && !failurePhase) failurePhase = currentPhase;
      if (status >= 400 && !failureCode) failureCode = safeCode(responseErrorCode);
      const p99 = processDiagnostics.eventLoop.percentile(99) / 1e6;
      const max = processDiagnostics.eventLoop.max / 1e6;
      const finiteMetric = (value: number) => Number.isFinite(value) ? Math.round(value * 10) / 10 : null;
      const durationMs = Math.round(performance.now() - startedAt);
      const processEventLoopDelayP99Ms = finiteMetric(p99);
      const processEventLoopDelayMaxMs = finiteMetric(max);
      const hasDependencyError = dependencies.some((dependency) => dependency.errorCode);
      const shouldLog = status >= 400 || durationMs >= 1_000 || processDiagnostics.activeRequests > 0 || hasDependencyError;
      if (!shouldLog) return;
      console.info(JSON.stringify({
        event: "report_api_request",
        route,
        requestId,
        ...(format ? { format } : {}),
        status,
        durationMs,
        activeRequestsAtFinish: processDiagnostics.activeRequests,
        processPeakConcurrentRequests: processDiagnostics.peakConcurrentRequests,
        processEventLoopDelayP99MsSinceProcessStart: processEventLoopDelayP99Ms,
        processEventLoopDelayMaxMsSinceProcessStart: processEventLoopDelayMaxMs,
        phases,
        dependencies,
        ...(failurePhase ? { failurePhase } : {}),
        ...(failureCode ? { errorCode: failureCode } : {}),
        rssBytes: process.memoryUsage().rss,
      }));
    },
  };
}

export type ReportDiagnostics = Pick<ReturnType<typeof createReportRequestDiagnostics>, "dependency" | "failed">;

export function withRequestId(response: Response, requestId: string) {
  response.headers.set("X-Request-Id", requestId);
  return response;
}

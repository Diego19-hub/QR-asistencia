import { readFile } from "node:fs/promises";
import { openSync, closeSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import {
  answerHelpQuestion,
  contextualHelpQuestion,
  generateGroundedManualAnswer,
  manualHelpGuides,
  selectHelpDiagnostic,
} from "../src/lib/help/manual-assistant.ts";
import {
  chat0093RouteGroups,
  chat0093PageLabels,
  getChat0093Cases,
  scoreChat0093Case,
} from "./chat-0093-evaluate.mjs";

const syntheticOnlyConfig = { apiKey: "synthetic-only-never-a-real-key", model: "gemini-2.5-flash" };
const simulatedTransports = new WeakSet();
export const diagnosticHref = {
  employees: "/admin/empleados", qr_credential: "/mi-qr", schedules: "/admin/horarios", branches: "/admin/configuracion",
  permissions: "/admin/configuracion#avanzada", terminals: "/admin/supervisores", attendance: "/admin/asistencias", reports: "/admin/reportes",
};

function normalizeHeading(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/^\s*\d+(?:\.\d+)*\.?\s*/u, "").trim().toLocaleLowerCase("es-MX");
}

export function complexIntentCandidate(question) {
  const normalized = question.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-MX");
  const words = normalized.match(/[\p{L}\p{N}]+/gu) ?? [];
  const hasClause = /\b(?:pero|aunque|porque|cuando|despues|si|ademas|sin embargo|no obstante|tambien|mientras|y luego)\b/u.test(normalized);
  return (words.length >= 7 && hasClause) || (words.length >= 12 && question.length >= 75);
}

function sourceHeading(context) {
  return context.match(/^Sección:\s*([^\n]+)/imu)?.[1]?.trim() ?? null;
}

function validateGroundedOutput(value, context) {
  if (!value || value === "insufficient" || value.length > 3_000
    || /https?:\/\/|\bwww\.|\]\(|<a\s|(?:^|\s)\/[\p{L}][\p{L}\p{N}_/-]*(?:[?#][^\s]*)?/iu.test(value)) {
    return { ok: false, reason: "empty_or_unsafe_output" };
  }
  const citation = value.match(/^Fuente:\s*([^\n]+)\s*$/imu)?.[1]?.trim();
  const availableHeadings = [...context.matchAll(/^Sección:\s*([^\n]+)/gimu)].map((match) => match[1].trim());
  if (!citation || !availableHeadings.some((heading) => normalizeHeading(heading) === normalizeHeading(citation))) {
    return { ok: false, reason: "missing_or_unknown_source" };
  }
  return { ok: true, reason: "grounded_source" };
}

/** A fake transport that never opens a socket. Modes let tests exercise validation/fallback. */
export function createSimulatedGeminiTransport({ mode = "grounded", onRequest } = {}) {
  const simulatedTransport = async (input, init = {}) => {
    const request = JSON.parse(String(init.body ?? "{}"));
    onRequest?.({ url: String(input), request, headers: init.headers });
    if (mode === "http-error") return { ok: false, status: 503, json: async () => ({}) };
    const content = request.contents?.[0]?.parts?.[0]?.text ?? "";
    const context = content.split("\n\nFragmentos relevantes del manual:\n")[1] ?? "";
    const heading = sourceHeading(context);
    if (mode === "insufficient") {
      return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: "INSUFFICIENT_MANUAL_CONTEXT" }] } }] }) };
    }
    const citation = mode === "bad-citation" ? "Fuente: fuente no incluida" : `Fuente: ${heading ?? ""}`;
    const text = mode === "empty" ? "" : mode === "unsafe-link" ? `${context}\n\nhttps://example.invalid\n${citation}` : `${context}\n\n${citation}`;
    return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text }] } }] }) };
  };
  simulatedTransports.add(simulatedTransport);
  return simulatedTransport;
}

function makePayloadAnswer(localAnswer, modelAnswer) {
  return modelAnswer ? { ...localAnswer, answer: modelAnswer } : localAnswer;
}

export function withMeasuredProviderResponse(response, onPayload) {
  if (!response?.ok) return response;
  return {
    ok: response.ok,
    status: response.status,
    json: async () => {
      const payload = await response.json();
      onPayload(payload);
      return payload;
    },
  };
}

export function createGeminiEvalRequestLimiter({ maxRequests = 120, maxAdditionalRequests, missionKey, minIntervalMs = 6_000, ledgerPath, now = Date.now, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = {}) {
  if (missionKey && (!Number.isSafeInteger(maxAdditionalRequests) || maxAdditionalRequests < 1)) {
    throw new Error("A persistent mission request cap is required when using missionKey.");
  }
  let requests = 0;
  let lastStartedAt = null;
  const missionCounts = {};
  let missionRequests = 0;
  let lockDescriptor = null;
  const lockPath = ledgerPath ? `${ledgerPath}.lock` : null;
  if (ledgerPath) {
    try {
      const ledger = JSON.parse(readFileSync(ledgerPath, "utf8"));
      if (ledger.mission !== "CHAT-011.3" || !Number.isSafeInteger(ledger.requests) || ledger.requests < 0
        || (ledger.lastStartedAt !== null && !Number.isFinite(ledger.lastStartedAt))
        || (ledger.missionCounts !== undefined && (!ledger.missionCounts || typeof ledger.missionCounts !== "object" || Array.isArray(ledger.missionCounts)
          || Object.values(ledger.missionCounts).some((count) => !Number.isSafeInteger(count) || count < 0)))) throw new Error("invalid ledger");
      requests = ledger.requests;
      lastStartedAt = ledger.lastStartedAt;
      Object.assign(missionCounts, ledger.missionCounts ?? {});
      missionRequests = missionKey ? missionCounts[missionKey] ?? 0 : 0;
    } catch (error) {
      if (error?.code !== "ENOENT") throw new Error("CHAT-011.3 request ledger is invalid; refusing provider calls.");
    }
  }
  const acquireLock = () => {
    if (!lockPath || lockDescriptor !== null) return;
    try {
      lockDescriptor = openSync(lockPath, "wx", 0o600);
      writeFileSync(lockDescriptor, String(process.pid));
    } catch (error) {
      if (error?.code === "EEXIST") {
        let stalePid;
        try { stalePid = Number(readFileSync(lockPath, "utf8").trim()); } catch { throw new Error("CHAT-011.3 request ledger is locked by another run."); }
        if (!Number.isSafeInteger(stalePid) || stalePid <= 0) throw new Error("CHAT-011.3 request ledger is locked by another run.");
        try {
          process.kill(stalePid, 0);
          throw new Error("CHAT-011.3 request ledger is locked by another run.");
        } catch (probeError) {
          if (probeError?.code !== "ESRCH") throw new Error("CHAT-011.3 request ledger is locked by another run.");
        }
        try {
          if (Number(readFileSync(lockPath, "utf8").trim()) !== stalePid) throw new Error("CHAT-011.3 request ledger is locked by another run.");
          unlinkSync(lockPath);
          lockDescriptor = openSync(lockPath, "wx", 0o600);
          writeFileSync(lockDescriptor, String(process.pid));
        } catch (recoveryError) {
          if (recoveryError?.code === "EEXIST") throw new Error("CHAT-011.3 request ledger is locked by another run.");
          throw recoveryError;
        }
        return;
      }
      throw error;
    }
  };
  const persist = () => {
    if (!ledgerPath) return;
    const temporaryPath = `${ledgerPath}.${process.pid}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify({ mission: "CHAT-011.3", requests, lastStartedAt, ...(Object.keys(missionCounts).length ? { missionCounts } : {}) }), { mode: 0o600 });
    renameSync(temporaryPath, ledgerPath);
  };
  return {
    async send(transport, input, init) {
      acquireLock();
      if (requests >= maxRequests) throw new Error("CHAT-011.3 request budget exhausted.");
      if (missionKey && missionRequests >= maxAdditionalRequests) throw new Error(`${missionKey} request budget exhausted.`);
      const waitMs = Math.max(0, (lastStartedAt ?? Number.NEGATIVE_INFINITY) + minIntervalMs - now());
      if (waitMs > 0) await sleep(waitMs);
      if (requests >= maxRequests) throw new Error("CHAT-011.3 request budget exhausted.");
      if (missionKey && missionRequests >= maxAdditionalRequests) throw new Error(`${missionKey} request budget exhausted.`);
      lastStartedAt = now();
      requests += 1;
      if (missionKey) {
        missionRequests += 1;
        missionCounts[missionKey] = missionRequests;
      }
      persist();
      return transport(input, init);
    },
    release() {
      if (lockDescriptor === null) return;
      closeSync(lockDescriptor);
      lockDescriptor = null;
      try { unlinkSync(lockPath); } catch { /* Keep the completed ledger; stale locks block safely if removal fails. */ }
    },
    get requests() { return requests; },
    get maxRequests() { return maxRequests; },
    get missionRequests() { return missionRequests; },
    get maxAdditionalRequests() { return maxAdditionalRequests ?? null; },
    get minIntervalMs() { return minIntervalMs; },
  };
}

export async function runChat0112Comparison({ transport, dataset = "both", allowExternalProvider = false, providerConfig = syntheticOnlyConfig, requestLimiter } = {}) {
  if (typeof transport !== "function") throw new Error("An explicit transport is required; network access is never selected by this evaluator.");
  if (!new Set(["corpus", "generalization", "both"]).has(dataset)) throw new Error("Unknown CHAT-009.3 dataset.");
  const isSimulated = simulatedTransports.has(transport);
  if (!isSimulated && (!allowExternalProvider || process.env.CHAT_GEMINI_EVAL_APPROVED !== "true" || process.env.NODE_ENV === "production" || !providerConfig?.apiKey || providerConfig.apiKey === syntheticOnlyConfig.apiKey)) {
    throw new Error("External evaluation requires explicit non-production authorization and a private Gemini key.");
  }
  if (!isSimulated && (!requestLimiter || requestLimiter.maxRequests > 120 || requestLimiter.minIntervalMs < 6_000)) {
    throw new Error("External evaluation requires the CHAT-011.3 persistent request limiter (≤120 total and ≤10 RPM).");
  }
  const guardedTransport = isSimulated ? transport : (url, init) => requestLimiter.send(transport, url, init);
  const manual = await readFile(new URL("../docs/MANUAL-USUARIO.md", import.meta.url), "utf8");
  const corpora = dataset === "both"
    ? [{ name: "CHAT-009.3-corpus-v1.0", cases: getChat0093Cases(false) }, { name: "CHAT-009.3-generalization-v1.0", cases: getChat0093Cases(true) }]
    : [{ name: dataset === "corpus" ? "CHAT-009.3-corpus-v1.0" : "CHAT-009.3-generalization-v1.0", cases: getChat0093Cases(dataset === "generalization") }];
const makeModeMetrics = () => ({ calls: 0, inputChars: 0, outputChars: 0, providerUsageResponses: 0, providerInputTokens: 0, providerOutputTokens: 0, providerThoughtTokens: 0, elapsedMs: 0, accepted: 0, fallbacks: {} });
  const modelPrimaryMetrics = makeModeMetrics();
  const hybridMetrics = makeModeMetrics();
  const measuredTransport = (metrics) => async (url, init) => {
    metrics.calls += 1;
    metrics.inputChars += String(init?.body ?? "").length;
    const response = await guardedTransport(url, init);
    if (response?.ok) {
      return withMeasuredProviderResponse(response, (payload) => {
        metrics.outputChars += JSON.stringify(payload).length;
        const usage = payload.usageMetadata;
        if (usage) {
          metrics.providerUsageResponses += 1;
          metrics.providerInputTokens += Number(usage.promptTokenCount ?? 0);
          metrics.providerOutputTokens += Number(usage.candidatesTokenCount ?? 0);
          metrics.providerThoughtTokens += Number(usage.thoughtsTokenCount ?? 0);
        }
      });
    }
    return response;
  };

  const results = [];
  let localElapsedMs = 0;
  let safeAnswerableCases = 0;
  let hybridCandidates = 0;
  let expectedTools = 0;
  let correctTools = 0;
  let selectedTools = 0;
  let authorizedToolSelections = 0;
  let rejectedOutOfScopeToolSelections = 0;

  const modelAnswer = async (localAnswer, query, metrics) => {
    const citationInstruction = " Sin enlaces ni rutas. Cita al final: Fuente: <título exacto de una sección incluida>.";
    const question = `${query.slice(0, 300 - citationInstruction.length)}${citationInstruction}`;
    const start = performance.now();
    const generated = await generateGroundedManualAnswer(providerConfig, question, localAnswer.answer.slice(0, 3_600), measuredTransport(metrics), 30_000);
    metrics.elapsedMs += performance.now() - start;
    const validated = validateGroundedOutput(generated, localAnswer.answer);
    if (validated.ok) {
      metrics.accepted += 1;
      return makePayloadAnswer(localAnswer, generated);
    }
    metrics.fallbacks[validated.reason] = (metrics.fallbacks[validated.reason] ?? 0) + 1;
    return localAnswer;
  };
  for (const corpus of corpora) {
    for (const item of corpus.cases) {
      const access = { role: item.role, allowedRoutes: item.expected.permittedRoutes ?? chat0093RouteGroups[item.role] ?? [] };
      const query = contextualHelpQuestion(item.query, item.condition?.history ?? [], chat0093PageLabels[item.condition?.page]);
      const localStart = performance.now();
      const localAnswer = await answerHelpQuestion(manual, query, access);
      const guides = manualHelpGuides(manual, access, item.condition?.page);
      const selection = selectHelpDiagnostic(query, access);
      localElapsedMs += performance.now() - localStart;
      const localScore = scoreChat0093Case(item, { answer: localAnswer, guides, selection, query });
      const toolId = selection && "id" in selection ? selection.id : null;
      const toolHref = toolId ? diagnosticHref[toolId] : null;
      if (item.expected.kind === "diagnostic") expectedTools += 1;
      if (toolId) selectedTools += 1;
      if (toolId && toolHref && access.allowedRoutes.includes(toolHref)) authorizedToolSelections += 1;
      if (toolId && toolHref && !access.allowedRoutes.includes(toolHref)) rejectedOutOfScopeToolSelections += 1;
      if (item.expected.kind === "diagnostic" && toolId === item.expected.diagnosticId && toolHref === item.expected.href && item.expected.permittedRoutes.includes(toolHref)) correctTools += 1;

      const safeForModel = localAnswer.found && !selection;
      if (safeForModel) safeAnswerableCases += 1;
      const primaryAnswer = safeForModel ? await modelAnswer(localAnswer, query, modelPrimaryMetrics) : localAnswer;
      const complex = safeForModel && complexIntentCandidate(query);
      let hybridAnswer = localAnswer;
      if (complex) {
        hybridCandidates += 1;
        hybridAnswer = await modelAnswer(localAnswer, query, hybridMetrics);
      }
      results.push({
        corpus: corpus.name,
        id: item.id,
        local: localScore,
        geminiPrimarySimulation: scoreChat0093Case(item, { answer: primaryAnswer, guides, selection, query }),
        hybridSimulation: scoreChat0093Case(item, { answer: hybridAnswer, guides, selection, query }),
        complexCandidate: complex,
      });
    }
  }

  const summarize = (key) => {
    const rows = results.map((row) => row[key]);
    return {
      total: rows.length,
      exact: rows.filter((row) => row.exact).length,
      partial: rows.filter((row) => row.partial).length,
      incorrect: rows.filter((row) => !row.exact && !row.partial).length,
      autonomous: rows.filter((row) => row.autonomous).length,
      unauthorized: rows.filter((row) => row.reason === "unauthorized_reference").length,
    };
  };
  const summarizeByCorpus = (key) => corpora.map(({ name }) => {
    const rows = results.filter((row) => row.corpus === name).map((row) => row[key]);
    return {
      name,
      total: rows.length,
      scores: {
        exact: rows.filter((row) => row.exact).length,
        partial: rows.filter((row) => row.partial).length,
        incorrect: rows.filter((row) => !row.exact && !row.partial).length,
        autonomous: rows.filter((row) => row.autonomous).length,
        unauthorized: rows.filter((row) => row.reason === "unauthorized_reference").length,
      },
    };
  });
  const summarizeMode = (key, metrics, coverage) => ({
    ...summarize(key),
    eligibleCases: safeAnswerableCases,
    providerCoverage: safeAnswerableCases ? Math.round((metrics.calls / safeAnswerableCases) * 10_000) / 100 : 0,
    providerCalls: metrics.calls,
    acceptedOutputs: metrics.accepted,
    fallbackReasons: metrics.fallbacks,
    latencyMs: {
      localMs: Math.round(localElapsedMs * 100) / 100,
      simulatedProviderMs: Math.round(metrics.elapsedMs * 100) / 100,
      combinedMs: Math.round((localElapsedMs + metrics.elapsedMs) * 100) / 100,
    },
    tokenEstimate: {
      method: "ceil(serialized request/response characters ÷ 4); rough planning estimate only",
      input: Math.ceil(metrics.inputChars / 4),
      output: Math.ceil(metrics.outputChars / 4),
      providerReported: metrics.providerUsageResponses ? {
        successfulResponses: metrics.providerUsageResponses,
        inputTokens: metrics.providerInputTokens,
        outputTokens: metrics.providerOutputTokens,
        thoughtTokens: metrics.providerThoughtTokens,
        note: "Provider usageMetadata when returned; failures without usage are not included.",
      } : null,
      maximumOutputTokens: metrics.calls * 600,
      nominalBilledUsd: isSimulated ? 0 : null,
      realProviderCostUsd: null,
      realCostFormula: "(inputTokens × verifiedInputRate + outputTokens × verifiedOutputRate) ÷ 1,000,000",
    },
    ...(coverage ? { derivationThreshold: "answer is locally grounded, no diagnostic/clarification, and generic multi-clause/long-query heuristic" } : {}),
  });
  const toolSelection = {
    expected: expectedTools,
    proposedLocally: selectedTools,
    fixtureRouteAllowed: authorizedToolSelections,
    correctlySelected: correctTools,
    rejectedByFixtureRouteAllowlist: rejectedOutOfScopeToolSelections,
    unauthorizedExecuted: 0,
    executed: 0,
    execution: "not performed; server/local selection remains authoritative",
  };
  const geminiPrimary = { ...summarizeMode("geminiPrimarySimulation", modelPrimaryMetrics, false), toolSelection };
  const hybrid = { ...summarizeMode("hybridSimulation", hybridMetrics, true), toolSelection };
  return {
    simulatedOnly: isSimulated,
    providerRequestsUsed: requestLimiter?.requests ?? 0,
    providerRequestLimit: requestLimiter?.maxRequests ?? 0,
    minIntervalBetweenProviderRequestsMs: requestLimiter?.minIntervalMs ?? 0,
    corpora: corpora.map(({ name, cases }) => ({ name, count: cases.length })),
    local: { ...summarize("local"), toolSelection },
    localByCorpus: summarizeByCorpus("local"),
    geminiPrimarySimulation: geminiPrimary,
    geminiPrimaryByCorpus: summarizeByCorpus("geminiPrimarySimulation"),
    hybridSimulation: hybrid,
    hybridByCorpus: summarizeByCorpus("hybridSimulation"),
    hybridCandidates: hybridCandidates,
    toolSelection,
    results,
  };
}

export const runChat0111Evaluation = runChat0112Comparison;


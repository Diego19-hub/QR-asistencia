import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { geminiConfig } from "../src/lib/help/manual-assistant.ts";
import { createGeminiEvalRequestLimiter } from "./chat-0111-hybrid-evaluate.mjs";
import { runChat0114IntentEvaluation } from "./chat-0114-intent-evaluate.mjs";
import { chat0093RouteGroups } from "./chat-0093-evaluate.mjs";

if (process.env.CHAT_GEMINI_EVAL_APPROVED !== "true") throw new Error("Set CHAT_GEMINI_EVAL_APPROVED=true only for the owner-authorized isolated synthetic evaluation.");
if (process.env.CHAT_GEMINI_FREE_TIER_CONFIRMED !== "true") throw new Error("Confirm the active key project is Free, billing is disabled, and quota is available before running.");
if (process.env.NODE_ENV === "production") throw new Error("CHAT-011.4 cannot run in production.");

const providerConfig = geminiConfig(process.env);
if (!providerConfig) throw new Error("A private GEMINI_API_KEY must already be present in this terminal environment.");
providerConfig.model = "gemini-3.5-flash-lite";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/chat-0114-intents-v1.json", import.meta.url), "utf8"));
const outputDirectory = process.env.CHAT_GEMINI_0114_OUTPUT_DIR || join(tmpdir(), "qr-chat-0114");
const ledgerPath = join(tmpdir(), "qr-chat-0113-request-budget.json");
const requestLimiter = createGeminiEvalRequestLimiter({
  maxRequests: 120,
  maxAdditionalRequests: 20,
  missionKey: "CHAT-011.4",
  minIntervalMs: 6_000,
  ledgerPath,
});
const runnerStarted = performance.now();

async function guardedSyntheticTransport(input, init = {}) {
  const expectedUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
  if (String(input) !== expectedUrl || init.method !== "POST") throw new Error("Unexpected Gemini target or method; request blocked.");
  const body = JSON.parse(String(init.body ?? "{}"));
  const text = body.contents?.[0]?.parts?.map((part) => part.text ?? "").join(" ") ?? "";
  if (body.generationConfig?.maxOutputTokens !== 320
    || body.generationConfig?.responseMimeType !== "application/json"
    || !body.generationConfig?.responseJsonSchema
    || body.tools || body.cachedContent
    || /expected|company_id|employee_id|attendance_events|GEMINI_API_KEY|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu.test(text)) {
    throw new Error("Request did not match the synthetic, structured, no-tools payload policy; request blocked.");
  }
  const allowedQueries = new Set(fixture.cases.map((item) => item.query));
  if (![...allowedQueries].some((query) => text.includes(query))) throw new Error("Query is not in the frozen synthetic corpus; request blocked.");
  return fetch(expectedUrl, init);
}

const manual = readFileSync(new URL("../docs/MANUAL-USUARIO.md", import.meta.url), "utf8");
const resultsPath = join(outputDirectory, "chat-0114-results.json");
const summaryPath = join(outputDirectory, "chat-0114-summary.json");
let summary;
try {
  summary = await runChat0114IntentEvaluation({
    manual,
    dataset: fixture,
    accessByRole: chat0093RouteGroups,
    apiKey: providerConfig.apiKey,
    transport: guardedSyntheticTransport,
    requestLimiter,
    resultsPath,
    summaryPath,
  });
} finally {
  requestLimiter.release();
}

console.log(JSON.stringify({
  task: "CHAT-011.4",
  status: summary.stoppedOnFatalProviderError ? "stopped_on_provider_error" : summary.completedCases === 20 ? "complete" : "partial",
  resultsPath,
  summaryPath,
  requestsThisTask: summary.provider.requestsAttemptedThisTask,
  remainingTaskRequests: summary.provider.taskAttemptsRemaining,
  remainingLedgerRequests: summary.provider.ledgerAttemptsRemaining,
  elapsedMs: Math.round((performance.now() - runnerStarted) * 100) / 100,
}, null, 2));
if (summary.stoppedOnFatalProviderError) process.exitCode = 1;

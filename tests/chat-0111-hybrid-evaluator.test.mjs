import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chat0093Corpus } from "./fixtures/chat-0093-corpus.mjs";
import { chat0093Generalization } from "./fixtures/chat-0093-generalization.mjs";
import { createGeminiEvalRequestLimiter, createSimulatedGeminiTransport, runChat0112Comparison, withMeasuredProviderResponse } from "./chat-0111-hybrid-evaluate.mjs";
import { generateGroundedManualAnswer } from "../src/lib/help/manual-assistant.ts";

test("CHAT-011.2 compares the frozen 100-case corpus and separate generalization set without network", async () => {
  assert.equal(chat0093Corpus.length, 100);
  assert.equal(chat0093Generalization.length, 20);
  let requests = 0;
  let requestHadOnlySyntheticQuestionAndManual = true;
  const transport = createSimulatedGeminiTransport({ onRequest: ({ url, request, headers }) => {
    requests += 1;
    assert.match(url, /^https:\/\/generativelanguage\.googleapis\.com\//u);
    assert.equal(headers["x-goog-api-key"], "synthetic-only-never-a-real-key");
    const payloadText = JSON.stringify(request);
    requestHadOnlySyntheticQuestionAndManual &&= !/company_id|employee_id|tenant|membership|diagnostic result|tool result/iu.test(payloadText);
    assert.ok(request.contents?.[0]?.parts?.[0]?.text.includes("Fragmentos relevantes del manual:"));
  } });
  const result = await runChat0112Comparison({ transport });
  assert.equal(result.simulatedOnly, true);
  assert.deepEqual(result.corpora.map((corpus) => corpus.count), [100, 20]);
  assert.equal(result.geminiPrimarySimulation.providerCalls + result.hybridSimulation.providerCalls, requests);
  assert.ok(result.geminiPrimarySimulation.providerCalls > result.hybridCandidates);
  assert.ok(result.hybridCandidates > 1);
  assert.equal(requestHadOnlySyntheticQuestionAndManual, true);
  assert.equal(result.geminiPrimarySimulation.tokenEstimate.nominalBilledUsd, 0);
  assert.equal(result.geminiPrimarySimulation.tokenEstimate.realProviderCostUsd, null);
  assert.equal(result.geminiPrimarySimulation.toolSelection.unauthorizedExecuted, 0);
  assert.equal(result.geminiPrimarySimulation.toolSelection.executed, 0);
  assert.deepEqual(result.geminiPrimarySimulation.toolSelection, result.hybridSimulation.toolSelection);
  assert.equal(result.geminiPrimarySimulation.toolSelection.execution, "not performed; server/local selection remains authoritative");
  assert.equal(result.local.exact, result.geminiPrimarySimulation.exact);
  assert.equal(result.local.exact, result.hybridSimulation.exact);
  assert.equal(result.local.total, 120);
});

test("invalid citations and insufficient model context preserve the local answer", async () => {
  const invalidCitation = await runChat0112Comparison({
    dataset: "corpus",
    transport: createSimulatedGeminiTransport({ mode: "bad-citation" }),
  });
  assert.ok(invalidCitation.geminiPrimarySimulation.fallbackReasons.missing_or_unknown_source > 0);
  assert.ok(invalidCitation.hybridSimulation.exact >= invalidCitation.local.exact);
  assert.equal(invalidCitation.hybridSimulation.unauthorized, 0);

  const insufficient = await runChat0112Comparison({
    dataset: "corpus",
    transport: createSimulatedGeminiTransport({ mode: "insufficient" }),
  });
  assert.ok(insufficient.geminiPrimarySimulation.fallbackReasons.empty_or_unsafe_output > 0);
  assert.equal(insufficient.hybridSimulation.unauthorized, 0);

  const unsafeLink = await runChat0112Comparison({
    dataset: "corpus",
    transport: createSimulatedGeminiTransport({ mode: "unsafe-link" }),
  });
  assert.ok(unsafeLink.geminiPrimarySimulation.fallbackReasons.empty_or_unsafe_output > 0);
  assert.equal(unsafeLink.hybridSimulation.unauthorized, 0);
});

test("evaluator refuses to run unless an explicit transport is supplied", async () => {
  await assert.rejects(runChat0112Comparison(), /explicit transport is required/u);
});

test("external transport is blocked without the explicit non-production gate before sending", async () => {
  const previousApproval = process.env.CHAT_GEMINI_EVAL_APPROVED;
  const previousNodeEnv = process.env.NODE_ENV;
  delete process.env.CHAT_GEMINI_EVAL_APPROVED;
  process.env.NODE_ENV = "test";
  let sends = 0;
  try {
    await assert.rejects(runChat0112Comparison({
      transport: async () => { sends += 1; throw new Error("must not be called"); },
      allowExternalProvider: true,
      providerConfig: { apiKey: "private-test-value", model: "gemini-2.5-flash" },
    }), /explicit non-production authorization/u);
    assert.equal(sends, 0);
  } finally {
    if (previousApproval === undefined) delete process.env.CHAT_GEMINI_EVAL_APPROVED;
    else process.env.CHAT_GEMINI_EVAL_APPROVED = previousApproval;
    if (previousNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previousNodeEnv;
  }
});

test("real-run limiter spaces calls at 10 RPM and caps total attempts including failures", async () => {
  let clock = 0;
  const starts = [];
  const limiter = createGeminiEvalRequestLimiter({
    maxRequests: 2,
    minIntervalMs: 6_000,
    now: () => clock,
    sleep: async (ms) => { clock += ms; },
  });
  const transport = async () => { starts.push(clock); throw new Error("synthetic transport failure"); };
  await assert.rejects(limiter.send(transport, "synthetic", {}), /synthetic transport failure/u);
  await assert.rejects(limiter.send(transport, "synthetic", {}), /synthetic transport failure/u);
  await assert.rejects(limiter.send(transport, "synthetic", {}), /request budget exhausted/u);
  assert.deepEqual(starts, [0, 6_000]);
  assert.equal(limiter.requests, 2);
});

test("persistent budget counts failed attempts across runner restarts", async () => {
  const directory = mkdtempSync(join(tmpdir(), "chat0113-budget-"));
  const ledgerPath = join(directory, "requests.json");
  try {
    const first = createGeminiEvalRequestLimiter({ maxRequests: 2, minIntervalMs: 6_000, ledgerPath, now: () => 0, sleep: async () => {} });
    await assert.rejects(first.send(async () => { throw new Error("request failed"); }, "synthetic", {}), /request failed/u);
    first.release();
    let resumedClock = 1_000;
    const resumedStarts = [];
    const resumed = createGeminiEvalRequestLimiter({ maxRequests: 2, minIntervalMs: 6_000, ledgerPath, now: () => resumedClock, sleep: async (ms) => { resumedClock += ms; } });
    assert.equal(resumed.requests, 1);
    await resumed.send(async () => { resumedStarts.push(resumedClock); return { ok: true }; }, "synthetic", {});
    assert.deepEqual(resumedStarts, [6_000]);
    resumed.release();
    const exhausted = createGeminiEvalRequestLimiter({ maxRequests: 2, minIntervalMs: 6_000, ledgerPath, now: () => 12_000, sleep: async () => {} });
    assert.equal(exhausted.requests, 2);
    await assert.rejects(exhausted.send(async () => ({ ok: true }), "synthetic", {}), /budget exhausted/u);
    exhausted.release();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("measured native responses preserve HTTP metadata instead of logging undefined", async () => {
  const nativeResponse = new Response(JSON.stringify({ usageMetadata: { promptTokenCount: 5 } }), { status: 200 });
  let usage = null;
  const measured = withMeasuredProviderResponse(nativeResponse, (payload) => { usage = payload.usageMetadata; });
  assert.equal(measured.ok, true);
  assert.equal(measured.status, 200);
  await measured.json();
  assert.deepEqual(usage, { promptTokenCount: 5 });
});

test("Gemini HTTP failures log only sanitized status, category and message", async () => {
  const logged = [];
  const originalError = console.error;
  console.error = (...args) => logged.push(args);
  try {
    const result = await generateGroundedManualAnswer(
      { apiKey: "secret-test-key", model: "gemini-3.5-flash-lite" },
      "synthetic question",
      "synthetic context",
      async () => new Response(JSON.stringify({ error: { message: "secret-test-key should never be logged" } }), { status: 403 }),
    );
    assert.equal(result, null);
  } finally {
    console.error = originalError;
  }
  const serialized = JSON.stringify(logged);
  assert.doesNotMatch(serialized, /secret-test-key/u);
  assert.match(serialized, /403/u);
  assert.match(serialized, /authentication_or_permission/u);
  assert.match(serialized, /rechazó la autenticación/u);
});

test("stale evaluation lock is recovered without changing the persistent attempt count", async () => {
  const directory = mkdtempSync(join(tmpdir(), "chat0113-stale-lock-"));
  const ledgerPath = join(directory, "requests.json");
  try {
    writeFileSync(ledgerPath, JSON.stringify({ mission: "CHAT-011.3", requests: 18, lastStartedAt: Date.now() - 6_000 }));
    writeFileSync(`${ledgerPath}.lock`, "2147483647");
    const limiter = createGeminiEvalRequestLimiter({ ledgerPath, sleep: async () => {} });
    assert.equal(limiter.requests, 18);
    await limiter.send(async () => ({ ok: true }), "synthetic", {});
    assert.equal(limiter.requests, 19);
    limiter.release();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

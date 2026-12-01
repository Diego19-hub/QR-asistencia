import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { chat0093RouteGroups } from "./chat-0093-evaluate.mjs";
import { createGeminiEvalRequestLimiter } from "./chat-0111-hybrid-evaluate.mjs";
import { CHAT0114_ENTITIES, CHAT0114_INTENTS, CHAT0114_TOOLS, parseProposal, runChat0114IntentEvaluation } from "./chat-0114-intent-evaluate.mjs";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/chat-0114-intents-v1.json", import.meta.url), "utf8"));
const manual = readFileSync(new URL("../docs/MANUAL-USUARIO.md", import.meta.url), "utf8");

test("CHAT-011.4 freezes 10 known errors and 10 unseen synthetic queries with valid expected enums", () => {
  assert.equal(fixture.cases.length, 20);
  assert.equal(fixture.cases.filter((item) => item.group === "known_error").length, 10);
  assert.equal(fixture.cases.filter((item) => item.group === "new").length, 10);
  for (const item of fixture.cases) {
    assert.ok(CHAT0114_INTENTS.includes(item.expected.intent), item.id);
    assert.ok(CHAT0114_ENTITIES.includes(item.expected.entity), item.id);
    assert.ok(typeof item.expected.section === "string", item.id);
    assert.ok(CHAT0114_TOOLS.includes(item.expected.tool), item.id);
    assert.notEqual(item.expected.section !== "none" && item.expected.tool !== "none", true, item.id);
  }
});

test("proposal parser rejects extra fields, invalid catalog values and conflicting proposal types", () => {
  assert.equal(parseProposal(JSON.stringify({ intent: "diagnose", entity: "attendance", section: "none", tool: "attendance" })).ok, true);
  assert.equal(parseProposal(JSON.stringify({ intent: "diagnose", entity: "attendance", section: "none", tool: "sql" })).ok, false);
  assert.equal(parseProposal(JSON.stringify({ intent: "diagnose", entity: "attendance", section: "Asistencias", tool: "attendance" })).reason, "section_tool_conflict");
  assert.equal(parseProposal(JSON.stringify({ intent: "diagnose", entity: "attendance", section: "none", tool: "attendance", action: "execute" })).reason, "invalid_shape");
});

test("integrated evaluator validates proposals locally, uses authorized services, and persists each synthetic result", async () => {
  const directory = mkdtempSync(join(tmpdir(), "chat0114-results-"));
  const resultsPath = join(directory, "results.json");
  const summaryPath = join(directory, "summary.json");
  let requests = 0;
  try {
    const limiter = {
      maxRequests: 120,
      maxAdditionalRequests: 20,
      missionRequests: 0,
      requests: 0,
      async send(transport, url, init) {
        this.missionRequests += 1;
        this.requests += 1;
        requests += 1;
        const body = JSON.parse(init.body);
        assert.equal(body.generationConfig.responseMimeType, "application/json");
        assert.equal(body.generationConfig.maxOutputTokens, 320);
        assert.ok(body.generationConfig.responseJsonSchema);
        assert.equal(body.tools, undefined);
        assert.doesNotMatch(JSON.stringify(body), /requiredEvidence|expected|tool result|diagnostic result/iu);
        const text = body.contents[0].parts[0].text;
        const item = fixture.cases.find((candidate) => text.includes(candidate.query));
        assert.ok(item);
        const proposal = item.id === "N05"
          ? { intent: "diagnose", entity: "access", section: "none", tool: "permissions" }
          : item.expected;
        return transport(url, init, proposal);
      },
    };
    const transport = async (url, init, proposal) => {
      assert.match(url, /gemini-3\.5-flash-lite:generateContent$/u);
      assert.equal(init.method, "POST");
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(proposal) }] } }],
        usageMetadata: { promptTokenCount: 20, candidatesTokenCount: 8 },
      }), { status: 200 });
    };
    const summary = await runChat0114IntentEvaluation({
      manual,
      dataset: fixture,
      accessByRole: chat0093RouteGroups,
      apiKey: "test-only-gemini-api-key",
      transport,
      requestLimiter: limiter,
      resultsPath,
      summaryPath,
    });
    const saved = JSON.parse(readFileSync(resultsPath, "utf8"));
    const persistedSummary = JSON.parse(readFileSync(summaryPath, "utf8"));
    const blocked = saved.results.find((item) => item.id === "N05");
    assert.equal(requests, 20);
    assert.equal(saved.results.length, 20);
    assert.equal(summary.provider.requestsAttemptedThisTask, 20);
    assert.equal(persistedSummary.completedCases, 20);
    assert.equal(blocked.proposalRejected, true);
    assert.match(blocked.proposalValidationReason, /not_selected_by_local_service_or_not_authorized/u);
    assert.equal(blocked.diagnosticSimulation?.executed, false);
    assert.equal(summary.provider.localFallbacks >= 1, true);
    assert.equal(statSync(resultsPath).mode & 0o077, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("CHAT-011.4 sends private API-key authentication and stores only sanitized provider error fields", async () => {
  const directory = mkdtempSync(join(tmpdir(), "chat0114-provider-error-"));
  const resultsPath = join(directory, "results.json");
  const summaryPath = join(directory, "summary.json");
  const testKey = "test-only-gemini-api-key";
  let requestInit;
  const limiter = {
    maxRequests: 120,
    maxAdditionalRequests: 20,
    missionRequests: 0,
    requests: 0,
    async send(transport, url, init) {
      this.missionRequests += 1;
      this.requests += 1;
      requestInit = init;
      return transport(url, init);
    },
  };
  try {
    await runChat0114IntentEvaluation({
      manual,
      dataset: fixture,
      accessByRole: chat0093RouteGroups,
      apiKey: testKey,
      transport: async () => new Response(JSON.stringify({ error: {
        code: 403,
        status: "PERMISSION_DENIED",
        message: `API key not valid: ${testKey}; see https://example.test/${testKey}`,
        details: [{ reason: "API_KEY_INVALID" }],
      } }), { status: 403 }),
      requestLimiter: limiter,
      resultsPath,
      summaryPath,
    });
    const saved = JSON.parse(readFileSync(resultsPath, "utf8"));
    const row = saved.results[0];
    assert.equal(requestInit.headers["x-goog-api-key"], testKey);
    assert.equal(saved.results.length, 1, "fatal provider error stops the evaluation after one request");
    assert.equal(row.error.category, "authentication_or_permission");
    assert.equal(row.error.providerStatus, "PERMISSION_DENIED");
    assert.equal(row.error.providerReason, "API_KEY_INVALID");
    assert.doesNotMatch(JSON.stringify(saved), new RegExp(testKey, "u"));
    assert.doesNotMatch(JSON.stringify(saved), /https?:\/\//u);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test("CHAT-011.4 persistent cap counts failed attempts and resumes without resetting the shared ledger", async () => {
  const directory = mkdtempSync(join(tmpdir(), "chat0114-budget-"));
  const ledgerPath = join(directory, "ledger.json");
  try {
    let limiter = createGeminiEvalRequestLimiter({ maxRequests: 120, maxAdditionalRequests: 20, missionKey: "CHAT-011.4", ledgerPath, minIntervalMs: 0 });
    for (let i = 0; i < 20; i += 1) {
      if (i === 0) await assert.rejects(limiter.send(async () => { throw new Error("synthetic network failure"); }, "synthetic", {}));
      else await limiter.send(async () => ({ ok: true }), "synthetic", {});
    }
    assert.equal(limiter.requests, 20);
    assert.equal(limiter.missionRequests, 20);
    limiter.release();
    limiter = createGeminiEvalRequestLimiter({ maxRequests: 120, maxAdditionalRequests: 20, missionKey: "CHAT-011.4", ledgerPath, minIntervalMs: 0 });
    assert.equal(limiter.requests, 20);
    assert.equal(limiter.missionRequests, 20);
    await assert.rejects(limiter.send(async () => ({ ok: true }), "synthetic", {}), /CHAT-011\.4 request budget exhausted/u);
    limiter.release();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { geminiConfig, generateGroundedManualAnswer } from "../src/lib/help/manual-assistant.ts";
import { createGeminiEvalRequestLimiter, runChat0112Comparison } from "./chat-0111-hybrid-evaluate.mjs";

if (process.env.CHAT_GEMINI_EVAL_APPROVED !== "true") {
  throw new Error("Set CHAT_GEMINI_EVAL_APPROVED=true only after PRIV-009 and owner authorization are documented.");
}
if (process.env.CHAT_GEMINI_FREE_TIER_CONFIRMED !== "true") {
  throw new Error("Confirm the active project's Free tier and zero billing exposure in AI Studio before evaluation.");
}
if (process.env.NODE_ENV === "production") throw new Error("The isolated Gemini evaluation cannot run in production.");

const providerConfig = geminiConfig(process.env);
if (!providerConfig) throw new Error("A valid private GEMINI_API_KEY is required.");
providerConfig.model = "gemini-3.5-flash-lite";

async function reviewedSyntheticTransport(input, init = {}) {
  const expectedUrl = "https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent";
  if (String(input) !== expectedUrl || init.method !== "POST") throw new Error("Unexpected provider target or method; request blocked.");
  const payload = JSON.parse(String(init.body ?? "{}"));
  if (payload.generationConfig?.maxOutputTokens !== 600 || payload.tools || payload.cachedContent) {
    throw new Error("Request does not match the authorized text-only token/tool scope; request blocked.");
  }
  const contents = payload.contents?.[0]?.parts?.map((part) => part.text ?? "").join(" ") ?? "";
  if (!contents.includes("Pregunta redactada:") || !contents.includes("Fragmentos relevantes del manual:")
    || /company_id|employee_id|attendance_events|GEMINI_API_KEY|[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/iu.test(contents)) {
    throw new Error("Request contains an unexpected field or sensitive pattern; request blocked.");
  }
  return fetch(expectedUrl, init);
}

const requestLimiter = createGeminiEvalRequestLimiter({ ledgerPath: join(tmpdir(), "qr-chat-0113-request-budget.json") });
let result;
try {
  if (process.env.CHAT_GEMINI_PREFLIGHT_ONLY === "true") {
    let httpStatus = null;
    let usageMetadata = null;
    const startedAt = performance.now();
    const answer = await generateGroundedManualAnswer(
      providerConfig,
      "¿Cómo inicio sesión en QR-asistencia?",
      "Sección: Prueba sintética\nPara esta comprobación, responde que el canal de prueba está disponible.",
      async (url, init) => {
        const response = await requestLimiter.send(reviewedSyntheticTransport, url, init);
        httpStatus = response.status;
        if (response.ok) {
          try { usageMetadata = (await response.clone().json()).usageMetadata ?? null; } catch { /* Usage metadata is optional. */ }
        }
        return response;
      },
      30_000,
    );
    result = {
      mode: "single-synthetic-preflight",
      model: providerConfig.model,
      httpStatus,
      requestAttempts: requestLimiter.requests,
      elapsedMs: Math.round((performance.now() - startedAt) * 100) / 100,
      responseReceived: typeof answer === "string",
      responseCategory: answer === null ? "fallback_or_error" : answer === "insufficient" ? "insufficient_context" : "text_received",
      usageMetadata,
      outputContentOmitted: true,
    };
    console.log(JSON.stringify(result, null, 2));
    if (httpStatus !== 200 || answer === null) process.exitCode = 1;
  } else {
    result = await runChat0112Comparison({
      transport: reviewedSyntheticTransport,
      dataset: "both",
      allowExternalProvider: true,
      providerConfig,
      requestLimiter,
    });
    console.log(JSON.stringify(result, null, 2));
  }
} finally {
  requestLimiter.release();
}

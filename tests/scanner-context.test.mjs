import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import test from "node:test";
import ts from "typescript";

const helperPath = fileURLToPath(new URL("../src/lib/http/request-origin.ts", import.meta.url));
const helperSource = readFileSync(helperPath, "utf8");
const helperJs = ts.transpileModule(helperSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const require = createRequire(import.meta.url);
const cjsModule = { exports: {} };
new Function("require", "module", "exports", helperJs)(require, cjsModule, cjsModule.exports);
const { isAllowedRequestOrigin, isCurrentContextRequest } = cjsModule.exports;

const scannerRpcErrorSource = readFileSync(new URL("../src/lib/scanner/scanner-rpc-error.ts", import.meta.url), "utf8");
const scannerRpcErrorJs = ts.transpileModule(scannerRpcErrorSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const scannerRpcErrorModule = { exports: {} };
new Function("require", "module", "exports", scannerRpcErrorJs)(require, scannerRpcErrorModule, scannerRpcErrorModule.exports);
const { classifyScannerRpcFailure, scannerRpcErrorResponse } = scannerRpcErrorModule.exports;

function preserveOriginEnv(callback) {
  const previous = {
    appBaseUrl: process.env.APP_BASE_URL,
    nodeEnv: process.env.NODE_ENV,
    devOrigin: process.env.NEXT_ALLOWED_DEV_ORIGIN,
  };
  try {
    callback();
  } finally {
    if (previous.appBaseUrl === undefined) delete process.env.APP_BASE_URL;
    else process.env.APP_BASE_URL = previous.appBaseUrl;
    if (previous.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous.nodeEnv;
    if (previous.devOrigin === undefined) delete process.env.NEXT_ALLOWED_DEV_ORIGIN;
    else process.env.NEXT_ALLOWED_DEV_ORIGIN = previous.devOrigin;
  }
}

test("allows same-origin requests in development", () => preserveOriginEnv(() => {
  delete process.env.APP_BASE_URL;
  process.env.NODE_ENV = "development";
  const request = new Request("https://scanner.example/api/supervisor/scanner/context", {
    method: "POST",
    headers: { origin: "https://scanner.example" },
  });

  assert.equal(isAllowedRequestOrigin(request), true);
}));

test("allows the exact APP_BASE_URL HTTPS origin when Dokploy request.url is internal HTTP", () => preserveOriginEnv(() => {
  process.env.APP_BASE_URL = "https://asistencia-test.duob.tech";
  process.env.NODE_ENV = "production";
  process.env.NEXT_ALLOWED_DEV_ORIGIN = "attacker.example";
  const request = new Request("http://0.0.0.0:3000/api/supervisor/scanner/context", {
    method: "POST",
    headers: { origin: "https://asistencia-test.duob.tech" },
  });

  assert.equal(isAllowedRequestOrigin(request), true);
}));

test("production rejects internal, external, lookalike, malformed, and insecure origins", () => preserveOriginEnv(() => {
  process.env.APP_BASE_URL = "https://asistencia-test.duob.tech";
  process.env.NODE_ENV = "production";
  process.env.NEXT_ALLOWED_DEV_ORIGIN = "grateful-upgrade-lakes-empty.trycloudflare.com";
  const origins = [
    "http://0.0.0.0:3000",
    "https://attacker.example",
    "https://asistencia-test.duob.tech.attacker.example",
    "http://asistencia-test.duob.tech",
    "null",
    "https://asistencia-test.duob.tech/",
  ];
  for (const origin of origins) {
    const request = new Request("http://0.0.0.0:3000/api/supervisor/device-requests", {
      method: "POST",
      headers: { origin },
    });
    assert.equal(isAllowedRequestOrigin(request), false, `must reject ${origin}`);
  }
  const forwardedHeaderSpoof = new Request("http://0.0.0.0:3000/api/supervisor/scanner/context", {
    method: "POST",
    headers: {
      origin: "https://attacker.example",
      "x-forwarded-host": "asistencia-test.duob.tech",
      "x-forwarded-proto": "https",
    },
  });
  assert.equal(isAllowedRequestOrigin(forwardedHeaderSpoof), false);
}));

test("NEXT_ALLOWED_DEV_ORIGIN is exact HTTPS-only and ignored in production", () => preserveOriginEnv(() => {
  process.env.NODE_ENV = "development";
  process.env.APP_BASE_URL = "http://localhost:3000";
  process.env.NEXT_ALLOWED_DEV_ORIGIN = "grateful-upgrade-lakes-empty.trycloudflare.com";
  const tunnel = new Request("http://localhost:3000/api/supervisor/scanner/context", {
    method: "POST",
    headers: { origin: "https://grateful-upgrade-lakes-empty.trycloudflare.com" },
  });
  const insecureTunnel = new Request("http://localhost:3000/api/supervisor/scanner/context", {
    method: "POST",
    headers: { origin: "http://grateful-upgrade-lakes-empty.trycloudflare.com" },
  });
  const lookalike = new Request("http://localhost:3000/api/supervisor/scanner/context", {
    method: "POST",
    headers: { origin: "https://grateful-upgrade-lakes-empty.trycloudflare.com.attacker.example" },
  });
  assert.equal(isAllowedRequestOrigin(tunnel), true);
  assert.equal(isAllowedRequestOrigin(insecureTunnel), false);
  assert.equal(isAllowedRequestOrigin(lookalike), false);

  process.env.NODE_ENV = "production";
  assert.equal(isAllowedRequestOrigin(tunnel), false);
}));

test("both supervisor POST routes enforce the shared origin guard before processing", () => {
  const contextRoute = readFileSync(new URL("../src/app/api/supervisor/scanner/context/route.ts", import.meta.url), "utf8");
  const deviceRequestRoute = readFileSync(new URL("../src/app/api/supervisor/device-requests/route.ts", import.meta.url), "utf8");
  const guard = "if (!isAllowedRequestOrigin(request))";
  assert.ok(contextRoute.indexOf(guard) >= 0 && contextRoute.indexOf(guard) < contextRoute.indexOf("scannerContext(request, true)"));
  assert.ok(deviceRequestRoute.indexOf(guard) >= 0 && deviceRequestRoute.indexOf(guard) < deviceRequestRoute.indexOf("createClient()"));
});

test("does not commit an aborted or superseded context response", () => {
  const controller = new AbortController();

  assert.equal(isCurrentContextRequest(2, 2, controller.signal), true);
  assert.equal(isCurrentContextRequest(1, 2, controller.signal), false);
  controller.abort();
  assert.equal(isCurrentContextRequest(2, 2, controller.signal), false);
});

test("classifies missing scanner RPC signatures as a permanent schema mismatch", () => {
  for (const code of ["PGRST202", "PGRST203", "42883"]) {
    assert.equal(classifyScannerRpcFailure({ code }), "schema_unavailable");
  }
  assert.equal(classifyScannerRpcFailure({ code: "42501" }), "authorization");
  assert.equal(classifyScannerRpcFailure({ code: "08006" }), "temporary");
  assert.equal(classifyScannerRpcFailure(new Error("connection lost")), "temporary");
});

test("maps missing RPC, permission and transient database failures to sanitized API responses", () => {
  assert.deepEqual(scannerRpcErrorResponse({ code: "PGRST202" }, "fallback"), {
    code: "scanner_schema_not_ready",
    message: "La base de datos aún requiere una actualización para habilitar el escáner. Contacta al administrador.",
    status: 503,
  });
  assert.deepEqual(scannerRpcErrorResponse({ code: "42501" }, "fallback", "revoked"), {
    code: "supervisor_forbidden", message: "revoked", status: 403,
  });
  assert.deepEqual(scannerRpcErrorResponse({ code: "08006", message: "private database detail" }, "safe fallback"), {
    code: "scanner_context_failed", message: "safe fallback", status: 503,
  });
});


const repeatedQrGuardSource = readFileSync(new URL("../src/lib/scanner/repeated-qr-guard.ts", import.meta.url), "utf8");
const repeatedQrGuardJs = ts.transpileModule(repeatedQrGuardSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const repeatedQrGuardModule = { exports: {} };
new Function("require", "module", "exports", repeatedQrGuardJs)(require, repeatedQrGuardModule, repeatedQrGuardModule.exports);
const { authorizeManualQrRearm, consumeQrScan, createRepeatedQrGuard, recordQrMovement, shouldIgnoreQrToken } = repeatedQrGuardModule.exports;

const contextOperationGuardSource = readFileSync(new URL("../src/lib/scanner/context-operation-guard.ts", import.meta.url), "utf8");
const contextOperationGuardJs = ts.transpileModule(contextOperationGuardSource, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;
const contextOperationGuardModule = { exports: {} };
new Function("require", "module", "exports", contextOperationGuardJs)(require, contextOperationGuardModule, contextOperationGuardModule.exports);
const { captureScannerOperation, createScannerOperationGuard, isCurrentScannerOperation, updateScannerContext } = contextOperationGuardModule.exports;

test("blocks the last registered QR across repeated reads and missed decodes", () => {
  const guard = createRepeatedQrGuard();
  recordQrMovement("qr-a", guard);

  assert.equal(shouldIgnoreQrToken("qr-a", guard), true);
  // A missed or blurred frame does not call consumeQrScan and cannot change the guard.
  assert.equal(shouldIgnoreQrToken("qr-a", guard), true);
});

test("accepts a different QR immediately while the last registered QR remains blocked", () => {
  const guard = createRepeatedQrGuard();
  recordQrMovement("qr-a", guard);

  assert.equal(shouldIgnoreQrToken("qr-b", guard), false);
  consumeQrScan("qr-b", guard);
  recordQrMovement("qr-b", guard);
  assert.equal(shouldIgnoreQrToken("qr-b", guard), true);
  assert.equal(shouldIgnoreQrToken("qr-a", guard), false);
});

test("manual camera pause and reopen authorizes one repeat of the last QR", () => {
  const guard = createRepeatedQrGuard();
  recordQrMovement("qr-a", guard);
  authorizeManualQrRearm(guard);

  assert.equal(shouldIgnoreQrToken("qr-a", guard), false);
  consumeQrScan("qr-a", guard);
  assert.equal(shouldIgnoreQrToken("qr-a", guard), true);
  recordQrMovement("qr-a", guard);
  assert.equal(shouldIgnoreQrToken("qr-a", guard), true);
});

test("scanner uses manual pause to authorize rescan and has no absence-based QR unlock", () => {
  const scanner = readFileSync(new URL("../src/components/scanner/mobile-scanner.tsx", import.meta.url), "utf8");
  assert.match(scanner, /recordQrMovement\(qrToken, repeatedQrGuardRef\.current\)/);
  assert.match(scanner, /shouldIgnoreQrToken\(value, repeatedQrGuardRef\.current\)/);
  assert.match(scanner, /function pauseCameraManually\(\)[\s\S]*?authorizeManualQrRearm/);
  assert.match(scanner, /cameraActive \? pauseCameraManually\(\) : void startCamera\(\)/);
  assert.doesNotMatch(scanner, /NotFoundException|QR_ABSENCE_CONFIRMATION_MS/);
  assert.match(scanner, /Volver al escáner ahora/);
});

test("switching branches during the success confirmation invalidates the scheduled camera resume", () => {
  const guard = createScannerOperationGuard();
  updateScannerContext({ companyId: "company-a", branchId: "branch-a", authorized: true }, guard);
  const resume = captureScannerOperation(guard);

  updateScannerContext({ companyId: "company-a", branchId: "branch-b", authorized: true }, guard);

  assert.equal(isCurrentScannerOperation(resume, guard), false);
  const scanner = readFileSync(new URL("../src/components/scanner/mobile-scanner.tsx", import.meta.url), "utf8");
  assert.match(scanner, /function selectBranch\(nextBranchId: string\)[\s\S]*?invalidateScannerContext\(operationGuardRef\.current\)[\s\S]*?resetForContextChange\(\)/);
  assert.match(scanner, /const resetForContextChange = useCallback\(\(\) => \{[\s\S]*?cancelPendingResume\(\)/);
});

test("late scanner responses are discarded after company, branch, or authorization context changes", () => {
  const guard = createScannerOperationGuard();
  updateScannerContext({ companyId: "company-a", branchId: "branch-a", authorized: true }, guard);
  const oldResponse = captureScannerOperation(guard);

  updateScannerContext({ companyId: "company-b", branchId: "branch-c", authorized: true }, guard);
  assert.equal(isCurrentScannerOperation(oldResponse, guard), false);

  const currentResponse = captureScannerOperation(guard);
  updateScannerContext({ companyId: "company-b", branchId: "branch-c", authorized: false }, guard);
  assert.equal(isCurrentScannerOperation(currentResponse, guard), false);

  const scanner = readFileSync(new URL("../src/components/scanner/mobile-scanner.tsx", import.meta.url), "utf8");
  assert.match(scanner, /if \(!isCurrentScannerOperation\(operation, operationGuardRef\.current\) \|\| !contextAuthorizedRef\.current\) return;/);
  assert.match(scanner, /function handleOffline\(\)[\s\S]*?invalidateScannerContext\(operationGuardRef\.current\)/);
  const confirmationResponse = scanner.slice(scanner.indexOf("const body = await readJson<{ result: Success }>(response);"));
  assert.ok(confirmationResponse.indexOf("recordQrMovement(qrToken, repeatedQrGuardRef.current)") < confirmationResponse.indexOf("if (!isCurrentScannerOperation(operation, operationGuardRef.current) || !contextAuthorizedRef.current) return;"));
});

test("manual return opens the current authorized scanner and hides camera controls during confirmation", () => {
  const scanner = readFileSync(new URL("../src/components/scanner/mobile-scanner.tsx", import.meta.url), "utf8");
  assert.match(scanner, /function returnToScannerManually\(\)[\s\S]*?cancelPendingResume\(\)[\s\S]*?resumeCameraAfterRenderRef\.current = Boolean\(captureScannerOperation/);
  assert.match(scanner, /if \(captureScannerOperation\(operationGuardRef\.current\) && contextAuthorizedRef\.current\) \{[\s\S]*?startCameraRef\.current\?\.\(\)/);
  assert.match(scanner, /!preview && !success && !pinSetupAuthorization \? <section/);
  assert.doesNotMatch(scanner, /\(!preview \|\| success\) \? <section/);
});

test("losing scanner authorization prevents camera resume and makes old work obsolete", () => {
  const guard = createScannerOperationGuard();
  updateScannerContext({ companyId: "company-a", branchId: "branch-a", authorized: true }, guard);
  const pendingWork = captureScannerOperation(guard);
  updateScannerContext({ companyId: "company-a", branchId: "branch-a", authorized: false }, guard);

  assert.equal(captureScannerOperation(guard), null);
  assert.equal(isCurrentScannerOperation(pendingWork, guard), false);
});

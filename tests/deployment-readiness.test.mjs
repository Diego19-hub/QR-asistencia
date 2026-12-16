import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { sanitizeQr070Text } from "./helpers/qr070-diagnostics.mjs";

const healthModule = await import("../src/app/api/healthz/route.ts");

test("CI validation tiers keep focused E2E manual and the integral release gate intact", async () => {
  const focused = await readFile(new URL("../.github/workflows/qr0675-focused-e2e.yml", import.meta.url), "utf8");
  const ci = await readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const publish = await readFile(new URL("../.github/workflows/publish-ghcr-testing.yml", import.meta.url), "utf8");
  const docs = await readFile(new URL("../docs/TESTING.md", import.meta.url), "utf8");
  assert.match(focused, /on:\s*\n\s+workflow_dispatch:/);
  assert.doesNotMatch(focused, /on:\s*\n\s+push:/);
  assert.match(focused, /QR0679_STRICT_E2E:\s*"1"/);
  assert.match(ci, /^  push:/m);
  assert.match(ci, /^  pull_request:/m);
  for (const group of ["quality", "integrations", "e2e"]) assert.match(ci, new RegExp(`ci:preflight -- --group ${group}`));
  assert.match(publish, /workflow_run:\s*\n\s+workflows: \[CI\]/);
  assert.match(publish, /workflow_run\.conclusion == 'success'/);
  assert.match(publish, /workflow_run\.head_branch == 'main'/);
  assert.match(publish, /workflow_run\.event == 'push'/);
  for (const tier of ["Rápida", "Focalizada", "Integral"]) assert.match(docs, new RegExp(`\\*\\*${tier}:\\*\\*`));
});

test("manual QR-070 diagnostics run only credential recovery/export with strict retries and a sanitized artifact", async () => {
  const workflow = await readFile(new URL("../.github/workflows/qr0675-focused-e2e.yml", import.meta.url), "utf8");
  const recovery = workflow.indexOf("npm run test:employee-credential-recovery:local");
  const exportTest = workflow.indexOf("npm run test:e2e:employee-credential-export:local");
  const diagnosticsCase = workflow.split("credential-diagnostics)")[1]?.split(";;")[0] ?? "";
  assert.match(workflow, /- credential-diagnostics/);
  assert.ok(recovery > 0 && exportTest > recovery, "workflow runs server-action/recovery before the export E2E");
  assert.deepEqual([...diagnosticsCase.matchAll(/npm run ([^\s]+)/g)].map((match) => match[1]), [
    "test:employee-credential-recovery:local",
    "test:e2e:employee-credential-export:local",
  ], "diagnostic choice runs only the requested credential scenarios");
  assert.match(workflow, /QR0679_STRICT_E2E:\s*"1"/);
  assert.match(workflow, /QR070_DIAGNOSTICS_DIR:/);
  assert.match(workflow, /Upload sanitized QR-070 DOM and browser diagnostics[\s\S]*?if: always\(\)/);
  const sanitized = sanitizeQr070Text("https://local.invalid/path?token_hash=secret employee@example.invalid eyJabc.def.ghi 12345678-1234-4234-8234-123456789abc");
  assert.doesNotMatch(sanitized, /local\.invalid|employee@example\.invalid|eyJabc|12345678|secret/);
  const spec = await readFile(new URL("../tests/e2e/employee-credential-export.spec.ts", import.meta.url), "utf8");
  assert.match(spec, /testInfo\.project\.retries\)\.toBe\(0\)/);
  const serverBrowser = await readFile(new URL("../tests/qr004-server-actions.browser.mjs", import.meta.url), "utf8");
  assert.match(serverBrowser, /Runtime\.exceptionThrown/);
  assert.match(serverBrowser, /credentialNavigationSnapshot/);
});

test("manual Linux PIN pgTAP diagnostic runs only the isolated disposable database test", async () => {
  const workflow = await readFile(new URL("../.github/workflows/qr0675-focused-e2e.yml", import.meta.url), "utf8");
  const pinCase = workflow.split("pin-setup-pgtap)")[1]?.split(";;")[0] ?? "";
  assert.match(workflow, /runs-on: ubuntu-latest/);
  assert.match(workflow, /- pin-setup-pgtap/);
  assert.match(workflow, /if: inputs\.suite != 'pin-setup-pgtap'/, "PIN pgTAP does not provision a browser");
  assert.deepEqual([...pinCase.matchAll(/npm run ([^\s]+)/g)].map((match) => match[1]), [
    "test:pin-setup:local",
  ], "PIN choice runs only the existing local disposable pgTAP runner");
  assert.match(workflow, /if: always\(\) && inputs\.suite != 'pin-setup-pgtap'/, "PIN run does not upload unrelated attendance evidence");
});

test("healthz returns only a cache-disabled liveness status", async () => {
  const response = healthModule.GET();
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("Testing container uses pinned Node 24, low-privilege runtime, and PDFKit AFM validation", async () => {
  const dockerfile = await readFile(new URL("../Dockerfile", import.meta.url), "utf8");
  const nodeVersion = await readFile(new URL("../.nvmrc", import.meta.url), "utf8");
  assert.match(dockerfile, /FROM node:24\.21\.0-bookworm-slim@sha256:[a-f0-9]{64} AS runtime/);
  assert.equal(nodeVersion.trim(), "24.21.0");
  assert.match(dockerfile, /USER node/);
  assert.match(dockerfile, /Helvetica\.afm/);
  assert.match(dockerfile, /\/api\/healthz/);
  assert.doesNotMatch(dockerfile, /SERVICE_ROLE|service_role/i);
});

test("GHCR workflow publishes only an AMD64 image after enforcing the Testing project ref", async () => {
  const workflow = await readFile(new URL("../.github/workflows/publish-ghcr-testing.yml", import.meta.url), "utf8");
  assert.match(workflow, /packages:\s*write/);
  assert.match(workflow, /contents:\s*read/);
  assert.match(workflow, /vars\.NEXT_PUBLIC_SUPABASE_URL != ''/);
  assert.match(workflow, /vars\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY != ''/);
  assert.match(workflow, /workflow_run:[\s\S]*workflows:\s*\[CI\]/);
  assert.match(workflow, /workflow_run\.head_repository\.full_name == github\.repository/);
  assert.match(workflow, /workflow_run\.conclusion == 'success'/);
  assert.match(workflow, /workflow_run\.head_branch == 'main'/);
  assert.match(workflow, /workflow_run\.event == 'push'/);
  assert.match(workflow, /workflow_run\.head_sha/);
  assert.doesNotMatch(workflow, /^  push:/m);
  assert.match(workflow, /https:\/\/llxyziffgtqnzlguxhyt\.supabase\.co/);
  assert.match(workflow, /platforms:\s*linux\/amd64/);
  assert.match(workflow, /tags:\s*\$\{\{ env\.REGISTRY \}\}\/\$\{\{ env\.IMAGE_NAME \}\}:\$\{\{ github\.event\.workflow_run\.head_sha \}\}/);
  assert.match(workflow, /steps\.image\.outputs\.digest/);
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_URL=\$\{\{ env\.NEXT_PUBLIC_SUPABASE_URL \}\}/);
  assert.match(workflow, /NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=\$\{\{ env\.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY \}\}/);
  assert.doesNotMatch(workflow, /SUPABASE_SERVICE_ROLE_KEY|RESEND_API_KEY|DATABASE_URL/i);
  const buildArgs = workflow.split("build-args:")[1]?.split("\n\n      - name:")[0];
  assert.ok(buildArgs);
  assert.doesNotMatch(buildArgs, /PASSWORD|SERVICE_ROLE|RESEND|DATABASE_URL/i);
});

test("CI jobs run the shared preflight groups and never make mandatory checks optional", async () => {
  const [workflow, preflight, packageJson, testingDocs, pdfVerifier] = await Promise.all([
    readFile(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
    readFile(new URL("../scripts/ci-preflight.mjs", import.meta.url), "utf8"),
    readFile(new URL("../package.json", import.meta.url), "utf8").then(JSON.parse),
    readFile(new URL("../docs/TESTING.md", import.meta.url), "utf8"),
    readFile(new URL("../scripts/verify-pdftotext.mjs", import.meta.url), "utf8"),
  ]);
  for (const job of ["quality", "integrations", "e2e"]) {
    assert.match(workflow, new RegExp(`^  ${job}:`, "m"));
    assert.match(workflow, new RegExp(`npm run ci:preflight -- --group ${job === "quality" ? "quality" : job === "e2e" ? "e2e" : "integrations"}`));
  }
  assert.match(workflow, /classify:\n[\s\S]*?node scripts\/classify-ci-risk\.mjs/);
  assert.match(workflow, /integrations:\n\s+needs: \[classify, quality\]\n\s+if: needs\.classify\.outputs\.tier == 'integral'/);
  assert.match(workflow, /e2e:\n\s+needs: \[classify, quality\]\n\s+if: needs\.classify\.outputs\.tier == 'integral'/);
  assert.match(workflow, /focused-visual:\n\s+needs: \[classify, quality\]\n\s+if: needs\.classify\.outputs\.tier == 'focused'/);
  assert.match(workflow, /npm run test:e2e:responsive:local/);
  assert.match(workflow, /QR0679_STRICT_E2E:\s*"1"/);
  for (const job of ["quality", "integrations"]) {
    const body = workflow.match(new RegExp(`  ${job}:\\n([\\s\\S]*?)(?=\\n  [a-z-]+:\\n|$)`))?.[1];
    assert.ok(body, `${job} job exists`);
    const install = body.indexOf("poppler-utils");
    const verify = body.indexOf("npm run verify:pdf-tools");
    const tests = body.indexOf(`npm run ci:preflight -- --group ${job}`);
    assert.ok(install >= 0 && verify > install && tests > verify, `${job} installs and verifies pdftotext before its tests`);
  }
  for (const script of ["test:reports", "test:reports:integration", "test:reports:lease:local"]) {
    assert.match(packageJson.scripts[script], /^npm run verify:pdf-tools && /, `${script} checks pdftotext before running`);
  }
  assert.match(pdfVerifier, /spawnSync\("pdftotext", \["-v"\]/);
  assert.match(testingDocs, /brew install poppler/);
  assert.doesNotMatch(workflow, /continue-on-error\s*:\s*true/);
  assert.match(workflow, /actions\/upload-artifact@v4/);
  assert.match(workflow, /if:\s*failure\(\)/);
  for (const stage of [
    "lint", "typecheck", "unit and contract tests", "production build",
    "backup restore tooling", "report export lease", "security matrix",
    "employee credential recovery",
    "invitation onboarding", "RPC CI security", "Phase 10 residual authorization",
    "authorization races", "authenticated E2E groups",
  ]) assert.ok(preflight.includes(stage), `shared preflight is missing ${stage}`);
  assert.match(preflight, /test:employee-credential-recovery:local/);
  assert.match(preflight, /failedStage/);
  assert.match(preflight, /exitCode/);
  assert.doesNotMatch(preflight, /JSON\.stringify\(process\.env|SUPABASE_SERVICE_ROLE_KEY|DATABASE_URL/);
});

test("CI risk classifier allows only documentation or isolated visual paths to use short tiers", async () => {
  const classifier = await import("../scripts/classify-ci-risk.mjs");
  const source = await readFile(new URL("../scripts/classify-ci-risk.mjs", import.meta.url), "utf8");
  assert.equal(classifier.classifyChangedPaths(["docs/TESTING.md", "TASKS.md"]), "quick");
  assert.equal(classifier.classifyChangedPaths(["src/app/globals.css"]), "focused");
  assert.equal(classifier.classifyChangedPaths(["src/components/shared/calendar.module.css"]), "focused");
  assert.equal(classifier.classifyChangedPaths(["public/logo.webp"]), "focused");
  assert.equal(classifier.classifyChangedPaths(["public/font.woff2"]), "focused");
  assert.equal(classifier.classifyChangedPaths(["src/app/globals.css", "docs/TESTING.md"]), "focused");
  for (const path of [
    "src/app/api/attendance/route.ts",
    "src/components/employee/employee-portal.tsx",
    "supabase/migrations/20261212_example.sql",
    ".github/workflows/ci.yml",
    "package.json",
    "public/invitation.svg",
    "public/index.html",
  ]) assert.equal(classifier.classifyChangedPaths([path]), "integral", `${path} must require integral CI`);
  assert.equal(classifier.classifyChangedPaths([]), "integral");
  assert.match(source, /--no-renames/);
  assert.match(source, /"-z"/);
  assert.match(source, /tier=integral/);
});

test("new E2E cases use their dedicated disposable fixtures in CI", async () => {
  const packageJson = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const runner = await readFile(new URL("./qr004-auth-matrix.local.integration.mjs", import.meta.url), "utf8");
  const fixtureContract = await readFile(new URL("./qr005-fixture-contract.mjs", import.meta.url), "utf8");
  assert.match(runner, /process\.env\.QR0679_STRICT_E2E === "1" \? \{ QR0679_STRICT_E2E: "1" \}/);
  const playwrightConfig = await readFile(new URL("../playwright.config.ts", import.meta.url), "utf8");
  assert.match(playwrightConfig, /retries: process\.env\.QR0679_STRICT_E2E === "1" \? 0/);
  const e2eCommand = packageJson.scripts["test:e2e"];
  for (const command of [
    "test:e2e:employee-credential-export:local",
    "test:e2e:responsive:local",
    "test:e2e:auth-session-refresh:local",
  ]) assert.ok(e2eCommand.includes(command), `CI E2E command is missing ${command}`);
  assert.match(runner, /QR005_BASE_ONLY_GREP_INVERT/);
  assert.match(fixtureContract, /QR005_BASE_ONLY_EXCLUDED_TEST_PATTERNS[\s\S]*?QR-068 lee notificaciones por/);
  for (const title of [
    "sesión recupera tras expiración real del JWT",
    "credencial QR descarga PNG y PDF decodificables",
    "QR-058 responsive audit",
    "QR-068 lee notificaciones por",
  ]) assert.ok(fixtureContract.includes(title), `specialized E2E ${title} must not run without its fixtures`);
  assert.match(runner, /if \(e2eAuthRealExpiryOnly\)[\s\S]*?jwt_expiry = 120/);
  assert.match(runner, /employeeCredentialExportE2eOnly \|\| responsiveAuditE2eOnly/);
});

test("Testing deployment documents GHCR access and binds the app behind Caddy", async () => {
  const guide = await readFile(new URL("../docs/DEVELOPMENT-WORKFLOW.md", import.meta.url), "utf8");
  const workflow = await readFile(new URL("../.github/workflows/publish-ghcr-testing.yml", import.meta.url), "utf8");
  const compose = await readFile(new URL("../compose.testing.yml", import.meta.url), "utf8");
  const caddy = await readFile(new URL("../Caddyfile.testing", import.meta.url), "utf8");
  assert.match(guide, /GHCR/i);
  assert.match(guide, /read:packages/);
  assert.match(guide, /visibilidad.*privad|paquete.*privad/i);
  assert.match(workflow, /steps\.image\.outputs\.digest/);
  assert.match(workflow, /workflow_run\.head_sha/);
  assert.match(compose, /127\.0\.0\.1:3000:3000/);
  assert.doesNotMatch(compose, /^\s*env_file:/m);
  assert.match(compose, /HELP_TELEGRAM_REPORTS_ENABLED:\s*["']false["']/);
  assert.match(compose, /QR_LEGAL_DOCUMENTS_PUBLISHED:\s*["']false["']/);
  assert.doesNotMatch(compose, /QR_TESTING_DATABASE_URL|QR_TESTING_CA_CERT|QR_TESTING_BACKUP_APPROVAL_ID|GEMINI_API_KEY|TELEGRAM_BOT_TOKEN|QR_OFFLINE_SIGNING_PRIVATE_KEY/);
  const appRuntimeEnvironment = compose.split("    environment:")[1]?.split("    ports:")[0] ?? "";
  assert.match(appRuntimeEnvironment, /NEXT_PUBLIC_SUPABASE_URL:/);
  assert.match(appRuntimeEnvironment, /APP_BASE_URL:/);
  assert.doesNotMatch(appRuntimeEnvironment, /QR_ASISTENCIA_DOMAIN|DATABASE_URL|BACKUP|GEMINI|TELEGRAM_BOT_TOKEN|OFFLINE_SIGNING/);
  const runtimeExample = await readFile(new URL("../.env.testing.runtime.example", import.meta.url), "utf8");
  assert.match(runtimeExample, /\.env\.testing\.runtime/);
  assert.doesNotMatch(runtimeExample, /QR_TESTING_DATABASE_URL|QR_TESTING_CA_CERT|QR_TESTING_BACKUP_APPROVAL_ID/);
  assert.match(caddy, /reverse_proxy app:3000/);
});

test("local Auth allows first-company signup without email confirmation and preserves email signups", async () => {
  const config = await readFile(new URL("../supabase/config.toml", import.meta.url), "utf8");
  assert.match(config, /\[auth\][\s\S]*?enable_signup = true/);
  assert.match(config, /\[auth\.email\][\s\S]*?enable_signup = true/);
  assert.match(config, /\[auth\.email\][\s\S]*?enable_confirmations = false/);
  assert.match(config, /\[auth\.email\][\s\S]*?double_confirm_changes = true/);
  assert.match(config, /\[auth\.email\.template\.invite\][\s\S]*?content_path = "\.\/supabase\/templates\/invite\.html"/);
  assert.match(config, /\[auth\.email\.template\.magic_link\][\s\S]*?content_path = "\.\/supabase\/templates\/magic_link\.html"/);
});

test("Testing first-company bootstrap is hard-pinned and keeps the Production guard intact", async () => {
  const testingBootstrap = await readFile(new URL("../scripts/bootstrap-first-company-testing.mjs", import.meta.url), "utf8");
  const productionBootstrap = await readFile(new URL("../scripts/bootstrap-first-company.mjs", import.meta.url), "utf8");
  assert.match(testingBootstrap, /PROJECT_REF = 'llxyziffgtqnzlguxhyt'/);
  assert.match(testingBootstrap, /const COMPANY_NAME = 'DiegosCompany'/);
  assert.match(testingBootstrap, /https:\/\/\$\{PROJECT_REF\}\.supabase\.co/);
  assert.match(testingBootstrap, /auth\.admin\.getUserById/);
  assert.match(testingBootstrap, /bootstrap_first_company/);
  assert.match(testingBootstrap, /\.supabase-bootstrap\/testing-first-company\.json/);
  assert.doesNotMatch(testingBootstrap, /jawdrhewabqajxnswhkn|NEXT_PUBLIC_|process\.env\.SUPABASE_URL/);
  assert.match(productionBootstrap, /EXPECTED_PROJECT_REF = 'jawdrhewabqajxnswhkn'/);
  assert.match(productionBootstrap, /bootstrap_first_company/);
});

test("Caddy preserves export streaming and grants camera only to this origin", async () => {
  const caddyfile = await readFile(new URL("../Caddyfile.testing", import.meta.url), "utf8");
  assert.match(caddyfile, /flush_interval -1/);
  assert.match(caddyfile, /stream_timeout 15m/);
  assert.match(caddyfile, /camera=\(self\)/);
  assert.match(caddyfile, /request>uri regexp/);
  assert.match(caddyfile, /request>headers>Referer delete/);
});

test("export telemetry records capacity signals without tenant or credential fields", async () => {
  const route = await readFile(new URL("../src/app/api/reports/export/route.ts", import.meta.url), "utf8");
  const diagnostics = await readFile(new URL("../src/lib/observability/report-request-diagnostics.ts", import.meta.url), "utf8");
  assert.match(route, /createReportRequestDiagnostics\("GET \/api\/reports\/export"/);
  assert.match(route, /diagnostics\.finish\(status, responseErrorCode\)/);
  const logEntry = diagnostics.split("console.info(JSON.stringify({")[1]?.split("}));")[0];
  assert.ok(logEntry);
  for (const field of ["requestId", "format", "status", "durationMs", "phases", "dependencies", "rssBytes"]) {
    assert.match(logEntry, new RegExp(`\\b${field}\\b`));
  }
  assert.doesNotMatch(logEntry, /companyId|userId|cookie|authorization|pin|token|filters|email|employee/i);
});

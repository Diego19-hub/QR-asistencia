#!/usr/bin/env node
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const groups = {
  quality: [
    ["lint", ["run", "lint"]],
    ["typecheck", ["run", "typecheck"]],
    ["unit and contract tests", ["test"]],
    ["production build", ["run", "build"], {
      NEXT_PUBLIC_SUPABASE_URL: "https://example.supabase.co",
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_ci_placeholder",
    }],
  ],
  integrations: [
    ["disposable Supabase port retry", ["run", "test:disposable-supabase-ports"]],
    ["backup restore tooling", ["run", "test:backup-tool:restore-local"]],
    ["report export lease", ["run", "test:reports:lease:local"]],
    ["security matrix", ["run", "test:security:matrix:local"]],
    ["employee credential recovery", ["run", "test:employee-credential-recovery:local"]],
    ["invitation onboarding", ["run", "test:security:invitation-onboarding:local"]],
    ["RPC CI security", ["run", "test:security:rpc-ci:local"]],
    ["Phase 10 residual authorization", ["run", "test:security:phase10-residual:local"]],
    ["authorization races", ["run", "test:security:authorization-races:local"]],
  ],
  e2e: [["authenticated E2E groups", ["run", "test:e2e"]]],
};
groups.all = ["quality", "integrations", "e2e"];

const args = process.argv.slice(2);
const groupIndex = args.indexOf("--group");
const groupName = groupIndex >= 0 ? args[groupIndex + 1] : "all";
const argsAreValid = args.length === 0 || (args.length === 2 && args[0] === "--group");
if (!argsAreValid || !groups[groupName]) {
  process.stderr.write("Usage: npm run ci:preflight [-- --group quality|integrations|e2e|all]\n");
  process.exit(2);
}

const selectedGroups = groupName === "all" ? groups.all : [groupName];
const stages = selectedGroups.flatMap((name) => groups[name]);
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const results = [];

async function saveFailureSummary(failedStage) {
  const directory = process.env.CI_ARTIFACTS_DIR;
  if (!directory || !failedStage) return;

  try {
    await mkdir(directory, { recursive: true, mode: 0o700 });
    await writeFile(join(directory, "ci-failure-summary.json"), `${JSON.stringify({
      group: groupName,
      failedStage: failedStage.name,
      exitCode: failedStage.exitCode,
      durationMs: failedStage.durationMs,
      node: process.versions.node,
      platform: process.platform,
      stages: results,
    }, null, 2)}\n`, { mode: 0o600 });
  } catch (error) {
    process.stderr.write(`Could not save sanitized CI failure summary: ${error instanceof Error ? error.message : "unknown error"}\n`);
  }
}

for (const [name, npmArgs, extraEnv] of stages) {
  process.stdout.write(`\n--- CI preflight: ${name} ---\n`);
  const startedAt = performance.now();
  const env = { ...process.env, CI: "1", ...extraEnv };
  const outcome = await new Promise((resolve) => {
    const child = spawn(npm, npmArgs, { stdio: "inherit", env });
    child.once("error", (error) => resolve({ exitCode: 1, error }));
    child.once("close", (code, signal) => resolve({ exitCode: code ?? 1, signal }));
  });
  const result = { name, exitCode: outcome.exitCode, durationMs: Math.round(performance.now() - startedAt) };
  results.push(result);
  process.stdout.write(`--- CI preflight ${outcome.exitCode === 0 ? "PASS" : "FAIL"}: ${name} (${(result.durationMs / 1000).toFixed(1)} s) ---\n`);

  if (outcome.exitCode !== 0) {
    await saveFailureSummary(result);
    if (outcome.error) process.stderr.write(`Could not start npm: ${outcome.error.message}\n`);
    if (outcome.signal) process.stderr.write(`npm terminated by signal ${outcome.signal}\n`);
    process.exitCode = outcome.exitCode;
    break;
  }
}

if (process.exitCode === undefined) {
  const totalMs = results.reduce((sum, result) => sum + result.durationMs, 0);
  process.stdout.write(`\nCI preflight passed: ${results.length} stages, ${(totalMs / 1000).toFixed(1)} s total.\n`);
}

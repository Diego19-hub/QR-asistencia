import assert from "node:assert/strict";
import test from "node:test";

import {
  assertQr005FixtureContract,
  compareQr005ConditionalFixtureGroups,
  compareQr005FixtureContract,
  QR005_BASE_ONLY_EXCLUDED_TEST_PATTERNS,
  QR005_CONDITIONAL_E2E_GROUPS,
} from "./qr005-fixture-contract.mjs";

test("all literal QR005 E2E fixtures match the disposable runner exports", () => {
  const result = assertQr005FixtureContract();
  assert.ok(result.fixtureReferenceCount > 0);
  assert.ok(result.exportedEnvironmentCount > result.fixtureReferenceCount);
});

test("fixture comparison reports missing and stale exports", () => {
  assert.deepEqual(compareQr005FixtureContract({
    fixtureReferences: ["QR005_PRESENT", "QR005_MISSING"],
    directEnvironmentReferences: ["QR005_BASE_URL"],
    exportedEnvironmentNames: ["QR005_PRESENT", "QR005_BASE_URL", "QR005_STALE"],
  }), {
    missing: ["QR005_MISSING"],
    unused: ["QR005_STALE"],
  });
});

test("conditional Playwright groups cannot enter base-only without their fixtures", () => {
  const group = QR005_CONDITIONAL_E2E_GROUPS.find((candidate) => candidate.name === "attendance-notification-mechanisms");
  assert.ok(group);
  const runnerSource = `const ${group.runnerFlag} = e2eOnly && /${group.grep}/i.test(e2eGrep ?? "");\nif (e2eBaseOnly) playwrightArgs.push("--grep-invert", QR005_BASE_ONLY_GREP_INVERT);`;
  const environmentBlock = `...(attendanceCorrectionsE2eOnly || ${group.runnerFlag} ? { ${group.environmentPrefix}API_SESSION: "synthetic" } : {})`;
  const packageScripts = {
    [group.packageScript]: `node runner --e2e-grep '${group.grep}'`,
    [group.listScript]: `node runner --e2e-grep '${group.grep}' --e2e-list-only`,
    "test:e2e": `npm run ${group.listScript} && npm run ${group.packageScript}`,
  };
  const issues = compareQr005ConditionalFixtureGroups({
    groups: [group],
    baseOnlyExcludedPatterns: QR005_BASE_ONLY_EXCLUDED_TEST_PATTERNS.filter((pattern) => pattern !== group.grep),
    runnerSource,
    environmentBlock,
    packageScripts,
  });
  assert.ok(issues.some((issue) => issue.includes("not excluded from --e2e-base-only")));
});

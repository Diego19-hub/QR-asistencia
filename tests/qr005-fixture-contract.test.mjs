import assert from "node:assert/strict";
import test from "node:test";

import { assertQr005FixtureContract, compareQr005FixtureContract } from "./qr005-fixture-contract.mjs";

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

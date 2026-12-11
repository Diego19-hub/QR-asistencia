// Each invocation provisions its own disposable stack and synthetic identities.
import { spawnSync } from "node:child_process";
let failed = false;
for (const consume of ["0", "1"]) {
  process.stdout.write(`QR0685_HTTP_COMPARISON consumeBody=${consume}\n`);
  const result = spawnSync(process.execPath, ["tests/qr004-auth-matrix.local.integration.mjs", "--e2e-only", "--e2e-grep", "QR-068 lee notificaciones por"], {
    stdio: "inherit",
    env: { ...process.env, QR0679_STRICT_E2E: "1", QR0685_CONSUME_NOTIFICATION_BODY: consume },
  });
  process.stdout.write(`QR0685_HTTP_COMPARISON_RESULT consumeBody=${consume} exitCode=${result.status ?? 1}\n`);
  if (result.error || result.status !== 0) failed = true;
}
process.exitCode = failed ? 1 : 0;

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const [guide, dashboard, progressSource] = await Promise.all([
  readFile(new URL("src/components/admin/owner-setup-guide.tsx", root), "utf8"),
  readFile(new URL("src/components/admin/dashboard.tsx", root), "utf8"),
  readFile(new URL("src/lib/help/setup-progress.ts", root), "utf8"),
]);

test("owner guide reuses existing read-only progress sources and direct destinations", () => {
  assert.match(dashboard, /<OwnerSetupGuide key=\{company\.companyId\}\s*\/>/);
  assert.match(guide, /company\.role !== "owner"/);
  assert.match(guide, /fetch\("\/api\/help\/setup-progress"/);
  assert.match(guide, /guideSteps\(progress: SetupProgress\)/);
  assert.match(guide, /find\("company"\)/);
  assert.match(guide, /find\("branches"\)/);
  assert.match(guide, /find\("schedules"\)/);
  assert.match(guide, /find\("employees"\)/);
  assert.match(guide, /find\("credentials"\)/);
  assert.match(guide, /allowedSetupRoutes\.has\(item\.href\)/);
  assert.doesNotMatch(guide, /\/api\/(company|branches|schedules|employees)/);
});

test("guide can be dismissed per company without blocking application use", () => {
  assert.match(guide, /qr-owner-setup-dismissed:\$\{company\.companyId\}/);
  assert.match(guide, /localStorage\.setItem\(storageKey, "true"\)/);
  assert.match(guide, /Puedes usar la aplicación mientras tanto/);
  assert.match(guide, /No se pudo actualizar el progreso\. Puedes continuar usando la aplicación\./);
});

test("QR status comes from the shared server progress and the guide can be recovered from help", async () => {
  assert.match(guide, /label: "Credencial QR"/);
  assert.match(progressSource, /get_employee_credential_status/);
  assert.match(progressSource, /qrStatus/);
  assert.match(guide, /progress\?\.status === "complete"/);
  assert.match(guide, /window\.location\.hash === "#guia-inicial"/);
  assert.match(guide, /localStorage\.removeItem\(storageKey\)/);
  assert.match(guide, /step\.requirement === "required"/);
  assert.match(guide, /requirement: "optional", status: schedule\.status/);
  const assistant = await readFile(new URL("src/components/help/help-assistant.tsx", root), "utf8");
  assert.match(assistant, /href="\/admin#guia-inicial"/);
  assert.doesNotMatch(assistant, /fetch\("\/api\/help\/setup-progress"/);
  assert.doesNotMatch(assistant, /function initialSetupSteps/);
  assert.doesNotMatch(guide, /action:\s*["'](issue|recover)["']/);
});

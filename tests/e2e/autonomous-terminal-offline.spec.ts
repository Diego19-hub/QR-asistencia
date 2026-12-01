import { createPublicKey, verify } from "node:crypto";
import { expect, test } from "./fixtures/qr005-test";

// Full offline-capture coverage remains intentionally deferred while QR-047 is suspended.
test("[DIFERIDA QR-047] terminal autónoma conserva capturas offline cifradas y no las confirma como asistencia", async ({ page }) => {
  test.skip(true, "QR-047 está suspendida; no habilitar captura offline para ejecutar esta cobertura.");
  const credential = process.env.QR005_AUTONOMOUS_TERMINAL_CREDENTIAL!;
  const employeeQr = process.env.QR005_AUTONOMOUS_EMPLOYEE_QR!;
  expect(process.env.QR004_FAKE_QR_VIDEO_FILE).toBeTruthy();

  await page.goto("/terminal");
  await expect.poll(() => page.evaluate(async () => Boolean(await navigator.serviceWorker?.getRegistration().then((registration) => registration?.active)))).toBe(true);
  await page.reload();
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker?.controller)).toBe(true);
  const pair = await page.evaluate(async (terminalCredential) => fetch("/api/autonomous-terminal/pair", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ credential: terminalCredential }),
  }).then((response) => response.status), credential);
  expect(pair).toBe(200);
  const issued = await page.evaluate(async () => fetch("/api/autonomous-terminal/offline-capability", { cache: "no-store" }).then(async (response) => ({
    status: response.status, date: response.headers.get("date"), body: await response.json(),
  })));
  expect(issued.status).toBe(200);
  expect(issued.body.lease.payload.expiresAt - issued.body.lease.payload.issuedAt).toBeLessThanOrEqual(8 * 60 * 60 * 1000);
  expect(issued.body.manifest.payload.employees).toHaveLength(1);
  expect(issued.body.manifest.payload.employees[0]).toEqual({ qrHash: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(JSON.stringify(issued.body.manifest.payload)).not.toContain(employeeQr);
  const verificationKey = createPublicKey(Buffer.from(issued.body.verificationKey.publicKeyBase64, "base64"));
  for (const signed of [issued.body.lease, issued.body.manifest]) {
    expect(verify(null, Buffer.from(JSON.stringify(signed.payload)), verificationKey, Buffer.from(signed.signature, "base64url"))).toBe(true);
  }

  await page.reload();
  await expect(page.getByText("Terminal autorizada")).toBeVisible();
  await expect(page.getByText("Autorización offline válida para esta sesión")).toBeVisible();
  await expect(page.getByText("recursos estáticos preparados")).toBeVisible();
  const terminalShellCached = await page.evaluate(async () => {
    const cache = await caches.open("qr-terminal-static-v1");
    return (await cache.keys()).some((request) => new URL(request.url).pathname === "/terminal");
  });
  expect(terminalShellCached).toBe(true);
  await page.context().setOffline(true);
  await expect(page.getByText(/Sin conexión · las capturas quedarán pendientes/)).toBeVisible();
  const apiResult = await page.evaluate(async () => fetch("/api/autonomous-terminal/context", { cache: "no-store" })
    .then((response) => response.status).catch(() => null));
  expect(apiResult).toBeNull();

  await page.getByRole("button", { name: "Escanear captura pendiente" }).click();
  await expect(page.getByRole("heading", { name: "Declara el movimiento observado" })).toBeVisible({ timeout: 20_000 });
  await page.getByRole("radio", { name: "Entrada al trabajo" }).check();
  await page.getByRole("button", { name: "Guardar captura pendiente" }).click();
  await expect(page.getByText("Captura #1 cifrada y guardada como pendiente. No se confirmó asistencia.")).toBeVisible();
  await expect(page.getByText("1 capturas pendientes — no son asistencias confirmadas")).toBeVisible();
  const persisted = await page.evaluate(async () => new Promise<string>((resolve, reject) => {
    const request = indexedDB.open("qr-autonomous-terminal-offline-v1", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const transaction = request.result.transaction("captures", "readonly");
      const all = transaction.objectStore("captures").getAll();
      all.onsuccess = () => resolve(JSON.stringify(all.result));
      all.onerror = () => reject(all.error);
    };
  }));
  expect(persisted).not.toContain(employeeQr);
  expect(persisted).not.toContain("clock_in");
  expect(persisted).not.toContain("capturedAtLocal");

  await page.reload();
  await expect(page.getByText("Terminal autorizada")).toBeVisible();
  await expect(page.getByText("1 capturas pendientes — no son asistencias confirmadas")).toBeVisible();
  await expect(page.getByText("Hora no verificable; nuevas capturas bloqueadas")).toBeVisible();
  await expect(page.getByRole("button", { name: "Escanear captura pendiente" })).toHaveCount(0);
});

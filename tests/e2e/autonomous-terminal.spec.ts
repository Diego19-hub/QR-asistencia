import { expect, test } from "./fixtures/qr005-test";

test("terminal autónoma registra asistencias tras vinculación QR segura", async ({ page, qr }) => {
  const credential = process.env.QR005_AUTONOMOUS_TERMINAL_CREDENTIAL;
  const employeeQr = process.env.QR005_AUTONOMOUS_EMPLOYEE_QR;
  const foreignEmployeeQr = process.env.QR005_AUTONOMOUS_FOREIGN_EMPLOYEE_QR;
  const terminalId = process.env.QR005_AUTONOMOUS_TERMINAL_ID;
  const companyId = process.env.QR005_AUTONOMOUS_COMPANY_ID;
  expect(credential).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(employeeQr).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(foreignEmployeeQr).toMatch(/^[A-Za-z0-9_-]{43}$/);
  expect(terminalId).toBeTruthy();

  await page.goto("/terminal");
  await expect(page.getByRole("heading", { name: "Terminal de autoservicio" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Captura offline" })).toHaveCount(0);
  expect(await page.evaluate(async () => (await navigator.serviceWorker?.getRegistrations() ?? []).some((registration) => registration.active?.scriptURL === new URL("/sw.js", location.origin).href))).toBe(false);
  const pair = await page.evaluate(async (terminalCredential) => fetch("/api/autonomous-terminal/pair", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ credential: terminalCredential }),
  }).then(async (response) => ({ status: response.status, body: await response.json() })), credential);
  expect(pair.status).toBe(200);
  expect(pair.body.terminal).toMatchObject({ label: "QR-042 synthetic E2E terminal", requireEmployeePin: false });
  const httpsPairResponse = await fetch(new URL("/api/autonomous-terminal/pair", qr.baseUrl), {
    method: "POST", headers: { "Content-Type": "application/json", Origin: qr.baseUrl.origin, "x-forwarded-proto": "https" },
    body: JSON.stringify({ credential }),
  });
  expect(httpsPairResponse.status).toBe(200);
  const secureSetCookie = httpsPairResponse.headers.get("set-cookie") ?? "";
  expect(secureSetCookie).toMatch(/HttpOnly/i);
  expect(secureSetCookie).toMatch(/Secure/i);
  expect(secureSetCookie).toMatch(/SameSite=Strict/i);

  const terminalCookie = (await page.context().cookies()).find((cookie) => cookie.name === "qr_autonomous_terminal");
  expect(terminalCookie).toMatchObject({ httpOnly: true, secure: qr.baseUrl.protocol === "https:", sameSite: "Strict", path: "/api/autonomous-terminal" });
  expect(terminalCookie?.value).toBe(credential);
  const browserStorage = await page.evaluate(() => ({
    cookie: document.cookie,
    local: JSON.stringify(localStorage),
    session: JSON.stringify(sessionStorage),
    url: location.href,
  }));
  expect(browserStorage.cookie).not.toContain(credential!);
  expect(browserStorage.local).not.toContain(credential!);
  expect(browserStorage.session).not.toContain(credential!);
  expect(browserStorage.url).not.toContain(credential!);

  const protectedRouteStatus = await page.evaluate(async () => (await fetch("/api/supervisor-devices")).status);
  expect(protectedRouteStatus).toBe(401);
  const foreignResponse = await page.evaluate(async (token) => fetch("/api/autonomous-terminal/attendance", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview", qrToken: token }),
  }).then((response) => response.status), foreignEmployeeQr);
  expect(foreignResponse).toBe(404);

  const preview = await page.evaluate(async (token) => fetch("/api/autonomous-terminal/attendance", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview", qrToken: token }),
  }).then(async (response) => ({ status: response.status, body: await response.json() })), employeeQr);
  expect(preview.status).toBe(200);
  expect(preview.body.result.allowedActions[0].type).toBe("clock_in");
  const confirmation = { action: "confirm", qrToken: employeeQr, event: "clock_in", idempotencyKey: crypto.randomUUID(), breakRuleId: null };
  const confirm = await page.evaluate(async (body) => fetch("/api/autonomous-terminal/attendance", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).then(async (response) => ({ status: response.status, body: await response.json() })), confirmation);
  expect(confirm.status).toBe(200);
  expect(confirm.body.result.eventType).toBe("clock_in");
  const replay = await page.evaluate(async (body) => fetch("/api/autonomous-terminal/attendance", {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  }).then(async (response) => ({ status: response.status, body: await response.json() })), confirmation);
  expect(replay.status).toBe(200);
  expect(replay.body.result.duplicate).toBe(true);

  // The authorized scanner API still rejects requests without a human supervisor session.
  const supervisorScan = await page.evaluate(async (token) => fetch("/api/attendance/scan", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview", qrToken: token }),
  }).then((response) => response.status), employeeQr);
  expect(supervisorScan).toBe(401);

  const adminPage = await page.context().newPage();
  await qr.signIn(adminPage, process.env.QR005_OWNER_EMAIL!, process.env.QR005_OWNER_PASSWORD!);
  await expect(adminPage).toHaveURL(/\/admin/);
  const revokeResponse = await adminPage.evaluate(async ({ id, tenant }) => fetch(`/api/supervisor-devices/${id}?deviceType=autonomous_terminal&companyId=${encodeURIComponent(tenant)}`, { method: "DELETE" }).then((response) => response.status), { id: terminalId!, tenant: companyId! });
  expect(revokeResponse).toBe(200);
  const contextResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/autonomous-terminal/context");
  const revokedAttendanceStatus = await page.evaluate(async (token) => fetch("/api/autonomous-terminal/attendance", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "preview", qrToken: token }),
  }).then((response) => response.status), employeeQr);
  expect([401, 403]).toContain(revokedAttendanceStatus);
  await page.reload();
  expect([401, 403]).toContain((await contextResponse).status());
  await expect(page.getByRole("heading", { name: "Terminal no autorizada" })).toBeVisible();
  await page.getByRole("button", { name: "Vincular una terminal nueva" }).click();
  await expect(page.getByRole("heading", { name: "Vincular terminal" })).toBeVisible();
});

test("terminal autónoma suspende captura offline, retira su caché y conserva IndexedDB", async ({ page }) => {
  await page.goto("/terminal");
  await expect(page.getByRole("heading", { name: "Terminal de autoservicio" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Captura offline" })).toHaveCount(0);

  const seeded = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
    await navigator.serviceWorker.ready;
    const cache = await caches.open("qr-terminal-static-v1");
    await cache.put(new Request(new URL("/qr047-cache-sentinel", location.origin)), new Response("synthetic"));
    const unrelatedCache = await caches.open("qr-unrelated-cache-v1");
    await unrelatedCache.put(new Request(new URL("/unrelated-cache-sentinel", location.origin)), new Response("preserve"));
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("qr-autonomous-terminal-offline-v1", 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        db.createObjectStore("keys"); db.createObjectStore("capability"); db.createObjectStore("meta");
        db.createObjectStore("captures", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = database.transaction("captures", "readwrite");
      transaction.objectStore("captures").put({
        id: "qr047-preservation-sentinel", sequence: 7, leaseId: "synthetic-lease",
        iv: new Uint8Array([1]).buffer, ciphertext: new Uint8Array([2]).buffer, bytes: 2,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    database.close();
    return { activeOwnWorker: registration.active?.scriptURL === new URL("/sw.js", location.origin).href };
  });
  expect(seeded.activeOwnWorker).toBe(true);

  await page.reload();
  await expect(page.getByRole("heading", { name: "Terminal de autoservicio" })).toBeVisible();
  await expect.poll(() => page.evaluate(async () => !(await navigator.serviceWorker.getRegistrations())
    .some((registration) => registration.active?.scriptURL === new URL("/sw.js", location.origin).href))).toBe(true);
  await expect.poll(() => page.evaluate(() => caches.has("qr-terminal-static-v1"))).toBe(false);
  expect(await page.evaluate(() => caches.has("qr-unrelated-cache-v1"))).toBe(true);
  const retainedCapture = await page.evaluate(async () => new Promise<unknown>((resolve, reject) => {
    const request = indexedDB.open("qr-autonomous-terminal-offline-v1", 1);
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const database = request.result;
      const transaction = database.transaction("captures", "readonly");
      const read = transaction.objectStore("captures").get("qr047-preservation-sentinel");
      read.onsuccess = () => { database.close(); resolve(read.result); };
      read.onerror = () => reject(read.error);
    };
  }));
  expect(retainedCapture).toMatchObject({ id: "qr047-preservation-sentinel", sequence: 7, leaseId: "synthetic-lease" });

  await page.context().setOffline(true);
  await expect(page.getByText("Sin conexión · nuevas capturas deshabilitadas")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Captura offline" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Escanear captura pendiente" })).toHaveCount(0);
});

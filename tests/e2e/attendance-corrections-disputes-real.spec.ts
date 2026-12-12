import { expect, test } from "./fixtures/qr005-test";
import type { Locator, Page, TestInfo } from "@playwright/test";
import type { QR005Environment } from "./fixtures/qr005-test";
import ExcelJS from "exceljs";
import { captureQR066Evidence } from "./qr066-visual-evidence";

function attendanceE2EStageTimer(scenario: string, retry: number) {
  const startedAt = Date.now();
  let previousAt = startedAt;
  return (stage: string) => {
    const now = Date.now();
    console.info(`QR0679_STAGE ${JSON.stringify({ scenario, attempt: retry + 1, stage, elapsedMs: now - startedAt, stageMs: now - previousAt })}`);
    previousAt = now;
  };
}

function logNotificationRead(scenario: string, retry: number, phase: string, details: Record<string, unknown> = {}) {
  console.info(`QR068_NOTIFICATION_READ ${JSON.stringify({ scenario, attempt: retry + 1, phase, ...details })}`);
}

// Observe the real handler without intercepting fetch or changing its response.
async function observeNotificationHttp(page: Page, testInfo: TestInfo, scenario: string) {
  logNotificationRead(scenario, testInfo.retry, "configuration", { effectiveRetries: testInfo.project.retries });
  if (process.env.QR0679_STRICT_E2E === "1") expect(testInfo.project.retries).toBe(0);
  const cdp = await page.context().newCDPSession(page);
  const requests = new Set<string>();
  await cdp.send("Network.enable");
  cdp.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (request.method === "PATCH" && /\/api\/attendance\/notifications\/[^/]+$/.test(new URL(request.url).pathname)) requests.add(requestId);
  });
  cdp.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
    if (requests.has(requestId)) logNotificationRead(scenario, testInfo.retry, "cdp_loadingFinished", { byteLength: encodedDataLength });
  });
  cdp.on("Network.loadingFailed", ({ requestId, canceled }) => {
    if (requests.has(requestId)) logNotificationRead(scenario, testInfo.retry, "cdp_loadingFailed", { canceled: Boolean(canceled) });
  });
}

async function clearSyntheticUnreadNotifications(page: Page, baseUrl: URL) {
  const clear = await page.request.post(new URL("/api/attendance/notifications/read-all", baseUrl).toString(), {
    headers: { Origin: baseUrl.origin },
  });
  expect(clear.status()).toBe(200);
  const remaining = await page.request.get(new URL("/api/attendance/notifications?filter=unread&pageSize=50", baseUrl).toString());
  expect(remaining.status()).toBe(200);
  const data = await remaining.json() as { items: unknown[]; total: number; unreadCount: number };
  expect(data).toMatchObject({ items: [], total: 0, unreadCount: 0 });
}

async function attendanceNotificationForAdjustment(region: Locator, adjustmentId: string, queryKey = "adjustmentId") {
  const exactLinkCount = async () => region.locator("a[href]").evaluateAll((anchors, { key, id }) => anchors.filter((anchor) => {
    const href = (anchor as HTMLAnchorElement).href;
    return new URL(href).searchParams.get(key) === id;
  }).length, { key: queryKey, id: adjustmentId });
  // The notification center loads its payload asynchronously after mount.
  // Wait on the exact query parameter value rather than snapshotting the DOM
  // while its loading state may still be active.
  await expect.poll(exactLinkCount, { message: `notification link for ${queryKey} must load` }).toBe(1);
  const links = region.locator("a[href]");
  const matches: number[] = [];
  for (let index = 0; index < await links.count(); index += 1) {
    const href = await links.nth(index).getAttribute("href");
    if (href && new URL(href, "http://notifications.invalid").searchParams.get(queryKey) === adjustmentId) matches.push(index);
  }
  expect(matches, `one notification link must target ${queryKey}=${adjustmentId}`).toHaveLength(1);
  const link = links.nth(matches[0]!);
  const href = await link.getAttribute("href");
  expect(href).toBeTruthy();
  expect(new URL(href!, "http://notifications.invalid").searchParams.get(queryKey)).toBe(adjustmentId);
  const row = link.locator("xpath=ancestor::li[1]");
  await expect(row).toHaveCount(1);
  return { link, row };
}

type NotificationReadMechanism = "api" | "browser-fetch" | "click";

async function runNotificationReadMechanism(page: Page, qr: QR005Environment, testInfo: TestInfo, mechanism: NotificationReadMechanism) {
  logNotificationRead(mechanism, testInfo.retry, "playwright_configuration", { effectiveRetries: testInfo.project.retries });
  if (process.env.QR0679_STRICT_E2E === "1") expect(testInfo.project.retries).toBe(0);
  const mechanismNames: Record<NotificationReadMechanism, string> = { api: "APIRequestContext", "browser-fetch": "fetch del navegador", click: "clic real de Playwright" };
  const fixturesByMechanism: Record<NotificationReadMechanism, Array<{ ownerEmail: string; ownerPassword: string; employeeEmail: string; employeePassword: string; sessionId: string }>> = {
    api: [
      { ownerEmail: qr.fixture("CORRECTION_NOTIFICATION_API_OWNER_EMAIL_RETRY_0"), ownerPassword: qr.fixture("CORRECTION_NOTIFICATION_API_OWNER_PASSWORD_RETRY_0"), employeeEmail: qr.fixture("CORRECTION_NOTIFICATION_API_EMPLOYEE_EMAIL_RETRY_0"), employeePassword: qr.fixture("CORRECTION_NOTIFICATION_API_EMPLOYEE_PASSWORD_RETRY_0"), sessionId: qr.fixture("CORRECTION_NOTIFICATION_API_SESSION_RETRY_0") },
      { ownerEmail: qr.fixture("CORRECTION_NOTIFICATION_API_OWNER_EMAIL_RETRY_1"), ownerPassword: qr.fixture("CORRECTION_NOTIFICATION_API_OWNER_PASSWORD_RETRY_1"), employeeEmail: qr.fixture("CORRECTION_NOTIFICATION_API_EMPLOYEE_EMAIL_RETRY_1"), employeePassword: qr.fixture("CORRECTION_NOTIFICATION_API_EMPLOYEE_PASSWORD_RETRY_1"), sessionId: qr.fixture("CORRECTION_NOTIFICATION_API_SESSION_RETRY_1") },
    ],
    "browser-fetch": [
      { ownerEmail: qr.fixture("CORRECTION_NOTIFICATION_FETCH_OWNER_EMAIL_RETRY_0"), ownerPassword: qr.fixture("CORRECTION_NOTIFICATION_FETCH_OWNER_PASSWORD_RETRY_0"), employeeEmail: qr.fixture("CORRECTION_NOTIFICATION_FETCH_EMPLOYEE_EMAIL_RETRY_0"), employeePassword: qr.fixture("CORRECTION_NOTIFICATION_FETCH_EMPLOYEE_PASSWORD_RETRY_0"), sessionId: qr.fixture("CORRECTION_NOTIFICATION_FETCH_SESSION_RETRY_0") },
      { ownerEmail: qr.fixture("CORRECTION_NOTIFICATION_FETCH_OWNER_EMAIL_RETRY_1"), ownerPassword: qr.fixture("CORRECTION_NOTIFICATION_FETCH_OWNER_PASSWORD_RETRY_1"), employeeEmail: qr.fixture("CORRECTION_NOTIFICATION_FETCH_EMPLOYEE_EMAIL_RETRY_1"), employeePassword: qr.fixture("CORRECTION_NOTIFICATION_FETCH_EMPLOYEE_PASSWORD_RETRY_1"), sessionId: qr.fixture("CORRECTION_NOTIFICATION_FETCH_SESSION_RETRY_1") },
    ],
    click: [
      { ownerEmail: qr.fixture("CORRECTION_NOTIFICATION_CLICK_OWNER_EMAIL_RETRY_0"), ownerPassword: qr.fixture("CORRECTION_NOTIFICATION_CLICK_OWNER_PASSWORD_RETRY_0"), employeeEmail: qr.fixture("CORRECTION_NOTIFICATION_CLICK_EMPLOYEE_EMAIL_RETRY_0"), employeePassword: qr.fixture("CORRECTION_NOTIFICATION_CLICK_EMPLOYEE_PASSWORD_RETRY_0"), sessionId: qr.fixture("CORRECTION_NOTIFICATION_CLICK_SESSION_RETRY_0") },
      { ownerEmail: qr.fixture("CORRECTION_NOTIFICATION_CLICK_OWNER_EMAIL_RETRY_1"), ownerPassword: qr.fixture("CORRECTION_NOTIFICATION_CLICK_OWNER_PASSWORD_RETRY_1"), employeeEmail: qr.fixture("CORRECTION_NOTIFICATION_CLICK_EMPLOYEE_EMAIL_RETRY_1"), employeePassword: qr.fixture("CORRECTION_NOTIFICATION_CLICK_EMPLOYEE_PASSWORD_RETRY_1"), sessionId: qr.fixture("CORRECTION_NOTIFICATION_CLICK_SESSION_RETRY_1") },
    ],
  };
  const fixtures = fixturesByMechanism[mechanism];
  expect(testInfo.retry).toBeLessThan(fixtures.length);
  const fixture = fixtures[testInfo.retry]!;
  const companyId = qr.fixture("COMPANY_A_ID");
  const timings = { startedAt: Date.now(), requestStartedAt: 0 };
  const finishedEvents: Array<{ status: number | null }> = [];
  const failedEvents: string[] = [];
  let finishRequest: (event: { status: number | null }) => void = () => {};
  const browserRequestFinished = new Promise<{ status: number | null }>((resolve) => { finishRequest = resolve; });
  const isTargetRequest = (url: string, method: string) => method === "PATCH" && /\/api\/attendance\/notifications\/[0-9a-f-]+$/i.test(new URL(url).pathname);
  page.on("requestfinished", (request) => {
    if (!isTargetRequest(request.url(), request.method())) return;
    void request.response().then((response) => {
      const event = { status: response?.status() ?? null };
      finishedEvents.push(event);
      logNotificationRead(mechanism, testInfo.retry, "browser_requestfinished", { ...event, elapsedMs: Date.now() - timings.requestStartedAt });
      finishRequest(event);
    });
  });
  page.on("response", (response) => {
    if (!isTargetRequest(response.url(), response.request().method())) return;
    void response.allHeaders().then((headers) => logNotificationRead(mechanism, testInfo.retry, "browser_response_headers", {
      status: response.status(),
      elapsedMs: Date.now() - timings.requestStartedAt,
      contentType: headers["content-type"] ?? null,
      contentLength: headers["content-length"] ?? null,
      transferEncoding: headers["transfer-encoding"] ?? null,
      cacheControl: headers["cache-control"] ?? null,
    })).catch(() => logNotificationRead(mechanism, testInfo.retry, "browser_response_headers_unavailable", { elapsedMs: Date.now() - timings.requestStartedAt }));
  });
  page.on("requestfailed", (request) => {
    if (!isTargetRequest(request.url(), request.method())) return;
    const error = request.failure()?.errorText ?? "unknown";
    failedEvents.push(error.startsWith("net::ERR_") ? error : "request_failed");
    logNotificationRead(mechanism, testInfo.retry, "browser_requestfailed", { error: failedEvents.at(-1), elapsedMs: Date.now() - timings.requestStartedAt });
  });

  await qr.signIn(page, fixture.ownerEmail, fixture.ownerPassword);
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);
  const originalResponse = await page.request.get(new URL(`/api/attendance/${fixture.sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
  expect(originalResponse.status()).toBe(200);
  const original = await originalResponse.json() as { events: Array<{ event_type: string; occurred_at: string }> };
  expect(original.events.map((event) => event.event_type)).toEqual(["clock_in", "clock_out"]);
  const proposedEvents = original.events.map((event) => ({ event_type: event.event_type, occurred_at: event.event_type === "clock_out" ? new Date(Date.parse(event.occurred_at) + 60_000).toISOString() : event.occurred_at }));
  const proposalResponse = await page.request.post(new URL(`/api/attendance/adjustments?companyId=${companyId}`, qr.baseUrl).toString(), {
    headers: { Origin: qr.baseUrl.origin, "Content-Type": "application/json" },
    data: { requestId: crypto.randomUUID(), sessionId: fixture.sessionId, reason: `QR-068 transport ${mechanism} ${fixture.sessionId}.`, proposedEvents },
  });
  expect(proposalResponse.status()).toBe(201);
  const proposal = await proposalResponse.json() as { item: { id: string }; correctionApplied: boolean };
  expect(proposal.correctionApplied).toBe(false);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, fixture.employeeEmail, fixture.employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  const identityResponse = await page.context().request.get(new URL("/api/me", qr.baseUrl).toString());
  expect(identityResponse.status()).toBe(200);
  const identity = await identityResponse.json() as { user: { email: string }; memberships: Array<{ companyId: string; role: string }> };
  expect(identity.user.email).toBe(fixture.employeeEmail);
  expect(identity.memberships).toContainEqual(expect.objectContaining({ companyId, role: "employee" }));
  const unreadResponse = await page.context().request.get(new URL("/api/attendance/notifications?filter=unread&pageSize=50", qr.baseUrl).toString());
  expect(unreadResponse.status()).toBe(200);
  const unread = await unreadResponse.json() as { items: Array<{ id: string; adjustment_id: string; read_at: string | null }>; unreadCount: number };
  const notification = unread.items.find((item) => item.adjustment_id === proposal.item.id);
  expect(notification).toMatchObject({ adjustment_id: proposal.item.id, read_at: null });
  expect(unread.unreadCount).toBe(1);
  if (!notification) throw new Error("the synthetic employee notification is missing from the unread API response");

  await page.getByRole("button", { name: "Notificaciones" }).click();
  const region = page.getByRole("region", { name: "Notificaciones" });
  const target = await attendanceNotificationForAdjustment(region, proposal.item.id);
  const notificationUrl = new URL(`/api/attendance/notifications/${notification.id}`, qr.baseUrl);
  if (mechanism === "click") await observeNotificationHttp(page, testInfo, mechanism);
  timings.requestStartedAt = Date.now();
  logNotificationRead(mechanism, testInfo.retry, "request_started", { transport: mechanismNames[mechanism] });

  let responseStatus: number;
  let responseItem: { id: string; read_at: string | null } | null = null;
  let clickResponse: import("@playwright/test").Response | null = null;
  let clickCompletion: Promise<Error | null> | null = null;
  if (mechanism === "api") {
    const response = await page.context().request.patch(notificationUrl.toString(), { headers: { Origin: qr.baseUrl.origin } });
    responseStatus = response.status();
    const apiHeaders = response.headers();
    logNotificationRead(mechanism, testInfo.retry, "response_headers", { status: responseStatus, elapsedMs: Date.now() - timings.requestStartedAt, contentType: apiHeaders["content-type"] ?? null, contentLength: apiHeaders["content-length"] ?? null, cacheControl: apiHeaders["cache-control"] ?? null });
    const responseBytes = await response.body();
    logNotificationRead(mechanism, testInfo.retry, "response_body_finished", { elapsedMs: Date.now() - timings.requestStartedAt, byteLength: responseBytes.byteLength });
    responseItem = (JSON.parse(responseBytes.toString("utf8")) as { item: { id: string; read_at: string | null } }).item;
    logNotificationRead(mechanism, testInfo.retry, "json_parsed", { elapsedMs: Date.now() - timings.requestStartedAt, itemIdMatches: responseItem.id === notification.id, readAtPresent: Boolean(responseItem.read_at) });
  } else if (mechanism === "browser-fetch") {
    const result = await page.evaluate(async (notificationId) => {
      const response = await fetch(`/api/attendance/notifications/${encodeURIComponent(notificationId)}`, { method: "PATCH", credentials: "same-origin" });
      return {
        status: response.status,
        headers: {
          contentType: response.headers.get("content-type"),
          contentLength: response.headers.get("content-length"),
          cacheControl: response.headers.get("cache-control"),
        },
        body: await response.text(),
      };
    }, notification.id);
    responseStatus = result.status;
    logNotificationRead(mechanism, testInfo.retry, "response_body_finished", { status: responseStatus, elapsedMs: Date.now() - timings.requestStartedAt, contentType: result.headers.contentType, contentLength: result.headers.contentLength, cacheControl: result.headers.cacheControl, byteLength: result.body.length });
    responseItem = (JSON.parse(result.body) as { item: { id: string; read_at: string | null } }).item;
    logNotificationRead(mechanism, testInfo.retry, "json_parsed", { elapsedMs: Date.now() - timings.requestStartedAt, itemIdMatches: responseItem.id === notification.id, readAtPresent: Boolean(responseItem.read_at) });
  } else {
    const responsePromise = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/notifications/${notification.id}`) && response.request().method() === "PATCH");
    await target.row.getByRole("button", { name: "Marcar leída" }).click();
    const response = await responsePromise;
    clickResponse = response;
    responseStatus = response.status();
    logNotificationRead(mechanism, testInfo.retry, "headers_received", { status: responseStatus, elapsedMs: Date.now() - timings.requestStartedAt });
    clickCompletion = response.finished();
  }
  expect(responseStatus).toBe(200);
  if (responseItem) {
    expect(responseItem).toMatchObject({ id: notification.id });
    expect(responseItem.read_at).toBeTruthy();
  }
  expect(failedEvents).toEqual([]);
  if (mechanism === "browser-fetch") {
    await expect.poll(() => finishedEvents.length).toBe(1);
    await expect(browserRequestFinished).resolves.toEqual({ status: 200 });
  }

  const verificationPage = mechanism === "click" ? await page.context().newPage() : page;
  const persistedResponse = await verificationPage.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(persistedResponse.status()).toBe(200);
  const persisted = await persistedResponse.json() as { items: Array<{ id: string; adjustment_id: string; read_at: string | null }>; unreadCount: number };
  const persistedItem = persisted.items.find((item) => item.id === notification.id && item.adjustment_id === proposal.item.id);
  expect(persisted.unreadCount).toBe(0);
  expect(persistedItem?.read_at).toBeTruthy();
  logNotificationRead(mechanism, testInfo.retry, "persistence_verified", { readAtPresent: Boolean(persistedItem?.read_at), unreadCount: persisted.unreadCount });
  if (mechanism === "click") await verificationPage.goto("/mi-qr");
  else await verificationPage.reload();
  await verificationPage.getByRole("button", { name: "Notificaciones" }).click();
  const reloadedRegion = verificationPage.getByRole("region", { name: "Notificaciones" });
  const reloadedCard = await attendanceNotificationForAdjustment(reloadedRegion, proposal.item.id);
  await expect(reloadedCard.row.getByText("Leída", { exact: true })).toBeVisible();
  if (mechanism === "click") {
    await expect(target.row.getByText("Leída", { exact: true })).toBeVisible();
    logNotificationRead(mechanism, testInfo.retry, "both_pages_read_state_verified");
    await verificationPage.close();
    // Establish server persistence and rendered state before waiting on Playwright's
    // transport completion signals; the latter must not block collection of evidence.
    await expect.poll(() => finishedEvents.length, { message: "click PATCH should finish after its persisted state is independently verified" }).toBe(1);
    await expect(browserRequestFinished).resolves.toEqual({ status: 200 });
    const bodyError = await clickCompletion;
    logNotificationRead(mechanism, testInfo.retry, "response_finished", { elapsedMs: Date.now() - timings.requestStartedAt, error: bodyError ? "body_not_complete" : null });
    expect(bodyError).toBeNull();
    const body = await clickResponse!.json() as { item: { id: string; read_at: string | null } };
    expect(body.item).toMatchObject({ id: notification.id });
    expect(body.item.read_at).toBeTruthy();
    logNotificationRead(mechanism, testInfo.retry, "json_parsed", { elapsedMs: Date.now() - timings.requestStartedAt, itemIdMatches: body.item.id === notification.id, readAtPresent: Boolean(body.item.read_at) });
  } else {
    expect(responseItem).not.toBeNull();
  }
  logNotificationRead(mechanism, testInfo.retry, "verified", { totalElapsedMs: Date.now() - timings.startedAt, persistedReadAt: Boolean(persistedItem?.read_at) });
}

test("QR-065.5 jornada sin sesión queda pendiente hasta acuerdo y conserva su origen declarado", async ({ page, qr }, testInfo) => {
  const employeeEmail = qr.fixture("EMPLOYEE_EMAIL");
  const employeePassword = qr.fixture("EMPLOYEE_PASSWORD");
  const companyId = qr.fixture("COMPANY_A_ID");
  await qr.signIn(page, employeeEmail, employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.getByRole("button", { name: "Historial laboral" }).click();

  const localToday = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()));
  const workDateValue = new Date(`${localToday}T12:00:00Z`);
  workDateValue.setUTCDate(workDateValue.getUTCDate() - 40 - testInfo.retry);
  const workDate = workDateValue.toISOString().slice(0, 10);
  const caseForm = page.locator("details").filter({ hasText: "Solicitar una jornada de un día sin registro original" });
  await caseForm.getByText("Solicitar una jornada de un día sin registro original", { exact: true }).click();
  await caseForm.getByLabel("Fecha laboral").fill(workDate);
  await expect(caseForm.getByLabel("Fecha de Entrada")).toBeEnabled();
  await caseForm.getByLabel("Fecha de Entrada").fill(workDate);
  await caseForm.getByLabel("Hora de Entrada").fill("09:00");
  await caseForm.getByLabel("Fecha de Salida").fill(workDate);
  await caseForm.getByLabel("Hora de Salida").fill("17:00");
  await caseForm.getByLabel("Motivo obligatorio").fill(`QR-065.5 jornada declarada sin evidencia de escaneo original ${workDate}.`);
  page.once("dialog", (dialog) => void dialog.accept());
  const requestPromise = page.waitForResponse((response) => response.url().endsWith("/api/employee/adjustments") && response.request().method() === "POST");
  await caseForm.getByRole("button", { name: "Enviar para acuerdo" }).click();
  const requestResponse = await requestPromise;
  expect(requestResponse.status()).toBe(201);
  const created = await requestResponse.json() as { item: { id: string; sessionId: string; originalEvidence: string; timezoneSource: string }; correctionApplied: boolean };
  expect(created.correctionApplied).toBe(false);
  expect(created.item.originalEvidence).toBe("none");
  expect(["historical_assignment", "current_employee_branch_unverified_historically"]).toContain(created.item.timezoneSource);
  await expect(caseForm.getByRole("status").filter({ hasText: /no se incorporará al historial laboral/i })).toBeVisible();

  const pendingHistory = await page.request.get(new URL(`/api/employee/history?period=historical&from=${workDate}&to=${workDate}`, qr.baseUrl).toString());
  expect(pendingHistory.status()).toBe(200);
  const pending = await pendingHistory.json() as { items: Array<{ id: string }> };
  expect(pending.items.some((item) => item.id === created.item.sessionId)).toBe(false);
  const pendingDetail = await page.request.get(new URL(`/api/attendance/${created.item.sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
  expect(pendingDetail.status()).toBe(403);

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const ownerPendingDetail = await page.request.get(new URL(`/api/attendance/${created.item.sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
  expect(ownerPendingDetail.status()).toBe(404);
  const ownerAdjustmentsResponse = await page.request.get(new URL(`/api/attendance/adjustments?companyId=${companyId}`, qr.baseUrl).toString());
  expect(ownerAdjustmentsResponse.status()).toBe(200);
  const ownerAdjustments = await ownerAdjustmentsResponse.json() as { items: Array<{ id: string }> };
  expect(ownerAdjustments.items.some((item) => item.id === created.item.id)).toBe(true);
  const ownerPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  const card = ownerPanel.locator("article").filter({ hasText: "Jornada declarada mediante corrección · no existen movimientos originales de QR" }).filter({ hasText: `Jornada ${workDate} ·` });
  await expect(card).toBeVisible();
  await expect(card.getByRole("region", { name: "Evidencia original" }).getByText("Sin movimientos disponibles.")).toBeVisible();
  await expect(card.getByRole("region", { name: "Horario propuesto" })).toBeVisible();
  const employeeDossierUrl = new URL(`/api/attendance/employees/${qr.fixture("EMPLOYEE_A_ID")}`, qr.baseUrl);
  employeeDossierUrl.searchParams.set("branchId", qr.fixture("BRANCH_A_ID"));
  const pendingDossierResponse = await page.request.get(employeeDossierUrl.toString());
  expect(pendingDossierResponse.status()).toBe(200);
  const pendingDossier = await pendingDossierResponse.json() as { item: { coverage: { firstWorkDate: string | null } } };
  expect(pendingDossier.item.coverage.firstWorkDate).not.toBe(workDate);
  const ownerForm = ownerPanel.locator("details").filter({ hasText: "Preparar propuesta desde una jornada" });
  await ownerForm.getByText("Preparar propuesta desde una jornada", { exact: true }).click();
  await ownerForm.getByLabel("Tipo de corrección").selectOption("no_recorded_day");
  await ownerForm.getByLabel("Sucursal autorizada").selectOption(qr.fixture("BRANCH_A_ID"));
  const employeePicker = ownerForm.getByLabel("Filtrar solicitudes por empleado");
  await expect(employeePicker.locator(`option[value="${qr.fixture("EMPLOYEE_A_ID")}"]`)).toHaveCount(1);
  await employeePicker.selectOption(qr.fixture("EMPLOYEE_A_ID"));
  const ownerWorkDateValue = new Date(`${workDate}T12:00:00Z`);
  ownerWorkDateValue.setUTCDate(ownerWorkDateValue.getUTCDate() - 2);
  const ownerWorkDate = ownerWorkDateValue.toISOString().slice(0, 10);
  await ownerForm.getByLabel("Fecha laboral").fill(ownerWorkDate);
  // Switching the selected employee or work date must discard the old draft
  // and reseed blank movement fields for a declared day with no source events.
  await ownerForm.getByLabel("Fecha de Entrada").fill(ownerWorkDate);
  await ownerForm.getByLabel("Hora de Entrada").fill("08:45");
  await employeePicker.selectOption("");
  await expect(ownerForm.getByLabel("Hora de Entrada")).toHaveValue("");
  await employeePicker.selectOption(qr.fixture("EMPLOYEE_A_ID"));
  await expect(ownerForm.getByLabel("Hora de Entrada")).toHaveValue("");
  const changedWorkDate = new Date(`${ownerWorkDate}T12:00:00Z`);
  changedWorkDate.setUTCDate(changedWorkDate.getUTCDate() - 1);
  const changedWorkDateValue = changedWorkDate.toISOString().slice(0, 10);
  await ownerForm.getByLabel("Fecha laboral").fill(changedWorkDateValue);
  await expect(ownerForm.getByLabel("Fecha de Entrada")).toHaveValue(changedWorkDateValue);
  await expect(ownerForm.getByLabel("Hora de Entrada")).toHaveValue("");
  await ownerForm.getByLabel("Fecha laboral").fill(ownerWorkDate);
  await ownerForm.getByRole("button", { name: "Por horas trabajadas" }).click();
  await expect(ownerForm.getByLabel("Hora de Entrada")).toBeVisible();
  await ownerForm.getByLabel("Fecha de Entrada").fill(ownerWorkDate);
  await ownerForm.getByLabel("Hora de Entrada").fill("09:30");
  await ownerForm.getByLabel("Horas trabajadas propuestas").fill("7");
  await ownerForm.getByLabel("Minutos trabajados propuestos").fill("30");
  await expect(ownerForm.getByText(/Salida calculada:.*17:00/)).toBeVisible();
  await expect(ownerForm.getByLabel("Hora de Salida")).toHaveCount(0);
  await ownerForm.getByRole("button", { name: "Horario personalizado" }).click();
  await expect(ownerForm.getByLabel("Fecha de Entrada")).toBeEnabled();
  await ownerForm.getByLabel("Fecha de Entrada").fill(ownerWorkDate);
  await ownerForm.getByLabel("Hora de Entrada").fill("09:30");
  await ownerForm.getByLabel("Fecha de Salida").fill(ownerWorkDate);
  await ownerForm.getByLabel("Hora de Salida").fill("17:00");
  const ownerReason = `QR-065.5 Owner presenta una propuesta separada sin evidencia original ${ownerWorkDate}.`;
  await ownerForm.getByLabel("Motivo obligatorio").fill(ownerReason);
  await page.setViewportSize({ width: 1440, height: 1000 });
  const ownerFormReady = {
    employee: (await employeePicker.inputValue()) === qr.fixture("EMPLOYEE_A_ID"),
    branch: (await ownerForm.getByLabel("Sucursal autorizada").inputValue()) === qr.fixture("BRANCH_A_ID"),
    workDate: (await ownerForm.getByLabel("Fecha laboral").inputValue()) === ownerWorkDate,
    events: await ownerForm.getByLabel("Fecha de Entrada").isEnabled() && (await ownerForm.getByLabel("Hora de Entrada").inputValue()).length > 0 && (await ownerForm.getByLabel("Hora de Salida").inputValue()).length > 0,
  };
  expect(Object.values(ownerFormReady).every(Boolean)).toBe(true);
  const submitProposal = ownerForm.getByRole("button", { name: "Revisar y enviar propuesta" });
  await ownerForm.getByRole("button", { name: "Cerrar panel" }).focus();
  await page.keyboard.press("Tab");
  await expect(submitProposal).toBeFocused();
  const focusStyle = await submitProposal.evaluate((element) => {
    const style = getComputedStyle(element);
    return { outlineWidth: Number.parseFloat(style.outlineWidth), outlineStyle: style.outlineStyle };
  });
  expect(focusStyle).toMatchObject({ outlineWidth: 3, outlineStyle: "solid" });
  const contrastRatio = await submitProposal.evaluate((element) => {
    const channels = (value: string) => value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [];
    const [foregroundRed, foregroundGreen, foregroundBlue] = channels(getComputedStyle(element).color);
    const [backgroundRed, backgroundGreen, backgroundBlue] = channels(getComputedStyle(element).backgroundColor);
    const luminance = (red: number, green: number, blue: number) => {
      const linear = [red, green, blue].map((channel) => {
        const normalized = channel / 255;
        return normalized <= 0.04045 ? normalized / 12.92 : ((normalized + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!;
    };
    const foreground = luminance(foregroundRed!, foregroundGreen!, foregroundBlue!);
    const background = luminance(backgroundRed!, backgroundGreen!, backgroundBlue!);
    return (Math.max(foreground, background) + 0.05) / (Math.min(foreground, background) + 0.05);
  });
  expect(contrastRatio).toBeGreaterThanOrEqual(4.5);
  await captureQR066Evidence(page, "owner-attendance-correction-review");
  const ownerProposalPromise = page.waitForResponse((response) => response.url().includes("/api/attendance/adjustments?") && response.request().method() === "POST");
  page.once("dialog", (dialog) => void dialog.accept());
  await ownerForm.getByRole("button", { name: "Revisar y enviar propuesta" }).click();
  const ownerProposalResponse = await ownerProposalPromise;
  expect(ownerProposalResponse.status()).toBe(201);
  const ownerProposal = await ownerProposalResponse.json() as { item: { originalEvidence: string; timezoneSource: string }; correctionApplied: boolean };
  expect(ownerProposal.item.originalEvidence).toBe("none");
  expect(["historical_assignment", "branch_timezone_at_request_unverified_historically"]).toContain(ownerProposal.item.timezoneSource);
  expect(ownerProposal.correctionApplied).toBe(false);
  await expect(ownerPanel.locator("article").filter({ hasText: ownerReason })).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  const acceptance = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${created.item.id}/agreement`) && response.request().method() === "POST");
  await card.getByRole("button", { name: "Aceptar horario" }).click();
  const accepted = await acceptance;
  expect(accepted.status()).toBe(200);
  expect((await accepted.json() as { applied: boolean }).applied).toBe(true);
  const appliedDossierResponse = await page.request.get(employeeDossierUrl.toString());
  expect(appliedDossierResponse.status()).toBe(200);
  const appliedDossier = await appliedDossierResponse.json() as { item: { coverage: { firstWorkDate: string | null } } };
  expect(appliedDossier.item.coverage.firstWorkDate).toBe(workDate);

  const detailResponse = await page.request.get(new URL(`/api/attendance/${created.item.sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
  expect(detailResponse.status()).toBe(200);
  const detail = await detailResponse.json() as { sourceKind: string; events: unknown[]; effectiveEvents: Array<{ event_type: string }>; correction: { applied: boolean } };
  expect(detail.sourceKind).toBe("agreed_correction");
  expect(detail.events).toEqual([]);
  expect(detail.effectiveEvents.map((event) => event.event_type)).toEqual(["clock_in", "clock_out"]);
  expect(detail.correction.applied).toBe(true);

  const agreedAttendanceUrl = new URL("/api/attendance", qr.baseUrl);
  agreedAttendanceUrl.search = new URLSearchParams({
    companyId,
    period: "custom",
    from: workDate,
    to: workDate,
    pageSize: "50",
    employeeId: qr.fixture("EMPLOYEE_A_ID"),
    employeeStatus: "all",
    branchId: qr.fixture("BRANCH_A_ID"),
  }).toString();
  const agreedAttendanceResponse = await page.request.get(agreedAttendanceUrl.toString());
  expect(agreedAttendanceResponse.status()).toBe(200);
  const agreedAttendance = await agreedAttendanceResponse.json() as { items: Array<{ session_id: string; sourceKind: string; effective_work_minutes: number; all_break_minutes: number; correctionApplied: boolean }> };
  expect(agreedAttendance.items.filter((item) => item.session_id === created.item.sessionId)).toEqual([
    expect.objectContaining({ sourceKind: "agreed_correction", effective_work_minutes: 480, all_break_minutes: 0, correctionApplied: true }),
  ]);
  const agreedSummaryUrl = new URL("/api/attendance/summary", qr.baseUrl);
  agreedSummaryUrl.search = new URLSearchParams({ companyId, period: "custom", from: workDate, to: workDate, groupBy: "day", status: "all", employeeStatus: "all", employeeId: qr.fixture("EMPLOYEE_A_ID"), branchId: qr.fixture("BRANCH_A_ID") }).toString();
  const agreedSummaryResponse = await page.request.get(agreedSummaryUrl.toString());
  expect(agreedSummaryResponse.status()).toBe(200);
  const agreedSummary = await agreedSummaryResponse.json() as { metrics: { worked_minutes: number; break_minutes: number }; series: { items: Array<{ worked_minutes: number; break_minutes: number }> } };
  expect(agreedSummary.metrics).toMatchObject({ worked_minutes: 480, break_minutes: 0 });
  expect(agreedSummary.series.items).toContainEqual(expect.objectContaining({ worked_minutes: 480, break_minutes: 0 }));

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, employeeEmail, employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.getByRole("button", { name: "Historial laboral" }).click();
  const revisedForm = page.locator("details").filter({ hasText: "Solicitar una jornada de un día sin registro original" });
  await revisedForm.getByText("Solicitar una jornada de un día sin registro original", { exact: true }).click();
  await revisedForm.getByLabel("Fecha laboral").fill(workDate);
  await expect(revisedForm.getByLabel("Fecha de Entrada")).toBeEnabled();
  await revisedForm.getByLabel("Fecha de Entrada").fill(workDate);
  await revisedForm.getByLabel("Hora de Entrada").fill("09:15");
  await revisedForm.getByLabel("Fecha de Salida").fill(workDate);
  await revisedForm.getByLabel("Hora de Salida").fill("17:00");
  const revisionReason = `QR-065.5 versión posterior acordada para corregir la declaración previa ${workDate}.`;
  await revisedForm.getByLabel("Motivo obligatorio").fill(revisionReason);
  page.once("dialog", (dialog) => void dialog.accept());
  const revisionPromise = page.waitForResponse((response) => response.url().endsWith("/api/employee/adjustments") && response.request().method() === "POST");
  await revisedForm.getByRole("button", { name: "Enviar para acuerdo" }).click();
  const revisionResponse = await revisionPromise;
  expect(revisionResponse.status()).toBe(201);
  const revised = await revisionResponse.json() as { item: { id: string; sessionId: string } };
  expect(revised.item.sessionId).toBe(created.item.sessionId);

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const ownerRevision = page.getByRole("region", { name: "Correcciones y disputas" }).locator("article").filter({ hasText: revisionReason });
  await expect(ownerRevision).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  const revisionAcceptance = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${revised.item.id}/agreement`) && response.request().method() === "POST");
  await ownerRevision.getByRole("button", { name: "Aceptar horario" }).click();
  expect((await revisionAcceptance).status()).toBe(200);
  const revisedHistory = await page.request.get(new URL(`/api/attendance?companyId=${companyId}&period=historical&from=${workDate}&to=${workDate}&pageSize=50`, qr.baseUrl).toString());
  expect(revisedHistory.status()).toBe(200);
  const revisedRows = await revisedHistory.json() as { items: Array<{ session_id: string; timezone: string; sourceKind: string; resolution_version: number; effectiveEvents: Array<{ event_type: string; occurred_at: string }> }> };
  const projectedRows = revisedRows.items.filter((item) => item.session_id === created.item.sessionId);
  expect(projectedRows).toHaveLength(1);
  expect(projectedRows[0].sourceKind).toBe("agreed_correction");
  const projectedEntryTime = new Intl.DateTimeFormat("en-US", { timeZone: projectedRows[0].timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(projectedRows[0].effectiveEvents[0].occurred_at));
  expect(projectedEntryTime).toBe("09:15");
  const ownerCorrectionsResponse = await page.request.get(new URL(`/api/attendance/adjustments?companyId=${companyId}`, qr.baseUrl).toString());
  expect(ownerCorrectionsResponse.status()).toBe(200);
  const ownerCorrections = await ownerCorrectionsResponse.json() as { items: Array<{ id: string; resolution: { resolution_version: number } | null }> };
  expect(ownerCorrections.items.find((item) => item.id === revised.item.id)?.resolution?.resolution_version).toBe(2);
});

test("QR-065.4 acuerdo bilateral aplica una versión exacta y conserva evidencia", async ({ page, qr, browser }, testInfo) => {
  const companyId = qr.fixture("COMPANY_A_ID");
  const sessionId = [qr.fixture("CORRECTION_OWNER_SESSION_RETRY_0"), qr.fixture("CORRECTION_OWNER_SESSION_RETRY_1")][testInfo.retry];
  const employeeEmail = qr.fixture("EMPLOYEE_EMAIL");
  const employeePassword = qr.fixture("EMPLOYEE_PASSWORD");
  const historyPath = "/api/employee/history?period=historical&pageSize=100";
  const originHeaders = { Origin: qr.baseUrl.origin, "Content-Type": "application/json" };

  await qr.signIn(page, employeeEmail, employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  const ownHistoryBefore = await page.request.get(new URL(historyPath, qr.baseUrl).toString());
  expect(ownHistoryBefore.status()).toBe(200);
  const beforePayload = await ownHistoryBefore.json() as { items: Array<{ id: string; local_work_date: string; events: Array<{ event_type: string; occurred_at: string }>; effectiveEvents: Array<{ event_type: string; occurred_at: string }>; correctionApplied: boolean }> };
  const before = beforePayload.items.find((item) => item.id === sessionId);
  expect(before).toBeTruthy();
  expect(before?.correctionApplied).toBe(false);
  const rawEvents = before!.events;
  const proposalEvents = rawEvents.map((event) => ({
    event_type: event.event_type,
    occurred_at: event.event_type === "clock_out" ? new Date(Date.parse(event.occurred_at) + 30 * 60_000).toISOString() : event.occurred_at,
  }));
  const requestId = crypto.randomUUID();
  const reason = `QR-065.4 E2E propone corregir la salida olvidada ${sessionId}.`;
  const submit = await page.request.post(new URL("/api/employee/adjustments", qr.baseUrl).toString(), {
    headers: originHeaders,
    data: { requestId, sessionId, reason, proposedEvents: proposalEvents },
  });
  expect(submit.status()).toBe(201);
  const submitted = await submit.json() as { item: { id: string; proposal_version: number; proposal_hash: string }; correctionApplied: boolean };
  expect(submitted.correctionApplied).toBe(false);

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const panel = page.getByRole("region", { name: "Correcciones y disputas" });
  const requestCard = panel.locator("article").filter({ hasText: reason });
  await expect(requestCard).toBeVisible();
  await expect(requestCard.getByRole("region", { name: "Acuerdo de corrección versión 1" }).getByRole("heading", { name: "Propuesta v1" })).toBeVisible();

  page.once("dialog", (dialog) => void dialog.accept());
  const acceptanceRequest = page.waitForRequest((request) => request.url().endsWith(`/api/attendance/adjustments/${submitted.item.id}/agreement`) && request.method() === "POST");
  const acceptanceResponse = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${submitted.item.id}/agreement`) && response.request().method() === "POST");
  await requestCard.getByRole("button", { name: "Aceptar horario" }).click();
  const acceptedRequest = await acceptanceRequest;
  const appliedResponse = await acceptanceResponse;
  expect(appliedResponse.status()).toBe(200);
  const applied = await appliedResponse.json() as { applied: boolean; resolutionId: string };
  expect(applied.applied).toBe(true);
  const acceptanceBody = JSON.parse(acceptedRequest.postData() ?? "{}") as Record<string, unknown>;
  const replayResponses = await Promise.all([1, 2].map(() => page.request.post(acceptedRequest.url(), { headers: originHeaders, data: acceptanceBody })));
  expect(replayResponses.map((response) => response.status())).toEqual([200, 200]);
  const replayBodies = await Promise.all(replayResponses.map((response) => response.json() as Promise<{ applied: boolean; duplicate?: boolean; resolutionId: string }>));
  expect(replayBodies.every((body) => body.applied && body.resolutionId === applied.resolutionId)).toBe(true);
  await expect(panel.getByText(new RegExp(`Acuerdo bilateral aplicado como resolución laboral versionada ${applied.resolutionId}`))).toBeVisible();

  const detailResponse = await page.request.get(new URL(`/api/attendance/${sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
  expect(detailResponse.status()).toBe(200);
  const detail = await detailResponse.json() as { events: Array<{ event_type: string; occurred_at: string }>; effectiveEvents: Array<{ event_type: string; occurred_at: string }>; correction: { applied: boolean; resolutionId: string | null } };
  expect(detail.correction).toMatchObject({ applied: true, resolutionId: applied.resolutionId });
  expect(detail.events.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })))
    .toEqual(rawEvents.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })));
  expect(detail.effectiveEvents.find((event) => event.event_type === "clock_out")?.occurred_at).toBe(proposalEvents.find((event) => event.event_type === "clock_out")?.occurred_at);

  const employeeContext = await browser.newContext({ timezoneId: "America/Los_Angeles" });
  await qr.guardBrowserOrigins(employeeContext);
  const employeePage = await employeeContext.newPage();
  await qr.signIn(employeePage, employeeEmail, employeePassword);
  await expect(employeePage).toHaveURL(/\/mi-qr(?:\?|$)/);
  const ownHistoryAfter = await employeePage.request.get(new URL(historyPath, qr.baseUrl).toString());
  expect(ownHistoryAfter.status()).toBe(200);
  const afterPayload = await ownHistoryAfter.json() as { items: typeof beforePayload.items };
  const after = afterPayload.items.find((item) => item.id === sessionId);
  expect(after?.correctionApplied).toBe(true);
  expect(after?.events).toEqual(rawEvents);
  expect(after?.effectiveEvents.find((event) => event.event_type === "clock_out")?.occurred_at).toBe(proposalEvents.find((event) => event.event_type === "clock_out")?.occurred_at);
  const lifecycleNotifications = await employeePage.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(lifecycleNotifications.status()).toBe(200);
  const lifecycleNotificationData = await lifecycleNotifications.json() as { items: Array<{ adjustment_id: string; event_type: string }> };
  expect(lifecycleNotificationData.items.filter((item) => item.adjustment_id === submitted.item.id).map((item) => item.event_type).sort())
    .toEqual(["agreement_accepted", "correction_applied"]);
  await employeePage.getByRole("button", { name: "Historial laboral" }).click();
  const sessionDateLabel = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${before!.local_work_date}T12:00:00Z`));
  const originalSession = beforePayload.items.find((item) => item.id !== sessionId && !item.correctionApplied);
  expect(originalSession, "fixture includes an original attendance session").toBeTruthy();
  const verifyWorkDateCards = async (historyPage: import("@playwright/test").Page) => {
    const correctedCard = historyPage.locator(`[data-session-id="${sessionId}"]`);
    await expect(correctedCard.locator("h4")).toHaveText(sessionDateLabel);
    await expect(correctedCard.getByText("Corrección aplicada · proyección vigente")).toBeVisible();
    await expect(correctedCard.getByText("Movimientos originales", { exact: true })).toBeVisible();
    await expect(correctedCard.getByText("Proyección laboral aplicada", { exact: true })).toBeVisible();
    const originalCard = historyPage.locator(`[data-session-id="${originalSession!.id}"]`);
    const originalDateLabel = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${originalSession!.local_work_date}T12:00:00Z`));
    await expect(originalCard.locator("h4")).toHaveText(originalDateLabel);
  };
  await verifyWorkDateCards(employeePage);
  const alternateTimezoneContext = await browser.newContext({ timezoneId: "Pacific/Kiritimati" });
  await qr.guardBrowserOrigins(alternateTimezoneContext);
  const alternateTimezonePage = await alternateTimezoneContext.newPage();
  await qr.signIn(alternateTimezonePage, employeeEmail, employeePassword);
  await expect(alternateTimezonePage).toHaveURL(/\/mi-qr(?:\?|$)/);
  await alternateTimezonePage.getByRole("button", { name: "Historial laboral" }).click();
  await verifyWorkDateCards(alternateTimezonePage);
  await alternateTimezoneContext.close();
  const pdf = await employeePage.request.get(new URL("/api/employee/history/export?format=pdf&period=historical", qr.baseUrl).toString());
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString("ascii")).toBe("%PDF");
  const xlsx = await employeePage.request.get(new URL("/api/employee/history/export?format=xlsx&period=historical", qr.baseUrl).toString());
  expect(xlsx.status()).toBe(200);
  expect((await xlsx.body()).subarray(0, 2).toString("ascii")).toBe("PK");
  await employeeContext.close();
});

test("QR-065.7 presenta propuesta en horas laborales locales y calcula una salida nocturna sin alterar el evento original", async ({ page, qr, browser }, testInfo) => {
  const sessionId = [qr.fixture("CORRECTION_EMPLOYEE_SESSION_RETRY_0"), qr.fixture("CORRECTION_EMPLOYEE_SESSION_RETRY_1")][testInfo.retry];
  await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  const historyResponse = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(historyResponse.status()).toBe(200);
  const history = await historyResponse.json() as { items: Array<{ id: string; local_work_date: string; timezone: string; effectiveEvents: Array<{ event_type: string; occurred_at: string }>; effectiveBreaks: Array<{ started_at: string; ended_at: string | null; counts_as_work: boolean }>; events: Array<{ event_type: string; occurred_at: string }>; breaks: Array<{ started_at: string; ended_at: string | null; counts_as_work: boolean }>; totals: { effective_work_minutes: number | null; all_break_minutes: number } }> };
  const session = history.items.find((item) => item.id === sessionId);
  expect(session).toBeTruthy();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Historial laboral" }).click();
  const card = page.locator(`article[data-session-id="${sessionId}"]`);
  await card.getByRole("button", { name: "Solicitar corrección" }).click();
  const form = card;
  await form.getByRole("button", { name: "Falta la salida" }).click();
  await form.getByRole("button", { name: "Continuar" }).click();
  const preparationStartedAt = Date.now();
  const entry = session!.effectiveEvents.find((event) => event.event_type === "clock_in") ?? session!.events.find((event) => event.event_type === "clock_in");
  expect(entry).toBeTruthy();
  const nextDate = new Date(`${session!.local_work_date}T12:00:00Z`);
  nextDate.setUTCDate(nextDate.getUTCDate() + 1);
  await form.getByLabel("Fecha de Entrada").fill(session!.local_work_date);
  await form.getByLabel("Hora de Entrada").fill("09:25");
  await form.getByLabel("Fecha de Salida").fill(nextDate.toISOString().slice(0, 10));
  await form.getByLabel("Hora de Salida").fill("16:35");
  const preview = form.locator("section[aria-label='Vista previa de la propuesta']");
  await expect(preview.getByText("30 h 40 min", { exact: true })).toBeVisible();
  await expect(preview.getByRole("status")).toContainText(/supera 16 horas/i);
  expect(session!.breaks).toHaveLength(1);
  expect(session!.effectiveBreaks).toHaveLength(1);
  await expect(preview.getByText("Descansos originales").locator(".." )).toContainText("30 min");
  await expect(preview.getByText("Descansos propuestos").locator(".." )).toContainText("30 min");
  await form.getByRole("button", { name: "Por horas trabajadas" }).click();
  await form.getByLabel("Horas trabajadas propuestas").fill("10");
  await form.getByLabel("Minutos trabajados propuestos").fill("0");
  await expect(form.getByText(/Salida calculada:.*19:55/)).toBeVisible();
  await expect(preview.getByText("10 h 00 min", { exact: true })).toBeVisible();
  await captureQR066Evidence(page, "shared-calculator-mobile");
  expect(Date.now() - preparationStartedAt).toBeLessThan(30_000);
  const advanced = form.getByText("Ver evidencia original detallada", { exact: true });
  await advanced.click();
  const originalTime = new Intl.DateTimeFormat("es-MX", { dateStyle: "medium", timeStyle: "short", timeZone: session!.timezone }).format(new Date(entry!.occurred_at));
  await expect(form.locator("li").filter({ hasText: "Entrada" }).filter({ hasText: originalTime }).first()).toBeVisible();
  const afterPreview = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(afterPreview.status()).toBe(200);
  const afterHistory = await afterPreview.json() as typeof history;
  expect(afterHistory.items.find((item) => item.id === sessionId)?.events).toEqual(session!.events);
  expect(afterHistory.items.find((item) => item.id === sessionId)?.totals).toEqual(session!.totals);
  expect(afterHistory.items.find((item) => item.id === sessionId)?.effectiveBreaks).toEqual(session!.effectiveBreaks);
  const screenshotStyle = 'header { position: static !important; } nav[aria-label="Navegación móvil"] { display: none !important; } nextjs-portal { display: none !important; }';
  await form.screenshot({ path: process.env.QR0657_SCREENSHOT_PATH ?? testInfo.outputPath("qr0657-correction-form-mobile.png"), style: screenshotStyle });
  if (process.env.QR0657_DESKTOP_SCREENSHOT_PATH) {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await form.screenshot({ path: process.env.QR0657_DESKTOP_SCREENSHOT_PATH, style: screenshotStyle });
    await page.setViewportSize({ width: 390, height: 844 });
  }

  const reason = `QR-065.7.1 E2E acuerda 10 horas y conserva el descanso original de 30 minutos ${sessionId}.`;
  await form.getByLabel(/¿Qué debemos saber/).fill(reason);
  await form.getByRole("button", { name: "Continuar" }).click();
  await form.getByLabel(/Confirmo que revisé esta propuesta/).check();
  const createPromise = page.waitForResponse((response) => response.url().endsWith("/api/employee/adjustments") && response.request().method() === "POST");
  await form.getByRole("button", { name: "Enviar solicitud" }).click();
  const createdResponse = await createPromise;
  expect(createdResponse.status()).toBe(201);
  const created = await createdResponse.json() as { item: { id: string; impact_reasons?: string[] }; correctionApplied: boolean };
  expect(created.correctionApplied).toBe(false);
  const pendingResponse = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(pendingResponse.status()).toBe(200);
  const pendingHistory = await pendingResponse.json() as typeof history;
  const pendingSession = pendingHistory.items.find((item) => item.id === sessionId);
  expect(pendingSession?.totals).toEqual(session!.totals);
  expect(pendingSession?.events).toEqual(session!.events);
  expect(pendingSession?.effectiveBreaks).toEqual(session!.effectiveBreaks);

  const employeeContext = await page.request.get(new URL(`/api/employee/adjustments/context?workDate=${session!.local_work_date}`, qr.baseUrl).toString());
  expect(employeeContext.status()).toBe(200);
  const manipulatedEmployeeContext = await page.request.get(new URL(`/api/employee/adjustments/context?workDate=${session!.local_work_date}&companyId=${qr.fixture("COMPANY_B_ID")}`, qr.baseUrl).toString());
  expect(manipulatedEmployeeContext.status()).toBe(400);

  const ownerContext = await browser.newContext();
  await qr.guardBrowserOrigins(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await qr.signIn(ownerPage, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(ownerPage).toHaveURL(/\/admin(?:\?|$)/);
  const ownerContextUrl = new URL(`/api/attendance/adjustments/context?companyId=${qr.fixture("COMPANY_A_ID")}&employeeId=${qr.fixture("EMPLOYEE_A_ID")}&branchId=${qr.fixture("BRANCH_A_ID")}&workDate=${session!.local_work_date}`, qr.baseUrl).toString();
  const ownerContextStatus = await ownerPage.evaluate(async (url: string) => (await fetch(url)).status, ownerContextUrl);
  expect(ownerContextStatus).toBe(200);
  const foreignOwnerUrl = new URL(`/api/attendance/adjustments/context?companyId=${qr.fixture("COMPANY_A_ID")}&employeeId=${qr.fixture("EMPLOYEE_B_ID")}&branchId=${qr.fixture("BRANCH_A_ID")}&workDate=${session!.local_work_date}`, qr.baseUrl).toString();
  const foreignOwnerStatus = await ownerPage.evaluate(async (url: string) => (await fetch(url)).status, foreignOwnerUrl);
  expect(foreignOwnerStatus).toBe(404);
  const supervisorContext = await browser.newContext();
  await qr.guardBrowserOrigins(supervisorContext);
  const supervisorPage = await supervisorContext.newPage();
  await qr.signIn(supervisorPage, qr.fixture("SUPERVISOR_EMAIL"), qr.fixture("SUPERVISOR_PASSWORD"));
  await expect(supervisorPage).toHaveURL(/\/scanner(?:\?|$)/);
  const supervisorRouteUrl = new URL(`/api/attendance/adjustments/context?companyId=${qr.fixture("COMPANY_A_ID")}&employeeId=${qr.fixture("EMPLOYEE_A_ID")}&branchId=${qr.fixture("BRANCH_A_ID")}&workDate=${session!.local_work_date}`, qr.baseUrl).toString();
  const supervisorRouteStatus = await supervisorPage.evaluate(async (url: string) => (await fetch(url)).status, supervisorRouteUrl);
  expect(supervisorRouteStatus).toBe(403);
  await supervisorContext.close();

  await ownerPage.goto("/admin/asistencias");
  const ownerPanel = ownerPage.getByRole("region", { name: "Correcciones y disputas" });
  const correctionCard = ownerPanel.locator("article").filter({ hasText: reason });
  await expect(correctionCard).toBeVisible();
  await expect(correctionCard).toContainText(/No se ha aplicado|no se ha aplicado|pendiente/i);
  await ownerPage.setViewportSize({ width: 1440, height: 1000 });
  await captureQR066Evidence(ownerPage, "owner-agreement-review", correctionCard);
  ownerPage.once("dialog", (dialog) => void dialog.accept());
  const agreementPromise = ownerPage.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${created.item.id}/agreement`) && response.request().method() === "POST");
  await correctionCard.getByRole("button", { name: "Aceptar horario" }).click();
  const agreementResponse = await agreementPromise;
  expect(agreementResponse.status()).toBe(200);
  const agreementResult = await agreementResponse.json() as { applied: boolean; applicationEnabled?: boolean; impactClassification?: string; pendingReason?: string };
  const adjustmentDetailsResponse = await ownerPage.request.get(new URL(`/api/attendance/adjustments?companyId=${qr.fixture("COMPANY_A_ID")}&adjustmentId=${created.item.id}`, qr.baseUrl).toString());
  const adjustmentDetails = adjustmentDetailsResponse.status() === 200
    ? (await adjustmentDetailsResponse.json() as { items: Array<{ impact_reasons: string[] }> }).items[0]
    : undefined;
  expect(agreementResult.applied, `agreement state: ${JSON.stringify({ applicationEnabled: agreementResult.applicationEnabled, impactClassification: agreementResult.impactClassification, impactReasons: adjustmentDetails?.impact_reasons, pendingReason: agreementResult.pendingReason })}`).toBe(true);

  const appliedResponse = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(appliedResponse.status()).toBe(200);
  const appliedHistory = await appliedResponse.json() as typeof history;
  const appliedSession = appliedHistory.items.find((item) => item.id === sessionId);
  expect(appliedSession?.totals.effective_work_minutes).toBe(600);
  expect(appliedSession?.totals.all_break_minutes).toBe(30);
  expect(appliedSession?.events).toEqual(session!.events);
  expect(appliedSession?.effectiveBreaks).toHaveLength(1);
  expect(appliedSession?.effectiveBreaks[0]).toMatchObject({ counts_as_work: false });

  const date = session!.local_work_date;
  const personalSummaryUrl = new URL("/api/employee/history/summary", qr.baseUrl);
  personalSummaryUrl.search = new URLSearchParams({ period: "custom", from: date, to: date, groupBy: "day", status: "all" }).toString();
  const personalSummaryResponse = await page.request.get(personalSummaryUrl.toString());
  expect(personalSummaryResponse.status()).toBe(200);
  const personalSummary = await personalSummaryResponse.json() as { metrics: { worked_minutes: number; break_minutes: number }; series: { items: Array<{ worked_minutes: number; break_minutes: number }> } };
  expect(personalSummary.metrics).toMatchObject({ worked_minutes: 600, break_minutes: 30 });
  expect(personalSummary.series.items).toContainEqual(expect.objectContaining({ worked_minutes: 600, break_minutes: 30 }));

  const companyId = qr.fixture("COMPANY_A_ID");
  const employeeId = qr.fixture("EMPLOYEE_A_ID");
  const branchId = qr.fixture("BRANCH_A_ID");
  const ownerSummaryUrl = new URL("/api/attendance/summary", qr.baseUrl);
  ownerSummaryUrl.search = new URLSearchParams({ companyId, period: "custom", from: date, to: date, groupBy: "day", status: "all", employeeStatus: "all", employeeId, branchId }).toString();
  const ownerSummaryStatus = await ownerPage.evaluate(async (url: string) => {
    const response = await fetch(url);
    if (!response.ok) return { status: response.status, body: null };
    return { status: response.status, body: await response.json() };
  }, ownerSummaryUrl.toString());
  expect(ownerSummaryStatus.status).toBe(200);
  const ownerSummary = ownerSummaryStatus.body as { metrics: { worked_minutes: number; break_minutes: number }; series: { items: Array<{ worked_minutes: number; break_minutes: number }> } };
  expect(ownerSummary.metrics).toMatchObject({ worked_minutes: 600, break_minutes: 30 });
  expect(ownerSummary.series.items).toContainEqual(expect.objectContaining({ worked_minutes: 600, break_minutes: 30 }));

  const dossierRowsUrl = new URL("/api/attendance", qr.baseUrl);
  dossierRowsUrl.search = new URLSearchParams({ companyId, period: "custom", from: date, to: date, pageSize: "50", employeeId, employeeStatus: "all", branchId }).toString();
  const dossierRowsStatus = await ownerPage.evaluate(async (url: string) => {
    const response = await fetch(url);
    return { status: response.status, body: response.ok ? await response.json() : null };
  }, dossierRowsUrl.toString());
  expect(dossierRowsStatus.status).toBe(200);
  const dossierRows = dossierRowsStatus.body as { items: Array<{ session_id: string; effective_work_minutes: number; all_break_minutes: number; correctionApplied?: boolean }> };
  const dossierRow = dossierRows.items.find((item) => item.session_id === sessionId);
  expect(dossierRow).toMatchObject({ effective_work_minutes: 600, all_break_minutes: 30 });

  const exportUrl = (format: "pdf" | "xlsx") => {
    const url = new URL("/api/employee/history/export", qr.baseUrl);
    url.search = new URLSearchParams({ format, period: "custom", from: date, to: date }).toString();
    return url.toString();
  };
  const xlsxResponse = await page.request.get(exportUrl("xlsx"));
  expect(xlsxResponse.status()).toBe(200);
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(await xlsxResponse.body() as unknown as Parameters<typeof workbook.xlsx.load>[0]);
  const employeeSummarySheet = workbook.getWorksheet("Resumen por empleado");
  expect(employeeSummarySheet).toBeTruthy();
  const excelDurationMinutes = (value: unknown) => value instanceof Date ? value.getUTCHours() * 60 + value.getUTCMinutes() : Number(value) * 1440;
  expect(excelDurationMinutes(employeeSummarySheet!.getRow(2).getCell(5).value)).toBeCloseTo(600, 4);
  expect(excelDurationMinutes(employeeSummarySheet!.getRow(2).getCell(6).value)).toBeCloseTo(30, 4);
  const pdfResponse = await page.request.get(exportUrl("pdf"));
  expect(pdfResponse.status()).toBe(200);
  expect((await pdfResponse.body()).subarray(0, 4).toString("ascii")).toBe("%PDF");
  await ownerContext.close();
});

test("corrección y disputa recorren el Centro y el portal con Auth/Supabase local real", async ({ page, qr }, testInfo) => {
  // Keep the core Owner–Employee notification flow below Playwright's default
  // test budget; agreements and disputes run as independent scenarios.
  const stage = attendanceE2EStageTimer("owner-employee-correction-notification-flow", testInfo.retry);
  const attemptFixtures = [
    { ownerEmail: qr.fixture("CORRECTION_MAIN_OWNER_EMAIL_RETRY_0"), ownerPassword: qr.fixture("CORRECTION_MAIN_OWNER_PASSWORD_RETRY_0"), employeeEmail: qr.fixture("CORRECTION_MAIN_EMPLOYEE_EMAIL_RETRY_0"), employeePassword: qr.fixture("CORRECTION_MAIN_EMPLOYEE_PASSWORD_RETRY_0"), sessionId: qr.fixture("CORRECTION_MAIN_SESSION_RETRY_0") },
    { ownerEmail: qr.fixture("CORRECTION_MAIN_OWNER_EMAIL_RETRY_1"), ownerPassword: qr.fixture("CORRECTION_MAIN_OWNER_PASSWORD_RETRY_1"), employeeEmail: qr.fixture("CORRECTION_MAIN_EMPLOYEE_EMAIL_RETRY_1"), employeePassword: qr.fixture("CORRECTION_MAIN_EMPLOYEE_PASSWORD_RETRY_1"), sessionId: qr.fixture("CORRECTION_MAIN_SESSION_RETRY_1") },
  ];
  expect(testInfo.retry).toBeLessThan(attemptFixtures.length);
  const attempt = attemptFixtures[testInfo.retry]!;
  await qr.signIn(page, attempt.ownerEmail, attempt.ownerPassword);
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  stage("owner notification fixture prepared");
  await qr.signIn(page, attempt.employeeEmail, attempt.employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  stage("actor signed in; notification baselines cleared");

  const companyA = qr.fixture("COMPANY_A_ID");
  const companyB = qr.fixture("COMPANY_B_ID");
  const recordsResponse = await page.request.get(new URL(`/api/attendance?companyId=${companyA}&period=historical&pageSize=50`, qr.baseUrl).toString());
  expect(recordsResponse.status()).toBe(200);
  const records = await recordsResponse.json() as { items: Array<{ session_id: string; employee: { id: string; employeeNumber: string } }> };
  expect(records.items.length).toBeGreaterThan(0);
  expect(testInfo.retry, "the disposable runner provisions independent fixtures for the configured single retry").toBeLessThan(2);
  const sessionId = attempt.sessionId;
  const selectedRecord = records.items.find((item) => item.session_id === sessionId);
  expect(selectedRecord, "each Playwright attempt must use its own seeded correction session").toBeTruthy();
  const employee = selectedRecord!.employee;
  const correctionReason = `Aclarar los movimientos originales de la jornada sintética ${sessionId}.`;
  stage("authorized source session identified");

  await page.goto("/admin/asistencias");
  const adminPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  await expect(adminPanel).toBeVisible();
  await adminPanel.getByLabel("Buscar empleado para filtrar solicitudes").fill(employee.employeeNumber);
  await expect(adminPanel.getByLabel("Filtrar solicitudes por empleado").locator(`option[value="${employee.id}"]`)).toBeAttached();
  await adminPanel.getByLabel("Filtrar solicitudes por empleado").selectOption(employee.id);
  await adminPanel.getByText("Preparar propuesta desde una jornada").click();
  await adminPanel.getByLabel("Jornada autorizada").selectOption(sessionId);
  await expect(adminPanel.getByLabel("Fecha de Entrada")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(adminPanel.getByLabel("Hora de Entrada")).toHaveValue(/^\d{2}:\d{2}$/);
  // A second context load for the same authorized session must replace the
  // editor's previous local input state with the real original movements.
  await adminPanel.getByLabel("Jornada autorizada").selectOption("");
  await expect(adminPanel.getByLabel("Hora de Entrada")).toHaveValue("");
  await adminPanel.getByLabel("Jornada autorizada").selectOption(sessionId);
  await expect(adminPanel.getByLabel("Fecha de Entrada")).toHaveValue(/^\d{4}-\d{2}-\d{2}$/);
  await expect(adminPanel.getByLabel("Hora de Entrada")).toHaveValue(/^\d{2}:\d{2}$/);
  await expect(adminPanel.getByLabel("Hora de Salida")).toHaveValue(/^\d{2}:\d{2}$/);
  await expect(adminPanel.getByText("Ver evidencia original detallada")).toBeVisible();
  await adminPanel.getByLabel("Motivo obligatorio").fill(correctionReason);
  stage("correction editor prepared from source session");
  page.once("dialog", (dialog) => void dialog.accept());
  const createResponsePromise = page.waitForResponse((response) => response.url().includes("/api/attendance/adjustments") && response.request().method() === "POST");
  await adminPanel.getByRole("button", { name: "Revisar y enviar propuesta" }).click();
  const createResponse = await createResponsePromise;
  stage("proposal response headers received; reading body");
  const createBody = await createResponse.json() as { item?: { id: string; impact_classification: string }; correctionApplied?: boolean; error?: { code?: string } };
  stage("proposal response body decoded");
  expect(createResponse.status(), `correction request returned HTTP ${createResponse.status()} (code=${createBody.error?.code ?? "unavailable"})`).toBe(201);
  expect(createBody.item).toBeTruthy();
  const createdItem = createBody.item!;
  expect(createBody.correctionApplied).toBe(false);
  expect(["favorable", "neutral", "perjudicial", "indeterminada"]).toContain(createdItem.impact_classification);
  const adjustmentId = createdItem.id;
  await expect(adminPanel.getByText("Clasificación del servidor", { exact: false })).toBeVisible();
  await expect(adminPanel.getByText(/no se ha aplicado/i)).toBeVisible();

  const selfReview = await page.request.post(new URL(`/api/attendance/adjustments/${adjustmentId}/review?companyId=${companyA}`, qr.baseUrl).toString(), {
    headers: { Origin: qr.baseUrl.origin, "Content-Type": "application/json" },
    data: { approve: true, note: "Autoaprobación no permitida" },
  });


  expect(selfReview.status()).toBe(403);
  const foreignCompanyList = await page.request.get(new URL(`/api/attendance/adjustments?companyId=${companyB}`, qr.baseUrl).toString());
  expect(foreignCompanyList.status()).toBe(403);
  const otherBranchFilter = await page.request.get(new URL(`/api/attendance/adjustments?companyId=${companyA}&branchId=${qr.fixture("BRANCH_B_ID")}`, qr.baseUrl).toString());
  expect([200, 403]).toContain(otherBranchFilter.status());
  if (otherBranchFilter.status() === 200) expect((await otherBranchFilter.json()).items).toHaveLength(0);
  stage("authorization and branch isolation checked");

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, attempt.ownerEmail, attempt.ownerPassword);
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const ownerPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  const reviewCard = ownerPanel.locator("article").filter({ hasText: correctionReason });
  await expect(reviewCard).toHaveCount(1);
  await expect(reviewCard.getByLabel("Nota de revisión administrativa (no aplica)")).toHaveCount(0);
  await expect(reviewCard.getByRole("button", { name: /Registrar revisión (favorable|desfavorable)/ })).toHaveCount(0);
  const ownerNotifications = await page.request.get(new URL("/api/attendance/notifications?filter=unread", qr.baseUrl).toString());
  expect(ownerNotifications.status()).toBe(200);
  const ownerNotificationData = await ownerNotifications.json() as { items: Array<{ adjustment_id: string; event_type: string; href: string; company_id: string }> };
  const ownerNotificationItems = ownerNotificationData.items.filter((item) => item.adjustment_id === adjustmentId && item.event_type === "request_created");
  expect(ownerNotificationItems).toHaveLength(1);
  expect(ownerNotificationItems[0]!.company_id).toBe(companyA);
  expect(new URL(ownerNotificationItems[0]!.href, qr.baseUrl).searchParams.get("notificationAdjustment")).toBe(adjustmentId);
  await page.goto("/admin/notificaciones");
  const ownerNotificationCenter = page.getByRole("region", { name: "Notificaciones" });
  const ownerNotification = await attendanceNotificationForAdjustment(ownerNotificationCenter, adjustmentId, "notificationAdjustment");
  stage("owner notification API and DOM link matched");
  const targetOwnerNotificationLink = ownerNotification.link;
  await page.setViewportSize({ width: 1440, height: 1000 });
  await captureQR066Evidence(page, "owner-correction-notification");
  const targetOwnerNotification = ownerNotification.row;
  await expect(targetOwnerNotification).toContainText("Nueva propuesta de corrección");
  await targetOwnerNotificationLink.click();
  const ownerCorrectionPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  const ownerCorrectionCard = ownerCorrectionPanel.locator("article").filter({ hasText: correctionReason });
  await expect(ownerCorrectionCard).toHaveCount(1);

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, attempt.employeeEmail, attempt.employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.getByRole("button", { name: "Solicitudes y disputas" }).click();
  const employeePanel = page.getByRole("region", { name: "Solicitudes y disputas" });
  const employeeCorrectionCard = employeePanel.locator("article").filter({ hasText: correctionReason });
  await expect(employeeCorrectionCard).toHaveCount(1);
  const employeeAgreement = employeeCorrectionCard.getByRole("region", { name: "Acuerdo de corrección versión 1" });
  await expect(employeeAgreement.getByText("Pendiente de respuesta del empleado", { exact: true })).toBeVisible();
  await expect(employeeCorrectionCard.getByText("Entrada", { exact: true }).first()).toBeVisible();
  const employeeNotifications = await page.request.get(new URL("/api/attendance/notifications?filter=unread&pageSize=50", qr.baseUrl).toString());
  expect(employeeNotifications.status()).toBe(200);
  const employeeNotificationData = await employeeNotifications.json() as { items: Array<{ id: string; adjustment_id: string; event_type: string; company_id: string; read_at: string | null; href: string }>; total: number; unreadCount: number };
  expect(employeeNotificationData.unreadCount).toBe(1);
  expect(employeeNotificationData.total).toBe(1);
  expect(employeeNotificationData.unreadCount).toBe(employeeNotificationData.total);
  expect(employeeNotificationData.items.filter((item) => item.adjustment_id === adjustmentId).map((item) => item.event_type)).toEqual(["request_created"]);
  expect(employeeNotificationData.items.filter((item) => item.adjustment_id === adjustmentId)).toHaveLength(1);
  expect(employeeNotificationData.items.every((item) => item.company_id === companyA)).toBe(true);
  expect(new URL(employeeNotificationData.items[0]!.href, qr.baseUrl).searchParams.get("adjustmentId")).toBe(adjustmentId);
  const primaryNotificationId = employeeNotificationData.items[0]!.id;
  await page.getByRole("button", { name: "Notificaciones" }).click();
  const employeeNotificationsRegion = page.getByRole("region", { name: "Notificaciones" });
  await page.setViewportSize({ width: 390, height: 844 });
  await captureQR066Evidence(page, "employee-correction-notification");
  await expect(employeeNotificationsRegion.getByText(`${employeeNotificationData.unreadCount} sin leer`)).toBeVisible();
  const primaryNotification = await attendanceNotificationForAdjustment(employeeNotificationsRegion, adjustmentId);
  stage("employee notification API and DOM link matched");
  const primaryNotificationRow = primaryNotification.row;
  await observeNotificationHttp(page, testInfo, "owner-employee-flow");
  const notificationReadStartedAt = Date.now();
  logNotificationRead("owner-employee-flow", testInfo.retry, "request_started", { method: "PATCH", endpoint: "/api/attendance/notifications/:id" });
  const markPrimaryRead = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/notifications/${primaryNotificationId}`) && response.request().method() === "PATCH");
  await primaryNotificationRow.getByRole("button", { name: "Marcar leída" }).click();
  const markedPrimaryRead = await markPrimaryRead;
  expect(markedPrimaryRead.status()).toBe(200);
  const notificationReadHeaders = await markedPrimaryRead.allHeaders();
  logNotificationRead("owner-employee-flow", testInfo.retry, "response_headers", { status: markedPrimaryRead.status(), elapsedMs: Date.now() - notificationReadStartedAt, contentType: notificationReadHeaders["content-type"] ?? null, contentLength: notificationReadHeaders["content-length"] ?? null, transferEncoding: notificationReadHeaders["transfer-encoding"] ?? null, cacheControl: notificationReadHeaders["cache-control"] ?? null });
  await expect(employeeNotificationsRegion.getByText("0 sin leer")).toBeVisible();
  await expect(primaryNotificationRow.getByText("Leída", { exact: true })).toBeVisible();
  const markAllWhenEmpty = employeeNotificationsRegion.getByRole("button", { name: "Marcar todas como leídas" });
  await expect(markAllWhenEmpty).toBeDisabled();
  const primaryReadState = await page.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(primaryReadState.status()).toBe(200);
  const primaryReadData = await primaryReadState.json() as { items: Array<{ id: string; adjustment_id: string; read_at: string | null }>; unreadCount: number };
  expect(primaryReadData.unreadCount).toBe(0);
  expect(primaryReadData.items.filter((item) => item.id === primaryNotificationId && item.adjustment_id === adjustmentId && item.read_at)).toHaveLength(1);
  // Capture the browser-owned body while this document still owns the PATCH.
  // Chromium may evict the response resource when page.reload() navigates away.
  const notificationBodyError = await markedPrimaryRead.finished();
  logNotificationRead("owner-employee-flow", testInfo.retry, "response_body_finished", { elapsedMs: Date.now() - notificationReadStartedAt, error: notificationBodyError ? "body_not_complete" : null });
  expect(notificationBodyError).toBeNull();
  const markedPrimaryBody = await markedPrimaryRead.json() as { item: { id: string; read_at: string | null } };
  logNotificationRead("owner-employee-flow", testInfo.retry, "response_json_parsed", { elapsedMs: Date.now() - notificationReadStartedAt, itemPresent: Boolean(markedPrimaryBody.item), readAtPresent: Boolean(markedPrimaryBody.item?.read_at) });
  expect(markedPrimaryBody.item.id).toBe(primaryNotificationId);
  expect(markedPrimaryBody.item.read_at).toBeTruthy();
  await page.reload();
  await page.getByRole("button", { name: "Notificaciones" }).click();
  const reloadedPrimaryRegion = page.getByRole("region", { name: "Notificaciones" });
  const persistedPrimaryNotification = await attendanceNotificationForAdjustment(reloadedPrimaryRegion, adjustmentId);
  await expect(persistedPrimaryNotification.row.getByText("Leída", { exact: true })).toBeVisible();
  await expect(reloadedPrimaryRegion.getByRole("button", { name: "Marcar todas como leídas" })).toBeDisabled();
  const persistedPrimaryResponse = await page.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  const persistedPrimaryData = await persistedPrimaryResponse.json() as { items: Array<{ id: string; read_at: string | null }>; unreadCount: number };
  expect(persistedPrimaryResponse.status()).toBe(200);
  expect(persistedPrimaryData.unreadCount).toBe(0);
  expect(persistedPrimaryData.items.find((item) => item.id === primaryNotificationId)?.read_at).toBe(markedPrimaryBody.item.read_at);
  stage("individual notification read persisted after reload");
  await primaryNotification.link.click();
  await expect(page).toHaveURL(/tab=correcciones&adjustmentId=/);
  stage("integral Owner–Employee notification journey completed");
});

for (const mechanism of ["api", "browser-fetch", "click"] as const) {
  test(`QR-068 lee notificaciones por ${mechanism} con fixture y persistencia independientes`, async ({ page, qr }, testInfo) => {
    await runNotificationReadMechanism(page, qr, testInfo, mechanism);
  });
}

test("corrección y disputa recorren una disputa aislada que conserva evidencia original", async ({ page, qr }, testInfo) => {
  const retryFixtures = [
    { ownerEmail: qr.fixture("CORRECTION_DISPUTE_OWNER_EMAIL_RETRY_0"), ownerPassword: qr.fixture("CORRECTION_DISPUTE_OWNER_PASSWORD_RETRY_0"), employeeEmail: qr.fixture("CORRECTION_DISPUTE_EMPLOYEE_EMAIL_RETRY_0"), employeePassword: qr.fixture("CORRECTION_DISPUTE_EMPLOYEE_PASSWORD_RETRY_0"), sessionId: qr.fixture("CORRECTION_DISPUTE_SESSION_RETRY_0") },
    { ownerEmail: qr.fixture("CORRECTION_DISPUTE_OWNER_EMAIL_RETRY_1"), ownerPassword: qr.fixture("CORRECTION_DISPUTE_OWNER_PASSWORD_RETRY_1"), employeeEmail: qr.fixture("CORRECTION_DISPUTE_EMPLOYEE_EMAIL_RETRY_1"), employeePassword: qr.fixture("CORRECTION_DISPUTE_EMPLOYEE_PASSWORD_RETRY_1"), sessionId: qr.fixture("CORRECTION_DISPUTE_SESSION_RETRY_1") },
  ];
  expect(testInfo.retry).toBeLessThan(retryFixtures.length);
  const retryFixture = retryFixtures[testInfo.retry]!;
  const sessionId = retryFixture.sessionId;
  const companyId = qr.fixture("COMPANY_A_ID");

  await qr.signIn(page, retryFixture.ownerEmail, retryFixture.ownerPassword);
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, retryFixture.employeeEmail, retryFixture.employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);

  const historyResponse = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(historyResponse.status()).toBe(200);
  const history = await historyResponse.json() as { items: Array<{ id: string; events: Array<{ id: string; event_type: string; occurred_at: string }>; correctionApplied: boolean }> };
  const original = history.items.find((item) => item.id === sessionId);
  expect(original).toBeTruthy();
  expect(original!.events.map((event) => event.event_type)).toEqual(["clock_in", "clock_out"]);
  const originalEvents = original!.events;
  const correctionReason = `QR-067.9 disputa sintética independiente ${sessionId}.`;
  const proposedEvents = originalEvents.map((event) => ({
    event_type: event.event_type,
    occurred_at: event.event_type === "clock_out" ? new Date(Date.parse(event.occurred_at) + 60_000).toISOString() : event.occurred_at,
  }));
  const proposalResponse = await page.request.post(new URL("/api/employee/adjustments", qr.baseUrl).toString(), {
    headers: { Origin: qr.baseUrl.origin, "Content-Type": "application/json" },
    data: { requestId: crypto.randomUUID(), sessionId, reason: correctionReason, proposedEvents },
  });
  expect(proposalResponse.status()).toBe(201);
  const proposal = await proposalResponse.json() as { item: { id: string }; correctionApplied: boolean };
  expect(proposal.correctionApplied).toBe(false);
  const employeeAdjustmentListResponse = await page.request.get(new URL(`/api/employee/adjustments?companyId=${companyId}`, qr.baseUrl).toString());
  expect(employeeAdjustmentListResponse.status()).toBe(200);
  const employeeAdjustmentList = await employeeAdjustmentListResponse.json() as { items: Array<{ adjustmentId: string; agreement?: { proposerParty: string; proposalVersion: number } }> };
  const persistedProposal = employeeAdjustmentList.items.find((item) => item.adjustmentId === proposal.item.id);
  expect(persistedProposal?.agreement).toMatchObject({ proposerParty: "employee", proposalVersion: 1 });
  const pendingHistoryResponse = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(pendingHistoryResponse.status()).toBe(200);
  const pendingHistory = await pendingHistoryResponse.json() as typeof history;
  expect(pendingHistory.items.find((item) => item.id === sessionId)).toMatchObject({ events: originalEvents, correctionApplied: false });

  await page.getByRole("button", { name: "Solicitudes y disputas" }).click();
  const employeePanel = page.getByRole("region", { name: "Solicitudes y disputas" });
  const employeeCorrectionCard = employeePanel.locator("article").filter({ hasText: correctionReason });
  await expect(employeeCorrectionCard).toHaveCount(1);
  await expect(employeeCorrectionCard.getByRole("region", { name: "Acuerdo de corrección versión 1" }).getByText("Pendiente de respuesta del Owner", { exact: true })).toBeVisible();
  await employeeCorrectionCard.getByLabel("Presentar inconformidad").fill("No estoy de acuerdo con los cambios propuestos para mi jornada.");
  page.once("dialog", (dialog) => void dialog.accept());
  const disputeResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/attendance/disputes") && response.request().method() === "POST");
  await employeeCorrectionCard.getByRole("button", { name: "Enviar inconformidad" }).click();
  const disputeResponse = await disputeResponsePromise;
  expect(disputeResponse.status()).toBe(201);
  const disputeCreated = await disputeResponse.json() as { disputeId: string };
  expect(disputeCreated.disputeId).toMatch(/^[0-9a-f-]{36}$/i);
  const persistedDisputeResponse = await page.request.get(new URL(`/api/attendance/disputes?adjustmentId=${proposal.item.id}`, qr.baseUrl).toString());
  expect(persistedDisputeResponse.status()).toBe(200);
  const persistedDispute = await persistedDisputeResponse.json() as { item: { dispute: { id: string; status: string }; statements: Array<{ kind: string; statement: string }>; agreement?: { proposerParty: string; proposalVersion: number } } };
  expect(persistedDispute.item).toMatchObject({ dispute: { id: disputeCreated.disputeId, status: "open" }, agreement: { proposerParty: "employee", proposalVersion: 1 } });
  expect(persistedDispute.item.statements).toContainEqual(expect.objectContaining({ kind: "initial", statement: "No estoy de acuerdo con los cambios propuestos para mi jornada." }));
  await expect(employeePanel.getByText(/disputa permanece abierta; no modifica tu asistencia/i)).toBeVisible();
  await expect(employeeCorrectionCard.getByText(/Disputa abierta\. Nadie puede cerrarla/i)).toBeVisible();

  await employeeCorrectionCard.getByLabel("Añadir aclaración").fill("Añado una aclaración complementaria.");
  page.once("dialog", (dialog) => void dialog.accept());
  const clarificationPromise = page.waitForResponse((response) => response.url().includes("/statements") && response.request().method() === "POST");
  await employeeCorrectionCard.getByRole("button", { name: "Enviar aclaración" }).click();
  const clarificationResponse = await clarificationPromise;
  expect(clarificationResponse.status()).toBe(201);
  const clarificationBody = await clarificationResponse.json() as { statementId: string };
  expect(clarificationBody.statementId).toMatch(/^[0-9a-f-]{36}$/i);
  await expect(employeeCorrectionCard.getByText(/Aclaración: Añado una aclaración complementaria/)).toBeVisible();
  await expect(employeePanel.getByText(/No responder no significa aceptar/)).toBeVisible();
  const foreignEvidence = await page.request.get(new URL(`/api/attendance/disputes?adjustmentId=${qr.fixture("FOREIGN_ADJUSTMENT_ID")}`, qr.baseUrl).toString());
  expect([403, 404]).toContain(foreignEvidence.status());
  const historyAfterDispute = await page.request.get(new URL("/api/employee/history?period=historical&pageSize=100", qr.baseUrl).toString());
  expect(historyAfterDispute.status()).toBe(200);
  const historyAfterDisputeData = await historyAfterDispute.json() as typeof history;
  expect(historyAfterDisputeData.items.find((item) => item.id === sessionId)).toMatchObject({ events: originalEvents, correctionApplied: false });

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: testInfo.outputPath("qr-022-disputas-trabajador-movil.png"), fullPage: true });
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, retryFixture.ownerEmail, retryFixture.ownerPassword);
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const ownerPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  const ownerDisputeCard = ownerPanel.locator("article").filter({ hasText: correctionReason });
  await expect(ownerDisputeCard).toHaveCount(1);
  await expect(ownerDisputeCard.getByText("Disputa abierta · no puede cerrarse", { exact: false })).toBeVisible();
  await expect(ownerDisputeCard.getByText("No estoy de acuerdo con los cambios propuestos", { exact: false })).toBeVisible();
  await expect(ownerDisputeCard.getByRole("region", { name: "Evidencia original" })).toContainText("Entrada");
  await expect(ownerPanel.getByText(/no puede cerrarse desde esta interfaz/i)).toBeVisible();
  const deleteAttempt = await page.request.delete(new URL(`/api/attendance/disputes/${proposal.item.id}`, qr.baseUrl).toString());
  expect([404, 405]).toContain(deleteAttempt.status());
  const ownerNotifications = await page.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(ownerNotifications.status()).toBe(200);
  const ownerNotificationData = await ownerNotifications.json() as { items: Array<{ adjustment_id: string; event_type: string; company_id: string }> };
  const disputeEvents = ownerNotificationData.items.filter((item) => item.adjustment_id === proposal.item.id && item.event_type !== "request_created");
  expect(disputeEvents.map((item) => item.event_type).sort()).toEqual(["dispute_opened", "dispute_statement_added", "dispute_statement_added"]);
  expect(disputeEvents.every((item) => item.company_id === companyId)).toBe(true);
  await page.goto("/admin/notificaciones");
  const notifications = page.getByRole("region", { name: "Notificaciones" });
  await expect(notifications.getByText("Se abrió una disputa laboral")).toBeVisible();
  await expect(notifications.getByText("Se actualizó el historial de disputa")).toHaveCount(2);
  const markEverything = await page.request.post(new URL("/api/attendance/notifications/read-all", qr.baseUrl).toString(), { headers: { Origin: qr.baseUrl.origin } });
  expect(markEverything.status()).toBe(200);
  const cleared = await page.request.get(new URL("/api/attendance/notifications?filter=unread", qr.baseUrl).toString());
  expect((await cleared.json() as { total: number }).total).toBe(0);
});

test("corrección y disputa recorren la lectura colectiva de dos notificaciones legítimas", async ({ page, qr }, testInfo) => {
  const companyId = qr.fixture("COMPANY_A_ID");
  const retryFixtures = [
    { ownerEmail: qr.fixture("CORRECTION_COLLECTIVE_OWNER_EMAIL_RETRY_0"), ownerPassword: qr.fixture("CORRECTION_COLLECTIVE_OWNER_PASSWORD_RETRY_0"), employeeEmail: qr.fixture("CORRECTION_COLLECTIVE_EMPLOYEE_EMAIL_RETRY_0"), employeePassword: qr.fixture("CORRECTION_COLLECTIVE_EMPLOYEE_PASSWORD_RETRY_0"), selected: [qr.fixture("CORRECTION_COLLECTIVE_SESSION_A_RETRY_0"), qr.fixture("CORRECTION_COLLECTIVE_SESSION_B_RETRY_0")] },
    { ownerEmail: qr.fixture("CORRECTION_COLLECTIVE_OWNER_EMAIL_RETRY_1"), ownerPassword: qr.fixture("CORRECTION_COLLECTIVE_OWNER_PASSWORD_RETRY_1"), employeeEmail: qr.fixture("CORRECTION_COLLECTIVE_EMPLOYEE_EMAIL_RETRY_1"), employeePassword: qr.fixture("CORRECTION_COLLECTIVE_EMPLOYEE_PASSWORD_RETRY_1"), selected: [qr.fixture("CORRECTION_COLLECTIVE_SESSION_A_RETRY_1"), qr.fixture("CORRECTION_COLLECTIVE_SESSION_B_RETRY_1")] },
  ];
  expect(testInfo.retry).toBeLessThan(retryFixtures.length);
  const attempt = retryFixtures[testInfo.retry]!;
  const selected = attempt.selected;

  await qr.signIn(page, attempt.employeeEmail, attempt.employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);
  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, attempt.ownerEmail, attempt.ownerPassword);
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await clearSyntheticUnreadNotifications(page, qr.baseUrl);
  const before = await page.request.get(new URL("/api/attendance/notifications?filter=unread&pageSize=50", qr.baseUrl).toString());
  expect(before.status()).toBe(200);
  expect((await before.json() as { unreadCount: number }).unreadCount).toBe(0);

  const adjustmentIds: string[] = [];
  for (const [index, sessionId] of selected.entries()) {
    const originalResponse = await page.request.get(new URL(`/api/attendance/${sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
    expect(originalResponse.status()).toBe(200);
    const original = await originalResponse.json() as { events: Array<{ event_type: string; occurred_at: string }> };
    expect(original.events.map((event) => event.event_type)).toEqual(["clock_in", "clock_out"]);
    const proposedEvents = original.events.map((event) => ({
      event_type: event.event_type,
      occurred_at: event.event_type === "clock_out"
        ? new Date(Date.parse(event.occurred_at) + 60_000).toISOString()
        : event.occurred_at,
    }));
    const proposalResponse = await page.request.post(new URL("/api/attendance/adjustments", qr.baseUrl).toString(), {
      headers: { Origin: qr.baseUrl.origin, "Content-Type": "application/json" },
      data: {
        requestId: crypto.randomUUID(),
        sessionId,
        reason: `QR-067.6 propuesta legítima de notificación colectiva ${index + 1} ${sessionId}.`,
        proposedEvents,
      },
    });
    expect(proposalResponse.status()).toBe(201);
    const proposal = await proposalResponse.json() as { item: { id: string }; correctionApplied: boolean };
    expect(proposal.correctionApplied).toBe(false);
    adjustmentIds.push(proposal.item.id);
  }

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, attempt.employeeEmail, attempt.employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  const unread = await page.request.get(new URL("/api/attendance/notifications?filter=unread&pageSize=50", qr.baseUrl).toString());
  expect(unread.status()).toBe(200);
  const unreadData = await unread.json() as { items: Array<{ id: string; adjustment_id: string; event_type: string; company_id: string; read_at: string | null }>; total: number; unreadCount: number };
  expect(unreadData.unreadCount).toBe(2);
  expect(unreadData.total).toBe(2);
  const expectedNotifications = unreadData.items.filter((item) => adjustmentIds.includes(item.adjustment_id));
  expect(expectedNotifications).toHaveLength(2);
  expect(new Set(expectedNotifications.map((item) => item.adjustment_id))).toEqual(new Set(adjustmentIds));
  expect(new Set(expectedNotifications.map((item) => item.id)).size).toBe(2);
  expect(expectedNotifications.every((item) => item.event_type === "request_created" && item.company_id === companyId && item.read_at === null)).toBe(true);

  await page.getByRole("button", { name: "Notificaciones" }).click();
  const region = page.getByRole("region", { name: "Notificaciones" });
  await expect(region.getByText("2 sin leer")).toBeVisible();
  for (const adjustmentId of adjustmentIds) {
    const { row } = await attendanceNotificationForAdjustment(region, adjustmentId);
    await expect(row.getByText("Nueva propuesta de corrección")).toBeVisible();
    await expect(row.getByText("Notificación sin leer")).toBeAttached();
  }

  const collectiveResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/attendance/notifications/read-all") && response.request().method() === "POST");
  await region.getByRole("button", { name: "Marcar todas como leídas" }).click();
  const collectiveResponse = await collectiveResponsePromise;
  expect(collectiveResponse.status()).toBe(200);
  expect((await collectiveResponse.json() as { marked: number }).marked).toBe(2);
  await expect(region.getByText("0 sin leer")).toBeVisible();
  await expect(region.getByRole("button", { name: "Marcar todas como leídas" })).toBeDisabled();
  const after = await page.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(after.status()).toBe(200);
  const afterData = await after.json() as { items: Array<{ id: string; adjustment_id: string; read_at: string | null }>; unreadCount: number };
  expect(afterData.unreadCount).toBe(0);
  for (const item of expectedNotifications) {
    const persisted = afterData.items.filter((candidate) => candidate.id === item.id && candidate.adjustment_id === item.adjustment_id);
    expect(persisted).toHaveLength(1);
    expect(persisted[0]!.read_at).toBeTruthy();
    const { row } = await attendanceNotificationForAdjustment(region, item.adjustment_id);
    await expect(row.getByText("Leída", { exact: true })).toBeVisible();
  }

  await page.reload();
  await page.getByRole("button", { name: "Notificaciones" }).click();
  const reloadedRegion = page.getByRole("region", { name: "Notificaciones" });
  await expect(reloadedRegion.getByText("0 sin leer")).toBeVisible();
  await expect(reloadedRegion.getByRole("button", { name: "Marcar todas como leídas" })).toBeDisabled();
  const afterReload = await page.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(afterReload.status()).toBe(200);
  const afterReloadData = await afterReload.json() as { items: Array<{ id: string; adjustment_id: string; read_at: string | null }>; unreadCount: number };
  expect(afterReloadData.unreadCount).toBe(0);
  for (const adjustmentId of adjustmentIds) {
    const { row } = await attendanceNotificationForAdjustment(reloadedRegion, adjustmentId);
    await expect(row.getByText("Leída", { exact: true })).toBeVisible();
  }
  for (const item of expectedNotifications) {
    expect(afterReloadData.items.filter((candidate) => candidate.id === item.id && candidate.adjustment_id === item.adjustment_id && candidate.read_at)).toHaveLength(1);
  }
});

test("QR-065.8 Supervisor propone correcciones en su alcance sin aceptar ni aplicar acuerdos", async ({ page, browser, qr }, testInfo) => {
  const companyId = qr.fixture("COMPANY_A_ID");
  const branchId = qr.fixture("BRANCH_A_ID");
  const employeeId = qr.fixture("EMPLOYEE_A_ID");
  const sessionId = [qr.fixture("CORRECTION_SUPERVISOR_SESSION_RETRY_0"), qr.fixture("CORRECTION_SUPERVISOR_SESSION_RETRY_1")][testInfo.retry];
  await page.setViewportSize({ width: 390, height: 844 });
  await qr.signIn(page, qr.fixture("SUPERVISOR_EMAIL"), qr.fixture("SUPERVISOR_PASSWORD"));
  await expect(page).toHaveURL(/\/scanner(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Escáner del supervisor" })).toBeVisible();
  const panel = page.locator('section[aria-labelledby="supervisor-corrections-heading"]');
  await expect(panel).toBeAttached();
  await panel.getByText("Solicitudes de corrección", { exact: true }).click();
  await panel.getByLabel("Sucursal de corrección").selectOption(branchId);
  await panel.getByLabel("Buscar empleado para corrección").fill("employee-a");
  await expect(panel.getByLabel("Empleado para corrección", { exact: true }).locator(`option[value="${employeeId}"]`)).toHaveCount(1);
  await panel.getByLabel("Empleado para corrección", { exact: true }).selectOption(employeeId);
  await expect(panel.getByLabel("Jornada para corregir").locator(`option[value="${sessionId}"]`)).toHaveCount(1);
  await panel.getByLabel("Jornada para corregir").selectOption(sessionId);
  const reason = `QR-065.8 Supervisor propone una corrección dentro de su sucursal autorizada ${sessionId}.`;
  await panel.getByLabel("Motivo de propuesta del Supervisor").fill(reason);
  const proposalHeading = panel.getByRole("heading", { name: /^Propuesta para / });
  await expect(proposalHeading).toHaveCount(1);
  const form = proposalHeading.locator("xpath=..");
  for (const label of ["Fecha de Entrada", "Hora de Entrada", "Fecha de Salida", "Hora de Salida"]) {
    await expect(form.getByLabel(label, { exact: true })).toHaveCount(1);
  }
  await expect(form.getByRole("region", { name: "Vista previa de la propuesta" })).toBeVisible();
  const screenshotPath = process.env.QR0658_SCREENSHOT_PATH ?? testInfo.outputPath("qr0658-supervisor-corrections-mobile.png");
  await panel.screenshot({ path: screenshotPath, style: 'header { position: static !important; } nav[aria-label="Navegación móvil"] { display: none !important; } nextjs-portal { display: none !important; }' });
  page.once("dialog", (dialog) => void dialog.accept());
  const createResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/supervisor/attendance-adjustments") && response.request().method() === "POST");
  await panel.getByRole("button", { name: "Proponer corrección" }).click();
  const createdResponse = await createResponsePromise;
  expect(createdResponse.status()).toBe(201);
  const created = await createdResponse.json() as { item: { id: string; proposer_party: string; proposal_version: number; proposal_hash: string }; correctionApplied: boolean };
  expect(created.item.proposer_party).toBe("supervisor");
  expect(created.correctionApplied).toBe(false);
  const statusResponse = await page.request.get(new URL(`/api/supervisor/attendance-adjustments?branchId=${branchId}&employeeId=${employeeId}`, qr.baseUrl).toString());
  expect(statusResponse.status()).toBe(200);
  const statusPayload = await statusResponse.json() as { items: Array<Record<string, unknown>> };
  const statusItem = statusPayload.items.find((item) => item.id === created.item.id);
  expect(statusItem).toMatchObject({ proposerParty: "supervisor", applied: false, employeeDecision: null, ownerDecision: null });
  expect(statusItem).not.toHaveProperty("reason");
  expect(statusItem).not.toHaveProperty("proposedEvents");

  const sessionContextResponse = await page.request.get(new URL(`/api/supervisor/attendance-adjustments?branchId=${branchId}&employeeId=${employeeId}`, qr.baseUrl).toString());
  expect(sessionContextResponse.status()).toBe(200);
  const sessionContext = await sessionContextResponse.json() as { sessions: Array<{ session_id: string; events: Array<{ event_type: string; occurred_at: string }> }> };
  const sourceSession = sessionContext.sessions.find((item) => item.session_id === sessionId);
  expect(sourceSession?.events.length).toBeGreaterThanOrEqual(2);
  const concurrentEvents = sourceSession!.events.map(({ event_type, occurred_at }) => ({ event_type, occurred_at }));
  const concurrentSubmissions = await Promise.all([1, 2].map((index) => page.request.post(
    new URL("/api/supervisor/attendance-adjustments", qr.baseUrl).toString(),
    { data: { sourceKind: "recorded_session", requestId: crypto.randomUUID(), sessionId, reason: `QR-065.8 carrera de propuestas sintéticas ${index} ${sessionId}.`, proposedEvents: concurrentEvents } },
  )));
  expect(concurrentSubmissions.map((response) => response.status()).sort()).toEqual([201, 201]);
  const concurrentItems = await Promise.all(concurrentSubmissions.map(async (response) => (await response.json() as { item: { id: string; proposal_version: number; proposer_party: string }; correctionApplied: boolean })));
  expect(concurrentItems.every(({ item, correctionApplied }) => item.proposer_party === "supervisor" && !correctionApplied)).toBe(true);
  const concurrentVersions = concurrentItems.map(({ item }) => item.proposal_version).sort((a, b) => a - b);
  expect(concurrentVersions).toEqual([created.item.proposal_version + 1, created.item.proposal_version + 2]);
  const latestStatusResponse = await page.request.get(new URL(`/api/supervisor/attendance-adjustments?branchId=${branchId}&employeeId=${employeeId}`, qr.baseUrl).toString());
  expect(latestStatusResponse.status()).toBe(200);
  const latestItems = (await latestStatusResponse.json() as { items: Array<Record<string, unknown>> }).items;
  for (const { item } of concurrentItems) {
    expect(latestItems.find((entry) => entry.id === item.id)).toMatchObject({ superseded: item.proposal_version !== concurrentVersions[1], applied: false });
  }
  await panel.getByLabel("Buscar empleado para corrección").fill("employee-a-refresh");
  await expect(panel.getByText(/Versión sustituida · requiere una propuesta vigente/u).first()).toBeVisible();
  await panel.getByLabel("Buscar empleado para corrección").fill("employee-a");
  await expect(panel.getByLabel("Empleado para corrección", { exact: true }).locator(`option[value="${employeeId}"]`)).toHaveCount(1);
  await panel.getByLabel("Empleado para corrección", { exact: true }).selectOption(employeeId);
  await expect(panel.getByText(/Versión sustituida · requiere una propuesta vigente/u).first()).toBeVisible();
  const supersededScreenshotPath = process.env.QR0658_SCREENSHOT_PATH?.replace(/\.png$/u, "-superseded-mobile.png")
    ?? testInfo.outputPath("qr0658-supervisor-corrections-superseded-mobile.png");
  await panel.screenshot({ path: supersededScreenshotPath, style: 'header { position: static !important; } nav[aria-label="Navegación móvil"] { display: none !important; } nextjs-portal { display: none !important; }' });

  const foreignBranch = await page.request.get(new URL(`/api/supervisor/attendance-adjustments?branchId=${qr.fixture("BRANCH_B_ID")}`, qr.baseUrl).toString());
  expect(foreignBranch.status()).toBe(403);
  const agreementAttempt = await page.request.post(new URL(`/api/attendance/adjustments/${created.item.id}/agreement`, qr.baseUrl).toString(), {
    data: { proposalVersion: created.item.proposal_version, proposalHash: created.item.proposal_hash, decision: "accepted", idempotencyKey: crypto.randomUUID() },
  });
  expect(agreementAttempt.status()).toBe(403);

  await panel.getByLabel("Proponer jornada de un día sin sesión original").check();
  const noSourceDate = await page.evaluate((retry) => {
    const date = new Date(`${new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date())}T12:00:00Z`);
    date.setUTCDate(date.getUTCDate() - 45 - retry);
    return date.toISOString().slice(0, 10);
  }, testInfo.retry);
  await panel.getByLabel("Fecha laboral propuesta").fill(noSourceDate);
  const noSourceProposalHeading = panel.getByRole("heading", { name: /^Propuesta para / });
  await expect(noSourceProposalHeading).toHaveCount(1);
  const noSourceProposalEditor = noSourceProposalHeading.locator("xpath=..");
  // Regression QR-068.8: the legacy Supervisor editor must render each field
  // once, including when preparation modes are disabled. Never pick a duplicate.
  for (const label of ["Fecha de Entrada", "Hora de Entrada", "Fecha de Salida", "Hora de Salida"]) {
    const input = noSourceProposalEditor.getByLabel(label, { exact: true });
    await expect(input).toHaveCount(1);
    await expect(input).toBeEnabled();
  }
  await noSourceProposalEditor.getByLabel("Fecha de Entrada", { exact: true }).fill(noSourceDate);
  await noSourceProposalEditor.getByLabel("Hora de Entrada", { exact: true }).fill("09:00");
  await noSourceProposalEditor.getByLabel("Fecha de Salida", { exact: true }).fill(noSourceDate);
  await noSourceProposalEditor.getByLabel("Hora de Salida", { exact: true }).fill("17:00");
  await noSourceProposalEditor.getByLabel("Motivo de propuesta del Supervisor").fill(`QR-065.8 Supervisor declara jornada sin registros originales, pendiente de acuerdo bilateral ${noSourceDate}.`);
  page.once("dialog", (dialog) => void dialog.accept());
  const noSourcePromise = page.waitForResponse((response) => response.url().endsWith("/api/supervisor/attendance-adjustments") && response.request().method() === "POST");
  await noSourceProposalEditor.getByRole("button", { name: "Proponer corrección" }).click();
  const noSourceResponse = await noSourcePromise;
  expect(noSourceResponse.status()).toBe(201);
  const noSource = await noSourceResponse.json() as { item: { id: string; proposerParty: string; originalEvidence: string }; correctionApplied: boolean };
  expect(noSource.item.proposerParty).toBe("supervisor");
  expect(noSource.item.originalEvidence).toBe("none");
  expect(noSource.correctionApplied).toBe(false);
  const noSourceStatuses = await page.request.get(new URL(`/api/supervisor/attendance-adjustments?branchId=${branchId}&employeeId=${employeeId}`, qr.baseUrl).toString());
  expect(noSourceStatuses.status()).toBe(200);
  const noSourceItems = (await noSourceStatuses.json() as { items: Array<Record<string, unknown>> }).items;
  expect(noSourceItems.find((item) => item.id === noSource.item.id)).toMatchObject({ sourceKind: "no_original_session", proposerParty: "supervisor", applied: false, employeeDecision: null, ownerDecision: null });

  const ownerContext = await browser.newContext();
  await qr.guardBrowserOrigins(ownerContext);
  const ownerPage = await ownerContext.newPage();
  await qr.signIn(ownerPage, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(ownerPage).toHaveURL(/\/admin(?:\?|$)/);
  const ownerNotifications = await ownerPage.request.get(new URL("/api/attendance/notifications?filter=all&pageSize=50", qr.baseUrl).toString());
  expect(ownerNotifications.status()).toBe(200);
  const notificationPayload = await ownerNotifications.json() as { items: Array<{ adjustment_id: string; company_id: string }> };
  expect(notificationPayload.items.some((item) => item.adjustment_id === created.item.id && item.company_id === companyId)).toBe(true);
  for (const { item } of concurrentItems) expect(notificationPayload.items.some((notification) => notification.adjustment_id === item.id && notification.company_id === companyId)).toBe(true);
  expect(notificationPayload.items.some((item) => item.adjustment_id === noSource.item.id && item.company_id === companyId)).toBe(true);
  await ownerContext.close();
});

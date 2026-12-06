import { expect, test } from "./fixtures/qr005-test";

test("QR-065.5 jornada sin sesión queda pendiente hasta acuerdo y conserva su origen declarado", async ({ page, qr }) => {
  const employeeEmail = qr.fixture("EMPLOYEE_EMAIL");
  const employeePassword = qr.fixture("EMPLOYEE_PASSWORD");
  const companyId = qr.fixture("COMPANY_A_ID");
  await qr.signIn(page, employeeEmail, employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.getByRole("button", { name: "Historial laboral" }).click();

  const localToday = await page.evaluate(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Mexico_City" }).format(new Date()));
  const workDateValue = new Date(`${localToday}T12:00:00Z`);
  workDateValue.setUTCDate(workDateValue.getUTCDate() - 40);
  const workDate = workDateValue.toISOString().slice(0, 10);
  const caseForm = page.locator("details").filter({ hasText: "Solicitar una jornada de un día sin registro original" });
  await caseForm.getByText("Solicitar una jornada de un día sin registro original", { exact: true }).click();
  await caseForm.getByLabel("Fecha laboral").fill(workDate);
  const localTimestamp = (time: string) => `${workDate}T${time}-06:00`;
  for (const [index, time] of ["09:00:00", "17:00:00"].entries()) {
    await caseForm.getByLabel(`Fecha y hora del movimiento ${index + 1}`).fill(localTimestamp(time));
  }
  await caseForm.getByLabel("Motivo obligatorio").fill("QR-065.5 jornada declarada sin evidencia de escaneo original.");
  page.once("dialog", (dialog) => void dialog.accept());
  const requestPromise = page.waitForResponse((response) => response.url().endsWith("/api/employee/adjustments") && response.request().method() === "POST");
  await caseForm.getByRole("button", { name: "Enviar para acuerdo" }).click();
  const requestResponse = await requestPromise;
  expect(requestResponse.status()).toBe(201);
  const created = await requestResponse.json() as { item: { id: string; sessionId: string; originalEvidence: string; timezoneSource: string }; correctionApplied: boolean };
  expect(created.correctionApplied).toBe(false);
  expect(created.item.originalEvidence).toBe("none");
  expect(["historical_assignment", "current_employee_branch_unverified_historically"]).toContain(created.item.timezoneSource);
  await expect(caseForm.getByRole("status")).toContainText(/no se incorporará al historial laboral/i);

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
  const card = ownerPanel.locator("article").filter({ hasText: "Jornada declarada mediante corrección · no existen movimientos originales de QR" });
  await expect(card).toBeVisible();
  await expect(card.getByText("Evidencia original · no disponible")).toBeVisible();
  await expect(card.getByText("Movimientos propuestos (declaración)")).toBeVisible();
  const employeeDossierUrl = new URL(`/api/attendance/employees/${qr.fixture("EMPLOYEE_A_ID")}`, qr.baseUrl);
  employeeDossierUrl.searchParams.set("branchId", qr.fixture("BRANCH_A_ID"));
  const pendingDossierResponse = await page.request.get(employeeDossierUrl.toString());
  expect(pendingDossierResponse.status()).toBe(200);
  const pendingDossier = await pendingDossierResponse.json() as { item: { coverage: { firstWorkDate: string | null } } };
  expect(pendingDossier.item.coverage.firstWorkDate).not.toBe(workDate);
  const ownerForm = ownerPanel.locator("details").filter({ hasText: "Crear solicitud de corrección" });
  await ownerForm.locator("summary").click();
  await ownerForm.getByLabel("Tipo de caso").selectOption("no_original_session");
  await ownerForm.getByLabel("Sucursal autorizada").selectOption(qr.fixture("BRANCH_A_ID"));
  const employeePicker = ownerForm.getByLabel("Filtrar solicitudes por empleado");
  await expect(employeePicker.locator(`option[value="${qr.fixture("EMPLOYEE_A_ID")}"]`)).toHaveCount(1);
  await employeePicker.selectOption(qr.fixture("EMPLOYEE_A_ID"));
  const ownerWorkDateValue = new Date(`${workDate}T12:00:00Z`);
  ownerWorkDateValue.setUTCDate(ownerWorkDateValue.getUTCDate() - 2);
  const ownerWorkDate = ownerWorkDateValue.toISOString().slice(0, 10);
  await ownerForm.getByLabel("Fecha laboral").fill(ownerWorkDate);
  await ownerForm.getByLabel("Fecha y hora del movimiento 1").fill(`${ownerWorkDate}T09:30:00-06:00`);
  await ownerForm.getByLabel("Fecha y hora del movimiento 2").fill(`${ownerWorkDate}T17:00:00-06:00`);
  const ownerReason = "QR-065.5 Owner presenta una propuesta separada sin evidencia original.";
  await ownerForm.getByLabel("Motivo obligatorio").fill(ownerReason);
  const ownerFormReady = {
    employee: (await employeePicker.inputValue()) === qr.fixture("EMPLOYEE_A_ID"),
    branch: (await ownerForm.getByLabel("Sucursal autorizada").inputValue()) === qr.fixture("BRANCH_A_ID"),
    workDate: (await ownerForm.getByLabel("Fecha laboral").inputValue()) === ownerWorkDate,
    events: await ownerForm.getByLabel("Fecha y hora del movimiento 1").isEnabled() && (await ownerForm.getByLabel("Fecha y hora del movimiento 1").inputValue()).length > 0 && (await ownerForm.getByLabel("Fecha y hora del movimiento 2").inputValue()).length > 0,
  };
  expect(Object.values(ownerFormReady).every(Boolean)).toBe(true);
  const ownerProposalPromise = page.waitForResponse((response) => response.url().includes("/api/attendance/adjustments?") && response.request().method() === "POST");
  await ownerForm.getByRole("button", { name: "Registrar solicitud" }).click();
  const ownerProposalResponse = await ownerProposalPromise;
  expect(ownerProposalResponse.status()).toBe(201);
  const ownerProposal = await ownerProposalResponse.json() as { item: { originalEvidence: string; timezoneSource: string }; correctionApplied: boolean };
  expect(ownerProposal.item.originalEvidence).toBe("none");
  expect(["historical_assignment", "branch_timezone_at_request_unverified_historically"]).toContain(ownerProposal.item.timezoneSource);
  expect(ownerProposal.correctionApplied).toBe(false);
  await expect(ownerPanel.locator("article").filter({ hasText: ownerReason })).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  const acceptance = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${created.item.id}/agreement`) && response.request().method() === "POST");
  await card.getByRole("button", { name: "Aceptar propuesta del empleado" }).click();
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

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, employeeEmail, employeePassword);
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.getByRole("button", { name: "Historial laboral" }).click();
  const revisedForm = page.locator("details").filter({ hasText: "Solicitar una jornada de un día sin registro original" });
  await revisedForm.getByText("Solicitar una jornada de un día sin registro original", { exact: true }).click();
  await revisedForm.getByLabel("Fecha laboral").fill(workDate);
  await revisedForm.getByLabel("Fecha y hora del movimiento 1").fill(localTimestamp("09:15:00"));
  await revisedForm.getByLabel("Fecha y hora del movimiento 2").fill(localTimestamp("17:00:00"));
  await revisedForm.getByLabel("Motivo obligatorio").fill("QR-065.5 versión posterior acordada para corregir la declaración previa.");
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
  const ownerRevision = page.getByRole("region", { name: "Correcciones y disputas" }).locator("article").filter({ hasText: "QR-065.5 versión posterior acordada" });
  await expect(ownerRevision).toBeVisible();
  page.once("dialog", (dialog) => void dialog.accept());
  const revisionAcceptance = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${revised.item.id}/agreement`) && response.request().method() === "POST");
  await ownerRevision.getByRole("button", { name: "Aceptar propuesta del empleado" }).click();
  expect((await revisionAcceptance).status()).toBe(200);
  const revisedHistory = await page.request.get(new URL(`/api/attendance?companyId=${companyId}&period=historical&from=${workDate}&to=${workDate}&pageSize=50`, qr.baseUrl).toString());
  expect(revisedHistory.status()).toBe(200);
  const revisedRows = await revisedHistory.json() as { items: Array<{ session_id: string; sourceKind: string; resolution_version: number; effectiveEvents: Array<{ event_type: string; occurred_at: string }> }> };
  const projectedRows = revisedRows.items.filter((item) => item.session_id === created.item.sessionId);
  expect(projectedRows).toHaveLength(1);
  expect(projectedRows[0].sourceKind).toBe("agreed_correction");
  expect(projectedRows[0].effectiveEvents[0].occurred_at).toContain("T09:15:00");
  const ownerCorrectionsResponse = await page.request.get(new URL(`/api/attendance/adjustments?companyId=${companyId}`, qr.baseUrl).toString());
  expect(ownerCorrectionsResponse.status()).toBe(200);
  const ownerCorrections = await ownerCorrectionsResponse.json() as { items: Array<{ id: string; resolution: { resolution_version: number } | null }> };
  expect(ownerCorrections.items.find((item) => item.id === revised.item.id)?.resolution?.resolution_version).toBe(2);
});

test("QR-065.4 acuerdo bilateral aplica una versión exacta y conserva evidencia", async ({ page, qr, browser }) => {
  const companyId = qr.fixture("COMPANY_A_ID");
  const sessionId = qr.fixture("CORRECTION_AGREEMENT_SESSION_ID");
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
  const submit = await page.request.post(new URL("/api/employee/adjustments", qr.baseUrl).toString(), {
    headers: originHeaders,
    data: { requestId, sessionId, reason: "QR-065.4 E2E propone corregir la salida olvidada.", proposedEvents: proposalEvents },
  });
  expect(submit.status()).toBe(201);
  const submitted = await submit.json() as { item: { id: string; proposal_version: number; proposal_hash: string }; correctionApplied: boolean };
  expect(submitted.correctionApplied).toBe(false);

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const panel = page.getByRole("region", { name: "Correcciones y disputas" });
  const requestCard = panel.locator("article").filter({ hasText: "QR-065.4 E2E propone corregir la salida olvidada." });
  await expect(requestCard).toBeVisible();
  await expect(requestCard.getByText(/versión \(v1\)/i)).toBeVisible();

  page.once("dialog", (dialog) => void dialog.accept());
  const acceptanceRequest = page.waitForRequest((request) => request.url().endsWith(`/api/attendance/adjustments/${submitted.item.id}/agreement`) && request.method() === "POST");
  const acceptanceResponse = page.waitForResponse((response) => response.url().endsWith(`/api/attendance/adjustments/${submitted.item.id}/agreement`) && response.request().method() === "POST");
  await requestCard.getByRole("button", { name: "Aceptar propuesta del empleado" }).click();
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
  await expect(panel.getByText(new RegExp(`Acuerdo aplicado como resolución versionada ${applied.resolutionId}`))).toBeVisible();

  const detailResponse = await page.request.get(new URL(`/api/attendance/${sessionId}?companyId=${companyId}`, qr.baseUrl).toString());
  expect(detailResponse.status()).toBe(200);
  const detail = await detailResponse.json() as { events: Array<{ event_type: string; occurred_at: string }>; effectiveEvents: Array<{ event_type: string; occurred_at: string }>; correction: { applied: boolean; resolutionId: string | null } };
  expect(detail.correction).toMatchObject({ applied: true, resolutionId: applied.resolutionId });
  expect(detail.events.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })))
    .toEqual(rawEvents.map(({ event_type, occurred_at }) => ({ event_type, occurred_at })));
  expect(detail.effectiveEvents.find((event) => event.event_type === "clock_out")?.occurred_at).toBe(proposalEvents.find((event) => event.event_type === "clock_out")?.occurred_at);

  const employeeContext = await browser.newContext();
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
  await employeePage.getByRole("button", { name: "Historial laboral" }).click();
  const sessionDateLabel = new Intl.DateTimeFormat("es-MX", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(new Date(`${before!.local_work_date}T12:00:00Z`));
  const correctedCard = employeePage.locator("article:visible").filter({ hasText: sessionDateLabel }).filter({ hasText: "Corrección aplicada · proyección vigente" });
  await expect(correctedCard).toHaveCount(1);
  await expect(correctedCard.getByText("Movimientos originales", { exact: true })).toBeVisible();
  await expect(correctedCard.getByText("Proyección laboral aplicada", { exact: true })).toBeVisible();
  const pdf = await employeePage.request.get(new URL("/api/employee/history/export?format=pdf&period=historical", qr.baseUrl).toString());
  expect(pdf.status()).toBe(200);
  expect((await pdf.body()).subarray(0, 4).toString("ascii")).toBe("%PDF");
  const xlsx = await employeePage.request.get(new URL("/api/employee/history/export?format=xlsx&period=historical", qr.baseUrl).toString());
  expect(xlsx.status()).toBe(200);
  expect((await xlsx.body()).subarray(0, 2).toString("ascii")).toBe("PK");
  await employeeContext.close();
});

test("corrección y disputa recorren el Centro y el portal con Auth/Supabase local real", async ({ page, qr }, testInfo) => {
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);

  const companyA = qr.fixture("COMPANY_A_ID");
  const companyB = qr.fixture("COMPANY_B_ID");
  const recordsResponse = await page.request.get(new URL(`/api/attendance?companyId=${companyA}&period=historical&pageSize=50`, qr.baseUrl).toString());
  expect(recordsResponse.status()).toBe(200);
  const records = await recordsResponse.json() as { items: Array<{ session_id: string; employee: { id: string; employeeNumber: string } }> };
  expect(records.items.length).toBeGreaterThan(0);
  const sessionId = records.items[0].session_id;
  const originalResponse = await page.request.get(new URL(`/api/attendance/${sessionId}?companyId=${companyA}`, qr.baseUrl).toString());
  expect(originalResponse.status()).toBe(200);
  const original = await originalResponse.json() as { events: Array<{ id: string; event_type: string; occurred_at: string }>; session: { status: string; started_at: string; ended_at: string | null } };

  await page.goto("/admin/asistencias");
  const adminPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  await expect(adminPanel).toBeVisible();
  await adminPanel.getByLabel("Buscar empleado para filtrar solicitudes").fill(records.items[0].employee.employeeNumber);
  await expect(adminPanel.getByLabel("Filtrar solicitudes por empleado").locator(`option[value="${records.items[0].employee.id}"]`)).toBeAttached();
  await adminPanel.getByLabel("Filtrar solicitudes por empleado").selectOption(records.items[0].employee.id);
  await adminPanel.getByText("Crear solicitud de corrección").click();
  await adminPanel.getByLabel("Jornada autorizada").selectOption(sessionId);
  await expect(adminPanel.getByLabel("Tipo de movimiento 1")).toHaveValue("clock_in");
  await expect(adminPanel.getByLabel("Fecha y hora del movimiento 1")).toHaveValue(/(?:Z|[+-]\d{2}:\d{2})$/);
  await adminPanel.getByLabel("Motivo obligatorio").fill("Aclarar los movimientos originales de la jornada sintética.");
  const createResponsePromise = page.waitForResponse((response) => response.url().includes("/api/attendance/adjustments") && response.request().method() === "POST");
  await adminPanel.getByRole("button", { name: "Registrar solicitud" }).click();
  const createResponse = await createResponsePromise;
  expect(createResponse.status()).toBe(201);
  const createBody = await createResponse.json() as { item: { id: string; impact_classification: string }; correctionApplied: boolean };
  expect(createBody.correctionApplied).toBe(false);
  expect(["favorable", "neutral", "perjudicial", "indeterminada"]).toContain(createBody.item.impact_classification);
  const adjustmentId = createBody.item.id;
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

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const ownerPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  await expect(ownerPanel.getByText("Aclarar los movimientos originales", { exact: false }).first()).toBeVisible();
  await ownerPanel.getByLabel("Nota de revisión").fill("Revisión independiente de la solicitud por otra cuenta.");
  await ownerPanel.getByRole("button", { name: "Registrar revisión favorable" }).first().click();
  await expect(ownerPanel.getByText(/No se modificó ni aplicó el resultado laboral/)).toBeVisible();
  await expect(ownerPanel.locator("span").filter({ hasText: "Revisión favorable · no aplicada" }).last()).toBeVisible();
  const ownerNotifications = await page.request.get(new URL("/api/attendance/notifications?filter=unread", qr.baseUrl).toString());
  expect(ownerNotifications.status()).toBe(200);
  const ownerNotificationData = await ownerNotifications.json() as { items: Array<{ adjustment_id: string; event_type: string }> };
  expect(ownerNotificationData.items.filter((item) => item.adjustment_id === adjustmentId && item.event_type === "request_created")).toHaveLength(1);
  await page.goto("/admin/notificaciones");
  const ownerNotificationCenter = page.getByRole("region", { name: "Notificaciones" });
  const targetOwnerNotificationLink = ownerNotificationCenter.locator(`a[href*="notificationAdjustment=${adjustmentId}"]`);
  await expect(targetOwnerNotificationLink).toHaveCount(1);
  const targetOwnerNotification = targetOwnerNotificationLink.locator("xpath=ancestor::li[1]");
  await expect(targetOwnerNotification).toContainText("Nueva solicitud de corrección vinculada a tu alcance.");
  await targetOwnerNotificationLink.click();
  await expect(page.getByRole("region", { name: "Correcciones y disputas" }).getByText("Aclarar los movimientos originales", { exact: false }).first()).toBeVisible();

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await page.getByRole("button", { name: "Solicitudes y disputas" }).click();
  const employeePanel = page.getByRole("region", { name: "Solicitudes y disputas" });
  await expect(employeePanel.getByText("Aclarar los movimientos originales", { exact: false }).first()).toBeVisible();
  await expect(employeePanel.getByText(/Revisión administrativa favorable · no aplicada/)).toBeVisible();
  await expect(employeePanel.getByText("Entrada", { exact: true }).first()).toBeVisible();
  const employeeNotifications = await page.request.get(new URL("/api/attendance/notifications", qr.baseUrl).toString());
  expect(employeeNotifications.status()).toBe(200);
  const employeeNotificationData = await employeeNotifications.json() as { items: Array<{ adjustment_id: string; event_type: string; company_id: string }>; unreadCount: number };
  expect(employeeNotificationData.items.filter((item) => item.adjustment_id === adjustmentId).map((item) => item.event_type).sort()).toEqual(["request_created", "request_reviewed"]);
  expect(employeeNotificationData.items.every((item) => item.company_id === companyA)).toBe(true);
  expect(employeeNotificationData.unreadCount).toBeGreaterThanOrEqual(2);
  await page.getByRole("button", { name: "Notificaciones" }).click();
  const employeeNotificationsRegion = page.getByRole("region", { name: "Notificaciones" });
  await expect(employeeNotificationsRegion.getByText(`${employeeNotificationData.unreadCount} sin leer`)).toBeVisible();
  await employeeNotificationsRegion.getByRole("button", { name: "Marcar leída" }).first().click();
  await expect(employeeNotificationsRegion.getByText(`${employeeNotificationData.unreadCount - 1} sin leer`)).toBeVisible();
  await employeeNotificationsRegion.getByRole("button", { name: "Marcar todas como leídas" }).click();
  await expect(employeeNotificationsRegion.getByText("0 sin leer")).toBeVisible();
  await employeeNotificationsRegion.locator(`a[href*="adjustmentId=${adjustmentId}"]`).first().click();
  await expect(page).toHaveURL(/tab=correcciones&adjustmentId=/);
  const statement = employeePanel.getByLabel("Presentar inconformidad");
  await statement.fill("No estoy de acuerdo con los cambios propuestos para mi jornada.");
  page.once("dialog", (dialog) => void dialog.accept());
  const disputeResponsePromise = page.waitForResponse((response) => response.url().endsWith("/api/attendance/disputes") && response.request().method() === "POST");
  await employeePanel.getByRole("button", { name: "Enviar inconformidad" }).click();
  const disputeResponse = await disputeResponsePromise;
  expect(disputeResponse.status()).toBe(201);
  await expect(employeePanel.getByText(/disputa permanece abierta; no modifica tu asistencia/i)).toBeVisible();

  const clarification = employeePanel.getByLabel("Añadir aclaración");
  await clarification.fill("Añado una aclaración complementaria.");
  page.once("dialog", (dialog) => void dialog.accept());
  const clarificationPromise = page.waitForResponse((response) => response.url().includes("/statements") && response.request().method() === "POST");
  await employeePanel.getByRole("button", { name: "Enviar aclaración" }).click();
  expect((await clarificationPromise).status()).toBe(201);
  await expect(employeePanel.getByText(/Aclaración: Añado una aclaración complementaria/)).toBeVisible();
  await expect(employeePanel.getByText(/No responder no significa aceptar/)).toBeVisible();

  const ownList = await page.request.get(new URL(`/api/employee/adjustments?companyId=${companyA}`, qr.baseUrl).toString());
  expect(ownList.status()).toBe(200);
  expect(JSON.stringify(await ownList.json())).toContain(adjustmentId);
  const foreignEvidence = await page.request.get(new URL(`/api/attendance/disputes?adjustmentId=${qr.fixture("FOREIGN_ADJUSTMENT_ID")}`, qr.baseUrl).toString());
  expect([403, 404]).toContain(foreignEvidence.status());

  await page.getByRole("button", { name: "Historial laboral" }).click();
  const personalSession = page.locator("article").filter({ hasText: "Movimientos originales" }).nth(1);
  await expect(personalSession.getByRole("button", { name: "Solicitar revisión de esta jornada" })).toBeVisible();
  await personalSession.getByRole("button", { name: "Solicitar revisión de esta jornada" }).click();
  await personalSession.getByLabel("Motivo obligatorio").fill("Olvidé registrar la salida de esta jornada.");
  page.once("dialog", (dialog) => void dialog.accept());
  const employeeRequestPromise = page.waitForResponse((response) => response.url().endsWith("/api/employee/adjustments") && response.request().method() === "POST");
  await personalSession.getByRole("button", { name: "Enviar solicitud" }).click();
  const employeeRequest = await employeeRequestPromise;
  expect(employeeRequest.status()).toBe(201);
  const employeeRequestBody = await employeeRequest.json() as { item: { id: string }; correctionApplied: boolean };
  expect(employeeRequestBody.correctionApplied).toBe(false);
  await expect(personalSession.getByRole("status").filter({ hasText: "la solicitud no cambia la asistencia" })).toBeVisible();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(391);
  await page.screenshot({ path: testInfo.outputPath("qr-022-disputas-trabajador-movil.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: testInfo.outputPath("qr-022-disputas-trabajador-escritorio.png"), fullPage: true });

  await page.getByRole("button", { name: "Cerrar sesión" }).click();
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");
  const finalOwnerPanel = page.getByRole("region", { name: "Correcciones y disputas" });
  await expect(finalOwnerPanel).toBeVisible();
  const employeeRequestNotifications = await page.request.get(new URL("/api/attendance/notifications?filter=unread", qr.baseUrl).toString());
  expect(employeeRequestNotifications.status()).toBe(200);
  const employeeRequestNotificationData = await employeeRequestNotifications.json() as { items: Array<{ adjustment_id: string; event_type: string }> };
  expect(employeeRequestNotificationData.items.filter((item) => item.adjustment_id === employeeRequestBody.item.id && item.event_type === "request_created")).toHaveLength(1);
  const afterResponse = await page.request.get(new URL(`/api/attendance/${sessionId}?companyId=${companyA}`, qr.baseUrl).toString());
  expect(afterResponse.status()).toBe(200);
  const after = await afterResponse.json() as typeof original;
  expect(after.events).toEqual(original.events);
  expect(after.session).toMatchObject({ status: original.session.status, started_at: original.session.started_at, ended_at: original.session.ended_at });
  await expect(finalOwnerPanel.getByText("Disputa abierta · no puede cerrarse", { exact: false })).toBeVisible();
  await expect(finalOwnerPanel.getByText("No estoy de acuerdo con los cambios propuestos", { exact: false })).toBeVisible();
  const deleteAttempt = await page.request.delete(new URL(`/api/attendance/disputes/${adjustmentId}`, qr.baseUrl).toString());
  expect([404, 405]).toContain(deleteAttempt.status());
  await expect(finalOwnerPanel.getByText(/no puede cerrarse desde esta interfaz/i)).toBeVisible();
  await page.goto("/admin/notificaciones");
  const finalNotifications = page.getByRole("region", { name: "Notificaciones" });
  await expect(finalNotifications.getByText("El trabajador presentó una inconformidad sobre una solicitud.")).toBeVisible();
  await expect(finalNotifications.getByText("Se añadió una actuación al historial de una disputa.")).toHaveCount(2);
  const markEverything = await page.request.post(new URL("/api/attendance/notifications/read-all", qr.baseUrl).toString(), { headers: { Origin: qr.baseUrl.origin } });
  expect(markEverything.status()).toBe(200);
  const cleared = await page.request.get(new URL("/api/attendance/notifications?filter=unread", qr.baseUrl).toString());
  expect((await cleared.json() as { total: number }).total).toBe(0);
  await page.screenshot({ path: testInfo.outputPath("qr-022-disputas-admin-escritorio.png"), fullPage: true });
}
);

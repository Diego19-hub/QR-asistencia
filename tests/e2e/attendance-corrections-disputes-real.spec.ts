import { expect, test } from "./fixtures/qr005-test";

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
  const proposal = adminPanel.getByLabel("Propuesta de movimientos en JSON");
  await expect(proposal).toHaveValue(/clock_in/);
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

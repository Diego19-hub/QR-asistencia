import { expect, test } from "./fixtures/qr005-test";

test("calendario laboral recorre filtros y detalle con APIs reales locales", async ({ page, qr }) => {
  const summaryResponses: Array<{ status: number; url: URL; body: Record<string, unknown> }> = [];
  const dossierResponses: Array<{ status: number; body: Record<string, unknown> }> = [];
  page.on("response", async (response) => {
    if (response.url().includes("/api/attendance/summary")) {
      try { summaryResponses.push({ status: response.status(), url: new URL(response.url()), body: await response.json() as Record<string, unknown> }); } catch { /* ignore unrelated teardown */ }
    }
    if (response.url().includes("/api/attendance/employees/")) {
      try { dossierResponses.push({ status: response.status(), body: await response.json() as Record<string, unknown> }); } catch { /* ignore unrelated teardown */ }
    }
  });
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto("/admin/asistencias");

  const calendar = page.getByRole("region", { name: "Calendario laboral" });
  await expect(calendar).toBeVisible();
  await expect(calendar.getByRole("heading", { name: /\d{4}/ })).toBeVisible();
  await expect.poll(() => summaryResponses.length).toBeGreaterThan(0);
  const realMonthResponse = summaryResponses.find((entry) => entry.status === 200 && entry.body.status === "complete" && (entry.body.series as { items?: unknown[] })?.items);
  expect(realMonthResponse, "the calendar must use the authenticated local summary endpoint").toBeTruthy();
  expect(realMonthResponse?.url.origin).toBe(qr.baseUrl.origin);
  expect(realMonthResponse?.url.searchParams.get("branchId")).toBeNull();
  const realMetrics = realMonthResponse!.body.metrics as Record<string, unknown>;
  expect(typeof realMetrics.scheduled_verifiable_days).toBe("number");
  expect(typeof realMetrics.possible_absences).toBe("number");
  expect(typeof realMetrics.authorized_exception_days).toBe("number");
  expect(typeof realMetrics.registered_incapacity_days).toBe("number");
  expect(realMetrics.attendance_percentage === null || typeof realMetrics.attendance_percentage === "number").toBe(true);
  expect(realMonthResponse!.body.labor_series).toMatchObject({ status: "complete" });
  await expect(page.getByText("Jornadas programadas verificables", { exact: true })).toBeVisible();
  await expect(page.getByText("Posibles faltas · no confirmadas", { exact: true })).toBeVisible();

  const recordsUrl = new URL("/api/attendance", qr.baseUrl);
  recordsUrl.searchParams.set("companyId", realMonthResponse!.url.searchParams.get("companyId")!);
  recordsUrl.searchParams.set("period", "historical");
  recordsUrl.searchParams.set("employeeStatus", "all");
  recordsUrl.searchParams.set("status", "all");
  recordsUrl.searchParams.set("pageSize", "50");
  recordsUrl.searchParams.set("includeEmployees", "false");
  const recordsResponse = await page.request.get(recordsUrl.toString());
  expect(recordsResponse.status()).toBe(200);
  const records = await recordsResponse.json() as { items: Array<{ local_work_date: string; employee: { id: string; employeeNumber: string; isActive: boolean }; branchName: string }> ; branches: Array<{ id: string; name: string }> };
  expect(records.items.length).toBeGreaterThan(0);
  const target = records.items[0];
  const targetBranch = records.branches.find((branch) => branch.name === target.branchName);
  expect(targetBranch).toBeTruthy();
  await page.getByLabel("Filtrar por sucursal").selectOption(targetBranch!.id);
  await page.getByLabel("Situación actual del empleado").selectOption(target.employee.isActive ? "active" : "inactive");
  await page.getByLabel("Filtrar por estado de asistencia").selectOption("closed");
  const employeeSearch = page.getByPlaceholder("Buscar nombre o número");
  const employeePicker = page.getByLabel("Empleado del historial");
  await employeeSearch.fill(target.employee.employeeNumber);
  await expect(employeePicker.locator(`option[value="${target.employee.id}"]`)).toBeAttached();
  await employeePicker.selectOption(target.employee.id);
  await expect(page.getByText("Expediente individual · información actual")).toBeVisible();
  await expect(page.getByText(target.employee.employeeNumber, { exact: false }).first()).toBeVisible();
  await expect.poll(() => dossierResponses.some((entry) => entry.status === 200 && entry.body.item)).toBe(true);
  const profile = dossierResponses.find((entry) => entry.status === 200)?.body.item as Record<string, unknown>;
  expect(profile).toMatchObject({ id: target.employee.id });
  expect(profile).not.toHaveProperty("nss");
  expect(profile).not.toHaveProperty("personal_rfc");
  expect(profile).not.toHaveProperty("created_at");
  const foreignProfile = await page.request.get(new URL(`/api/attendance/employees/${qr.fixture("EMPLOYEE_B_ID")}?companyId=${qr.fixture("COMPANY_A_ID")}`, qr.baseUrl).toString());
  expect(foreignProfile.status()).toBe(404);
  await page.getByRole("button", { name: "Calendario individual" }).click();
  await page.getByLabel("Periodo histórico").selectOption("custom");
  await page.getByLabel("Fecha desde").fill(target.local_work_date);
  await page.getByLabel("Fecha hasta").fill(target.local_work_date);
  await page.getByRole("button", { name: "Consultar", exact: true }).click();
  await expect.poll(() => summaryResponses.some((entry) => entry.status === 200
    && entry.url.searchParams.get("branchId") === targetBranch!.id
    && entry.url.searchParams.get("employeeId") === target.employee.id
    && entry.url.searchParams.get("employeeStatus") === (target.employee.isActive ? "active" : "inactive")
    && entry.url.searchParams.get("status") === "closed")).toBe(true);
  const individualSummary = summaryResponses.find((entry) => entry.status === 200
    && entry.url.searchParams.get("employeeId") === target.employee.id
    && entry.url.searchParams.get("branchId") === targetBranch!.id);
  expect(individualSummary?.body.metrics).toHaveProperty("exigible_days");
  expect(individualSummary?.body.metrics).toHaveProperty("attendance_percentage_detail");

  const monthBefore = await calendar.getByRole("heading", { level: 3 }).innerText();
  await calendar.getByRole("button", { name: "Periodo anterior: mes" }).click();
  await expect(calendar.getByRole("heading", { level: 3 })).not.toHaveText(monthBefore);
  await calendar.getByRole("button", { name: "Periodo siguiente: mes" }).click();
  await expect.poll(async () => (await calendar.getByRole("heading", { level: 3 }).innerText()).toLocaleLowerCase("es-MX")).toBe(monthBefore.toLocaleLowerCase("es-MX"));
  await calendar.getByRole("button", { name: "Semana", exact: true }).click();
  const weekBefore = await calendar.getByRole("heading", { level: 3 }).innerText();
  await calendar.getByRole("button", { name: "Periodo anterior: semana" }).click();
  await expect(calendar.getByRole("heading", { level: 3 })).not.toHaveText(weekBefore);
  await calendar.getByRole("button", { name: "Periodo siguiente: semana" }).click();
  await expect.poll(async () => (await calendar.getByRole("heading", { level: 3 }).innerText()).toLocaleLowerCase("es-MX")).toBe(weekBefore.toLocaleLowerCase("es-MX"));
  await calendar.getByRole("button", { name: "Año", exact: true }).click();
  await expect(calendar.getByRole("button", { name: /enero/ })).toBeVisible();
  const yearBefore = await calendar.getByRole("heading", { level: 3 }).innerText();
  await calendar.getByRole("button", { name: "Periodo anterior: año" }).click();
  await expect(calendar.getByRole("heading", { level: 3 })).not.toHaveText(yearBefore);
  await calendar.getByRole("button", { name: "Periodo siguiente: año" }).click();
  await expect(calendar.getByRole("heading", { level: 3 })).toHaveText(yearBefore);
  const targetMonth = new Intl.DateTimeFormat("es-MX", { month: "long", timeZone: "UTC" }).format(new Date(`${target.local_work_date}T12:00:00Z`));
  await calendar.getByRole("button", { name: new RegExp(targetMonth) }).click();
  await expect(calendar.getByRole("group", { name: "Calendario del mes" })).toBeVisible();

  const dayWithRecords = calendar.getByRole("button", { name: /asistencias, .*retardos verificables/ }).first();
  await expect(dayWithRecords).toBeVisible();
  await dayWithRecords.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("heading", { name: /Registros/ })).toBeVisible();
  await expect.poll(() => summaryResponses.filter((entry) => entry.status === 200
    && entry.url.searchParams.get("period") === "daily"
    && entry.url.searchParams.get("from") === target.local_work_date
    && entry.url.searchParams.get("to") === target.local_work_date).length).toBe(1);
  await expect(page.locator("#attendance-records")).toContainText(target.local_work_date);
  await expect(page.locator("#attendance-records")).toContainText(target.employee.employeeNumber);
  await page.locator("#attendance-records").getByRole("button", { name: "Ver detalle" }).first().click();
  await expect(page.getByText("Detalle de jornada", { exact: true })).toBeVisible();
  await expect(page.getByText("Retardo: 0 h 05 min", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Volver a registros" }).click();
  await page.getByRole("button", { name: "Movimientos originales" }).click();
  await page.getByRole("button", { name: "Ver eventos originales" }).first().click();
  await expect(page.getByRole("heading", { name: "Movimientos registrados" })).toBeVisible();
  await expect(page.getByText("Entrada", { exact: true })).toBeVisible();
  await expect(page.getByText("Salida", { exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Cerrar expediente" })).toBeVisible();
});

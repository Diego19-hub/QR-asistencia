import { expect, test } from "./fixtures/qr005-test";

test("expediente de empleado inactivo conserva perfil sin datos sensibles", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  const response = await page.evaluate(async (url) => { const result = await fetch(url, { cache: "no-store" }); return { status: result.status, body: await result.json() as { item: Record<string, unknown> } }; },
    `/api/attendance/employees/${qr.fixture("DOSSIER_INACTIVE_EMPLOYEE_ID")}?companyId=${qr.fixture("COMPANY_A_ID")}`);
  expect(response.status).toBe(200);
  const body = response.body;
  expect(body.item).toMatchObject({ active: false, employeeNumber: expect.any(String), coverage: { firstWorkDate: null, lastWorkDate: null } });
  expect(body.item).not.toHaveProperty("created_at");
  expect(body.item).not.toHaveProperty("nss");
  expect(body.item).not.toHaveProperty("personal_rfc");
  expect(body.item).not.toHaveProperty("email");

  await page.goto(`/admin/empleados/${qr.fixture("EMPLOYEE_A_ID")}`);
  const historyLink = page.getByRole("link", { name: "Historial laboral" });
  await expect(historyLink).toHaveAttribute("href", new RegExp(`employeeId=${qr.fixture("EMPLOYEE_A_ID")}`));
  await historyLink.click();
  await expect(page.getByText("Expediente individual · información actual")).toBeVisible();
});

test("expediente rechaza identificadores de otra empresa y usuarios sin rol administrativo", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  const foreign = await page.evaluate(async (url) => { const result = await fetch(url, { cache: "no-store" }); return result.status; },
    `/api/attendance/employees/${qr.fixture("EMPLOYEE_B_ID")}?companyId=${qr.fixture("COMPANY_A_ID")}`);
  expect(foreign).toBe(404);

  await page.context().clearCookies();
  await page.goto("/login");
  await qr.signIn(page, qr.fixture("SUPERVISOR_EMAIL"), qr.fixture("SUPERVISOR_PASSWORD"));
  await expect(page).toHaveURL(/\/scanner(?:\?|$)/);
  const supervisor = await page.evaluate(async (url) => { const result = await fetch(url, { cache: "no-store" }); return result.status; },
    `/api/attendance/employees/${qr.fixture("DOSSIER_INACTIVE_EMPLOYEE_ID")}?companyId=${qr.fixture("COMPANY_A_ID")}`);
  expect(supervisor).toBe(403);
});

test("expediente individual funciona con teclado en viewport móvil", async ({ page, qr }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.goto(`/admin/asistencias?period=historical&employeeId=${qr.fixture("DOSSIER_INACTIVE_EMPLOYEE_ID")}`);
  await expect(page.getByText("Expediente individual · información actual")).toBeVisible();
  const eventsTab = page.getByRole("button", { name: "Movimientos originales" });
  await eventsTab.focus();
  await page.keyboard.press("Enter");
  await expect(eventsTab).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("heading", { name: "Movimientos originales" })).toBeVisible();
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= window.innerWidth)).toBe(true);
});

import { expect, test } from "./fixtures/qr005-test";

test("historial personal del trabajador consulta API, calendario y movimientos originales sin ampliar alcance", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
  await expect(page).toHaveURL(/\/mi-qr/);

  const personalData = await page.evaluate(async ({ companyB, employeeB }) => {
    const query = new URLSearchParams({ period: "historical", status: "all", companyId: companyB, employeeId: employeeB });
    const [historyResponse, summaryResponse, invalidCursorResponse] = await Promise.all([
      fetch(`/api/employee/history?${query}`, { cache: "no-store" }),
      fetch(`/api/employee/history/summary?${query}&groupBy=year`, { cache: "no-store" }),
      fetch("/api/employee/history?period=historical&cursor=forged", { cache: "no-store" }),
    ]);
    return {
      historyStatus: historyResponse.status,
      history: await historyResponse.json() as { items: Array<{ employee_id: string; events: Array<{ event_type: string }> }> },
      summaryStatus: summaryResponse.status,
      summary: await summaryResponse.json() as { coverage?: { sessions: number }; filters?: { authorizedOvertimeIncluded?: boolean } },
      invalidCursorStatus: invalidCursorResponse.status,
    };
  }, { companyB: qr.fixture("COMPANY_B_ID"), employeeB: qr.fixture("EMPLOYEE_B_ID") });
  expect(personalData.historyStatus).toBe(200);
  expect(personalData.history.items.length).toBeGreaterThan(0);
  expect(personalData.history.items.every((item) => item.employee_id === qr.fixture("EMPLOYEE_A_ID"))).toBe(true);
  expect(personalData.history.items[0].events.map((event) => event.event_type)).toEqual(["clock_in", "clock_out"]);
  expect(personalData.summaryStatus).toBe(200);
  expect(personalData.summary.coverage?.sessions).toBe(1);
  expect(personalData.summary.filters?.authorizedOvertimeIncluded).toBe(true);
  expect(personalData.invalidCursorStatus).toBe(400);

  await page.getByRole("button", { name: "Historial laboral" }).click();
  await expect(page.getByRole("heading", { name: "Mis jornadas" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Calendario laboral" })).toBeVisible();
  await expect(page.getByText("Movimientos originales", { exact: true })).toBeVisible();
  await expect(page.locator("ol li").filter({ hasText: /^Entrada/ }).first()).toBeVisible();
  await expect(page.getByLabel("Periodo del historial")).toHaveValue("historical");

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.locator("body").evaluate((element) => element.scrollWidth <= window.innerWidth)).toBe(true);

  await page.context().clearCookies();
  await page.goto("/login");
  await qr.signIn(page, qr.fixture("INACTIVE_EMPLOYEE_EMAIL"), qr.fixture("INACTIVE_EMPLOYEE_PASSWORD"));
  const inactiveStatus = await page.evaluate(async () => (await fetch("/api/employee/history", { cache: "no-store" })).status);
  expect([401, 403]).toContain(inactiveStatus);
});

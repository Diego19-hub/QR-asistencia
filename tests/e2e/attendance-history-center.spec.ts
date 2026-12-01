import { expect, test } from "./fixtures/qr005-test";

const summaryPayload = (employeeStatus: string, groupBy: string, limitedSeries = false) => {
  const sessions = employeeStatus === "active" ? 2 : employeeStatus === "inactive" ? 7 : 5;
  return {
    status: "complete",
    computed_at: "2026-11-27T18:00:00.000Z",
    coverage: { from: "2024-01-01", to: "2026-11-27", sessions },
    metrics: {
      total_sessions: sessions, attendance_registered: sessions, complete_sessions: sessions - 1, incomplete_sessions: 1,
      punctuality: { percentage: 0, on_time: 0, late: 1, denominator: 1, excluded: sessions - 1, exclusions: { missing_historical_schedule: sessions - 2, missing_historical_tolerance: 1 } },
      worked_minutes: 2880, break_minutes: 300, detected_overtime_minutes: 0, authorized_overtime_minutes: null,
      employees_with_records: 1, absences: null, attendance_percentage: null,
      scheduled_verifiable_days: 8, exigible_days: 0, attendance_registered_days: 5, incomplete_days: 1,
      justified_absences: 1, authorized_exception_days: 1, partial_exception_days: 1, possible_absences: 2, non_working_days: 1,
      insufficient_information_days: 1, contradictory_days: 0, registered_incapacity_days: 1,
      future_days_excluded: 0, in_progress_days_excluded: 0,
      attendance_percentage_detail: { numerator: 0, denominator: 0, formula: "server formula", excluded_future: 0, excluded_in_progress: 0, excluded_justified_or_nonworking: 2, unreliable_due_days: 0 },
    },
    unavailable_indicators: {
      absences: "No existe un denominador confiable de jornadas obligatorias.",
      attendance_percentage: "El denominador de jornadas exigibles verificables es cero.",
      confirmed_absences: "Las posibles ausencias no son faltas confirmadas.",
      authorized_overtime_minutes: "Requiere overtime.manage.",
    },
    series: {
      group_by: groupBy,
      status: limitedSeries ? "resource_limit" : "complete",
      items: limitedSeries ? [] : [{ period_start: "2026-11-01", sessions, attendance_registered: sessions, late_sessions: 1, punctuality_denominator: 1, complete_sessions: sessions - 1, incomplete_sessions: 1, worked_minutes: 2880, break_minutes: 300, detected_overtime_minutes: 0, authorized_overtime_minutes: null }],
    },
    labor_series: { group_by: groupBy, status: "complete", limit: 5000, items: [{ period_start: "2026-11-01", scheduled_verifiable: 8, exigible_days: 0, attendance_registered: sessions, incomplete_days: 1, justified_absences: 1, authorized_exception_days: 1, partial_exception_days: 1, possible_absences: 2, registered_incapacity_days: 1, non_working_days: 1, insufficient_days: 1, contradictory_days: 1 }] },
    filters: { period: "historical", from: "2024-01-01", to: "2026-11-27", employeeStatus, groupBy },
  };
};

test("Centro de historial conecta filtros, gráficos, paginación y estados accesibles", async ({ page, qr }, testInfo) => {
  await qr.signIn(page, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  const summaryCalls: URL[] = [];
  await page.route("**/api/attendance/summary**", async (route) => {
    const url = new URL(route.request().url());
    summaryCalls.push(url);
    if (url.searchParams.get("period") === "yearly") {
      await route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ status: "resource_limit", error: { code: "attendance_summary_resource_limit", message: "El conjunto supera el límite de 100,000 jornadas." } }) });
      return;
    }
    const employeeStatus = url.searchParams.get("employeeStatus") ?? "all";
    const groupBy = url.searchParams.get("groupBy") ?? "year";
    const delayed = employeeStatus === "active";
    if (delayed) await new Promise((resolve) => setTimeout(resolve, 350));
    try {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(summaryPayload(employeeStatus, groupBy, groupBy === "day" && url.searchParams.get("period") !== "custom")) });
    } catch { /* A cancelled older request is expected while filters change quickly. */ }
  });
  const pageRequests: URL[] = [];
  await page.route("**/api/attendance?**", async (route) => {
    const url = new URL(route.request().url());
    pageRequests.push(url);
    const second = url.searchParams.has("cursor");
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      from: "2024-01-01", to: "2026-11-27", today: "2026-11-27", branches: [{ id: "20000000-0000-4000-8000-000000000001", name: "Sucursal sintética", timezone: "America/Mexico_City" }],
      employees: [], employeeOptionsTruncated: false, items: second ? [] : [{
        session_id: "40000000-0000-4000-8000-000000000001", employee_id: "30000000-0000-4000-8000-000000000001", local_work_date: "2026-11-27", timezone: "America/Mexico_City",
        scheduled_minutes: 480, presence_minutes: 480, all_break_minutes: 0, non_work_break_minutes: 0, effective_work_minutes: 480, schedule_delta_minutes: 0,
        lateness_minutes: 0, early_departure_minutes: 0, detected_overtime_minutes: 0, status: "closed", startedAt: "2026-11-27T15:00:00.000Z", endedAt: "2026-11-27T23:00:00.000Z",
        scheduledStartAt: "2026-11-27T15:00:00.000Z", scheduledEndAt: "2026-11-27T23:00:00.000Z", branchName: "Sucursal sintética", branchTimezone: "America/Mexico_City", hasIncompleteBreaks: false, classification: "closed",
        employee: { id: "30000000-0000-4000-8000-000000000001", employeeNumber: "QA-001", name: "Empleado sintético", isActive: true },
      }],
      truncated: !second, pagination: { pageSize: 50, hasMore: !second, nextCursor: second ? null : "synthetic-cursor" },
      summary: { sessions: 1, employees: 1, open: 0, closed: 1, incomplete: 0, unscheduled: 0, incidents: 0, presenceMinutes: 480, effectiveMinutes: 480 },
    }) });
  });

  await page.goto("/admin/asistencias");
  const globalSummary = page.locator('section[aria-label="Resumen de todo el periodo filtrado"]');
  const metric = (label: string) => globalSummary.getByText(label, { exact: true }).locator("xpath=..");
  await expect(page.getByRole("heading", { name: "Centro de historial laboral" })).toBeVisible();
  await expect(page.getByText("Registros originales protegidos · solo lectura")).toBeVisible();
  await expect.poll(async () => (await page.locator('[aria-labelledby="attendance-calendar-title"] button').evaluateAll((buttons) => buttons.map((button) => button.getAttribute("aria-label") ?? ""))).join(" | "))
    .toMatch(/2 posibles faltas no confirmadas.*1 ausencias justificadas.*1 excepciones autorizadas.*1 excepciones parciales.*1 incapacidades registradas.*1 días no laborables.*1 con información insuficiente y 1 contradictorios/);
  await expect(page.getByLabel("Periodo histórico")).toHaveValue("historical");
  await expect(page.getByLabel("Situación actual del empleado")).toHaveValue("all");
  await expect(metric("Jornadas registradas")).toContainText("5");
  await expect(metric("Puntualidad verificable")).toContainText("0%");
  await expect(metric("Horas extra autorizadas")).toContainText("No disponible");
  await expect(metric("Jornadas programadas verificables")).toContainText("8");
  await expect(metric("Jornadas exigibles")).toContainText("0");
  await expect(metric("Posibles faltas · no confirmadas")).toContainText("2");
  await expect(metric("Días con excepción autorizada")).toContainText("1");
  await expect(metric("Incapacidades registradas")).toContainText("1");
  await expect(page.getByText(/Porcentaje no disponible: El denominador de jornadas exigibles verificables es cero/)).toBeVisible();
  await expect(page.getByText(/Numerador: 0; denominador: 0/)).toBeVisible();
  await expect(page.getByText(/no laborables verificados/i)).toBeVisible();
  await expect(page.getByRole("article", { name: /Gráfica de jornadas/ })).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.screenshot({ path: testInfo.outputPath("qr-017-historial-desktop.png"), fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(350);
  await page.screenshot({ path: testInfo.outputPath("qr-017-historial-movil.png"), fullPage: true });
  await page.setViewportSize({ width: 1440, height: 1000 });
  const grouping = page.getByLabel("Agrupar por");
  await grouping.selectOption("day");
  await expect(grouping).toHaveValue("day");
  await expect(page.getByText(/supera el límite de 5,000 periodos/)).toBeVisible();
  await expect(metric("Jornadas registradas")).toContainText("5");
  const monthlySummary = page.waitForResponse((response) => {
    const url = new URL(response.url());
    return url.pathname === "/api/attendance/summary" && url.searchParams.get("groupBy") === "month";
  });
  await grouping.selectOption("month");
  await monthlySummary;
  await expect(page.getByRole("article", { name: /Gráfica de horas/ })).toBeVisible();

  const sharedHistoricalSummaryCount = summaryCalls.filter((url) => url.searchParams.get("period") === "historical" && url.searchParams.get("groupBy") === "month").length;
  const nextPageButton = page.getByRole("button", { name: "Siguiente", exact: true });
  await nextPageButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText("Página 2 · 0 jornadas")).toBeVisible();
  expect(pageRequests.at(-1)?.searchParams.has("cursor")).toBe(true);
  expect(summaryCalls.filter((url) => url.searchParams.get("period") === "historical" && url.searchParams.get("groupBy") === "month")).toHaveLength(sharedHistoricalSummaryCount);

  await page.getByLabel("Situación actual del empleado").selectOption("active");
  await page.getByRole("button", { name: "Consultar", exact: true }).click();
  await expect.poll(() => summaryCalls.some((url) => url.searchParams.get("employeeStatus") === "active")).toBe(true);
  await page.getByLabel("Situación actual del empleado").selectOption("inactive");
  await page.getByRole("button", { name: "Consultar", exact: true }).click();
  await expect(metric("Jornadas registradas")).toContainText("7");
  await page.waitForTimeout(450);
  await expect(metric("Jornadas registradas")).toContainText("7");
  expect(summaryCalls.at(-1)?.searchParams.get("employeeStatus")).toBe("inactive");
  expect(pageRequests.at(-1)?.searchParams.has("cursor")).toBe(false);

  await page.setViewportSize({ width: 768, height: 1024 });
  await page.waitForTimeout(150);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(769);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Centro de historial laboral" })).toBeVisible();
  await page.waitForTimeout(350);
  const widths = await page.evaluate(() => ({
    document: document.documentElement.scrollWidth,
    viewport: window.innerWidth,
    calendarOverflowCount: Array.from(document.querySelectorAll<HTMLElement>('[aria-labelledby="attendance-calendar-title"], [aria-labelledby="attendance-calendar-title"] *'))
      .filter((element) => element.scrollWidth > element.clientWidth + 2).length,
  }));
  expect(widths.document).toBeLessThanOrEqual(widths.viewport + 1);
  expect(widths.calendarOverflowCount).toBe(0);

  await page.getByLabel("Periodo histórico").selectOption("yearly");
  await page.getByRole("button", { name: "Consultar", exact: true }).click();
  await expect(page.getByRole("region", { name: "Resumen de todo el periodo" }).getByRole("alert")).toContainText("supera el límite de 100,000 jornadas");
  await page.getByRole("button", { name: "Cambiar periodo" }).click();
  expect(await page.getByLabel("Periodo histórico").evaluate((element) => document.activeElement === element)).toBe(true);
});

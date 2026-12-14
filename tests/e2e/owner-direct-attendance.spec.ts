import { expect, test } from "./fixtures/qr005-test";

const branchId = "20000000-0000-4000-8000-000000000001";
const employeeId = "30000000-0000-4000-8000-000000000001";
const conflictEmployeeId = "30000000-0000-4000-8000-000000000002";

test("QR-073.7 registro directo Owner confirma una jornada completa y se adapta a móvil", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);

  await page.route("**/api/attendance/summary**", async (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({
      status: "complete", computed_at: "2026-12-14T12:00:00.000Z", coverage: { from: "2026-12-10", to: "2026-12-10", sessions: 0 },
      metrics: { total_sessions: 0, attendance_registered: 0, complete_sessions: 0, incomplete_sessions: 0, punctuality: { percentage: null, on_time: 0, late: 0, denominator: 0, excluded: 0, exclusions: { missing_historical_schedule: 0, missing_historical_tolerance: 0 } }, worked_minutes: 0, break_minutes: 0, detected_overtime_minutes: 0, authorized_overtime_minutes: null, employees_with_records: 0, absences: null, attendance_percentage: null, scheduled_verifiable_days: 0, exigible_days: 0, attendance_registered_days: 0, incomplete_days: 0, justified_absences: 0, authorized_exception_days: 0, partial_exception_days: 0, possible_absences: 0, non_working_days: 0, insufficient_information_days: 0, contradictory_days: 0, registered_incapacity_days: 0, future_days_excluded: 0, in_progress_days_excluded: 0, attendance_percentage_detail: { numerator: 0, denominator: 0, formula: "synthetic", excluded_future: 0, excluded_in_progress: 0, excluded_justified_or_nonworking: 0, unreliable_due_days: 0 } },
      unavailable_indicators: { absences: "No disponible", attendance_percentage: "No disponible", authorized_overtime_minutes: "No disponible" },
      series: { group_by: "day", status: "complete", items: [] }, filters: { period: "daily", from: "2026-12-10", to: "2026-12-10", groupBy: "day" },
    }),
  }));
  await page.route("**/api/attendance?**", async (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({
      from: "2026-12-10", to: "2026-12-10", today: "2026-12-14", branches: [{ id: branchId, name: "Sucursal sintética", timezone: "America/Mexico_City" }],
      employees: [], employeeOptionsTruncated: false, items: [], truncated: false, pagination: { pageSize: 50, hasMore: false, nextCursor: null },
      summary: { sessions: 0, employees: 0, open: 0, closed: 0, incomplete: 0, unscheduled: 0, incidents: 0, presenceMinutes: 0, effectiveMinutes: 0 },
    }),
  }));
  await page.route("**/api/employees?**", async (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ items: [
      { id: employeeId, employee_number: "QA-0737", first_name: "Empleado", last_name: "Sintético", active: true, branch_id: branchId },
      { id: conflictEmployeeId, employee_number: "QA-0738", first_name: "Empleado", last_name: "Con conflicto", active: true, branch_id: branchId },
    ], pagination: { page: 1, pageSize: 20, total: 2, pages: 1 } }),
  }));
  let submitCount = 0;
  const submittedBodies: Array<Record<string, unknown>> = [];
  await page.route("**/api/attendance/direct/preview**", async (route) => route.fulfill({
    status: 200, contentType: "application/json", body: JSON.stringify({ branchId, workDate: "2026-12-10", items: [employeeId, conflictEmployeeId].map((id) => ({
      employee: { id, name: id === employeeId ? "Empleado Sintético" : "Empleado Con conflicto" }, workDate: "2026-12-10", timezone: "America/Mexico_City",
      scheduleReference: { source: "historical_assignment", label: "Plantilla sintética", workday: true, start: "09:00", end: "17:00", scheduledMinutes: 480, breaks: [] },
      templatePreview: { available: true, confirmationRequired: true, source: "historical_assignment_template", summary: { movements: [{ eventType: "clock_in", occurredAt: "2026-12-10T15:00:00.000Z" }, { eventType: "clock_out", occurredAt: "2026-12-10T23:00:00.000Z" }] } },
      scheduleTemplateConfirmed: false, requiresExplicitConfirmation: true, canSubmit: id === employeeId, conflict: id === employeeId ? null : { code: "attendance_exists_or_open", message: "Ya existe una jornada para esa fecha." },
    })) }),
  }));
  await page.route("**/api/attendance/direct?**", async (route) => {
    submitCount += 1;
    submittedBodies.push(route.request().postDataJSON() as Record<string, unknown>);
    await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify({ items: [{ employeeId, sessionId: "40000000-0000-4000-8000-000000000001", sourceKind: "owner_direct", employeeAcknowledgementStatus: "pending" }] }) });
  });

  await page.goto("/admin/asistencias");
  const openButton = page.getByRole("button", { name: "Registrar asistencia" });
  await expect(openButton).toBeVisible();
  await openButton.click();
  const dialog = page.getByRole("dialog", { name: "Registrar asistencia" });
  await expect(dialog).toBeVisible();
  await dialog.getByLabel("Sucursal").selectOption(branchId);
  await dialog.getByLabel("Fecha laboral").fill("2026-12-10");
  await dialog.getByRole("checkbox", { name: /Empleado Sintético/ }).check();
  await dialog.getByRole("checkbox", { name: /Empleado Con conflicto/ }).check();
  await dialog.getByRole("button", { name: /Preparar movimientos/ }).click();
  await expect(dialog.getByRole("heading", { name: "Prepara los horarios realmente trabajados" })).toBeVisible();
  await expect(dialog.getByRole("alert")).toContainText("Ya existe una jornada para esa fecha");
  await dialog.getByRole("button", { name: "Quitar de esta captura" }).click();
  await dialog.getByLabel("Registrar movimientos personalizados").check();
  await expect(dialog.getByRole("button", { name: /Revisar y confirmar/ })).toBeDisabled();
  await dialog.getByLabel("Jornada cumplida según horario").check();
  await dialog.getByRole("button", { name: /Revisar y confirmar/ }).click();
  await expect(dialog.getByRole("heading", { name: "Revisa y confirma por empleado" })).toBeVisible();
  await expect(dialog.getByText("8 h 00 min", { exact: true })).toBeVisible();
  await dialog.getByRole("checkbox", { name: /Confirmo que estos son los movimientos realmente trabajados/ }).check();
  const submit = dialog.getByRole("button", { name: "Registrar jornada" });
  await submit.click();
  await expect(dialog.getByText(/Pendiente de conformidad del Employee/)).toBeVisible();
  expect(submitCount).toBe(1);
  expect((submittedBodies[0]?.items as Array<{ employeeId: string }>).map((item) => item.employeeId)).toEqual([employeeId]);

  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    const dimensions = await dialog.evaluate((element) => ({ viewport: window.innerWidth, dialog: element.scrollWidth, document: document.documentElement.scrollWidth }));
    expect(dimensions.dialog).toBeLessThanOrEqual(dimensions.viewport + 1);
    expect(dimensions.document).toBeLessThanOrEqual(dimensions.viewport + 1);
  }
});

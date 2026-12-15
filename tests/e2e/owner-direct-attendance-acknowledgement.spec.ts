import { expect, test } from "./fixtures/qr005-test";

const companyId = "10000000-0000-4000-8000-000000000001";
const branchId = "20000000-0000-4000-8000-000000000001";
const employeeId = "30000000-0000-4000-8000-000000000001";
const sessionId = "40000000-0000-4000-8000-000000000001";
const recordHash = "a".repeat(64);
let acknowledged = false;

function historyItem() {
  return {
    id: sessionId, company_id: companyId, employee_id: employeeId, branch_id: branchId,
    local_work_date: "2026-12-10", timezone: "America/Mexico_City", status: "closed", started_at: "2026-12-10T15:00:00.000Z", ended_at: "2026-12-10T23:00:00.000Z",
    origin_kind: "owner_direct", correction_evidence_summary: null, sourceKind: "owner_direct",
    employeeAcknowledgementStatus: acknowledged ? "confirmed" : "pending",
    directAttendance: { status: acknowledged ? "confirmed" : "pending", recordVersion: 1, recordHash, capturedAt: "2026-12-11T01:00:00.000Z", responsible: "Persona propietaria autorizada", branchName: "Sucursal sintética" },
    originalStatus: "closed", correctionApplied: false, effectiveStartedAt: "2026-12-10T15:00:00.000Z", effectiveEndedAt: "2026-12-10T23:00:00.000Z",
    effectiveEvents: [{ event_type: "clock_in", occurred_at: "2026-12-10T15:00:00.000Z" }, { event_type: "clock_out", occurred_at: "2026-12-10T23:00:00.000Z" }],
    totals: { presence_minutes: 480, all_break_minutes: 0, effective_work_minutes: 480, scheduled_minutes: 480, lateness_minutes: 0, detected_overtime_minutes: 0, has_incomplete_breaks: false, applied_resolution_id: null },
    events: [{ id: "50000000-0000-4000-8000-000000000001", event_type: "clock_in", sequence_no: 1, occurred_at: "2026-12-10T15:00:00.000Z" }, { id: "50000000-0000-4000-8000-000000000002", event_type: "clock_out", sequence_no: 2, occurred_at: "2026-12-10T23:00:00.000Z" }],
    breaks: [], effectiveBreaks: [], overtime: [],
  };
}

async function stubEmployeePage(page: import("@playwright/test").Page) {
  await page.route("**/api/employee/portal**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    linked: true, items: [{ company: { id: companyId, name: "Empresa sintética" }, employee: { id: employeeId, number: "QA-0738", firstName: "Empleado", lastName: "Sintético", active: true },
      branch: { id: branchId, name: "Sucursal sintética", timezone: "America/Mexico_City", active: true }, schedule: null,
      attendance: [{ ...historyItem(), latestEvent: { event_type: "clock_out", occurred_at: "2026-12-10T23:00:00.000Z" }, overtime: [] }],
      credential: { status: "active", issuedAt: null, revokedAt: null } }], pagination: { page: 1, pages: 1, total: 1 },
  }) }));
  await page.route("**/api/employee/history/summary**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    status: "complete", metrics: {}, series: { status: "complete", items: [] }, labor_series: { status: "complete", items: [] }, unavailable_indicators: {},
  }) }));
  await page.route("**/api/employee/history?**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
    from: "2026-12-10", to: "2026-12-14", period: "historical", items: [historyItem()], pagination: { pageSize: 50, hasMore: false, nextCursor: null }, snapshot: "Consulta actualizada.",
  }) }));
}

function ownerAttendancePayload() {
  return {
    from: "2026-12-10", to: "2026-12-14", today: "2026-12-14", branches: [{ id: branchId, name: "Sucursal sintética", timezone: "America/Mexico_City" }],
    employees: [], employeeOptionsTruncated: false, items: [{
      session_id: sessionId, employee_id: employeeId, local_work_date: "2026-12-10", timezone: "America/Mexico_City", sourceKind: "owner_direct",
      employeeAcknowledgementStatus: acknowledged ? "confirmed" : "pending", scheduled_minutes: 480, presence_minutes: 480, all_break_minutes: 0,
      non_work_break_minutes: 0, effective_work_minutes: 480, schedule_delta_minutes: 0, lateness_minutes: 0, early_departure_minutes: 0, detected_overtime_minutes: 0,
      status: "closed", startedAt: "2026-12-10T15:00:00.000Z", endedAt: "2026-12-10T23:00:00.000Z", scheduledStartAt: null, scheduledEndAt: null,
      branchId, branchName: "Sucursal sintética", branchTimezone: "America/Mexico_City", hasIncompleteBreaks: false, classification: "closed",
      employee: { id: employeeId, employeeNumber: "QA-0738", name: "Empleado Sintético", isActive: true },
    }], truncated: false, pagination: { pageSize: 50, hasMore: false, nextCursor: null },
    summary: { sessions: 1, employees: 1, open: 0, closed: 1, incomplete: 0, unscheduled: 0, incidents: 0, presenceMinutes: 480, effectiveMinutes: 480 },
  };
}

test("QR-073.8 Employee acepta solo la versión vigente y puede abrir la revisión existente", async ({ page, qr }) => {
  acknowledged = false;
  await stubEmployeePage(page);
  let submitted: Record<string, unknown> | null = null;
  await page.route("**/api/employee/attendance/direct/acknowledge", async (route) => {
    submitted = route.request().postDataJSON() as Record<string, unknown>;
    acknowledged = true;
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessionId, recordVersion: 1, recordHash, acknowledgedAt: "2026-12-11T02:00:00.000Z" }) });
  });
  await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
  await page.goto("/mi-qr?tab=historial");
  const card = page.locator(`[data-session-id="${sessionId}"]`);
  await expect(card.getByText("Pendiente de tu revisión")).toBeVisible();
  await expect(card.getByText(/Responsable: Persona propietaria autorizada/)).toBeVisible();
  await expect(card.getByText(/no significa aceptar/)).toBeVisible();
  await expect(card.getByText(/Tiempo efectivo/)).toBeVisible();
  for (const width of [320, 375, 390, 430]) {
    await page.setViewportSize({ width, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  await card.getByRole("link", { name: "Solicitar revisión" }).click();
  await expect(page).toHaveURL(/#employee-correction-/);
  await expect(page.getByRole("button", { name: "Solicitar corrección" })).toBeVisible();
  await page.getByRole("button", { name: "Solicitar corrección" }).click();
  await expect(page.getByRole("heading", { name: "¿Qué pasó con esta jornada?" })).toBeVisible();
  await card.getByRole("button", { name: "Confirmo este registro" }).click();
  await expect(card.getByText("Conformidad registrada")).toBeVisible();
  expect(submitted).toEqual({ sessionId, recordVersion: 1, recordHash });
});

test("QR-073.8 Owner recibe el nuevo estado al actualizar su sesión", async ({ browser, page, qr }) => {
  acknowledged = false;
  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  try {
    await ownerPage.route("**/api/attendance?**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(ownerAttendancePayload()) }));
    await ownerPage.route("**/api/attendance/summary**", (route) => route.fulfill({ status: 503, contentType: "application/json", body: JSON.stringify({ error: { message: "Resumen sintético no disponible." } }) }));
    await stubEmployeePage(page);
    await page.route("**/api/employee/attendance/direct/acknowledge", async (route) => {
      acknowledged = true;
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ sessionId, recordVersion: 1, recordHash, acknowledgedAt: "2026-12-11T02:00:00.000Z" }) });
    });
    await qr.signIn(ownerPage, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
    await ownerPage.goto("/admin/asistencias");
    await expect(ownerPage.getByText(/Conformidad pendiente/).first()).toBeVisible();
    await expect(ownerPage.getByRole("button", { name: "Confirmo este registro" })).toHaveCount(0);
    await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
    await page.goto("/mi-qr?tab=historial");
    await page.locator(`[data-session-id="${sessionId}"]`).getByRole("button", { name: "Confirmo este registro" }).click();
    await expect(page.locator(`[data-session-id="${sessionId}"]`).getByText("Conformidad registrada")).toBeVisible();
    await ownerPage.evaluate(() => window.dispatchEvent(new Event("focus")));
    await expect(ownerPage.getByText(/Persona empleada conforme/).first()).toBeVisible();
  } finally { await ownerContext.close(); }
});

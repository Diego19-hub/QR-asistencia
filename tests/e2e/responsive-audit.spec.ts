import { chmod, mkdir, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import type { Page, TestInfo } from "@playwright/test";
import { expect, test } from "./fixtures/qr005-test";

const viewports = [320, 375, 390, 430, 768, 1024, 1440];
const representativeWidths = new Set([320, 375, 390, 768, 1024, 1440]);
const evidenceScreens = new Set([
  "owner-attendance-history-320.png", "owner-attendance-history-375.png", "owner-attendance-history-390.png",
  "owner-attendance-history-768.png", "owner-attendance-history-1024.png", "owner-attendance-history-1440.png",
  "owner-notifications-390.png", "owner-notifications-1440.png",
  "employee-section-solicitudes-y-disputas-390.png", "employee-section-solicitudes-y-disputas-1440.png",
  "employee-labor-history-390.png", "employee-labor-history-1440.png",
]);
const evidenceDirectory = process.env.QR058_RESPONSIVE_EVIDENCE_DIR
  ? resolve(process.env.QR058_RESPONSIVE_EVIDENCE_DIR)
  : null;
const measurements: Array<Record<string, unknown>> = [];

async function capture(page: Page, testInfo: TestInfo, name: string) {
  const path = evidenceDirectory ? join(evidenceDirectory, `${name}.png`) : testInfo.outputPath(`${name}.png`);
  if (evidenceDirectory) {
    const runnerTemp = process.env.RUNNER_TEMP ? resolve(process.env.RUNNER_TEMP) : null;
    const evidenceRoot = process.env.QR066_EVIDENCE_DIR ? resolve(process.env.QR066_EVIDENCE_DIR) : null;
    const relativeDirectory = evidenceRoot ? relative(evidenceRoot, evidenceDirectory) : "";
    if (!runnerTemp || !evidenceRoot || relative(runnerTemp, evidenceRoot) !== "qr066-evidence" || relativeDirectory !== "responsive") {
      throw new Error("Responsive evidence must stay in RUNNER_TEMP/qr066-evidence/responsive.");
    }
    if (!evidenceScreens.has(`${name}.png`)) return;
    await mkdir(evidenceDirectory, { recursive: true, mode: 0o700 });
  }
  await page.screenshot({ path, fullPage: false, animations: "disabled" });
  if (evidenceDirectory) await chmod(path, 0o600);
}

async function inspectViewport(page: Page, role: string, surface: string, width: number, testInfo: TestInfo, captureEvidence = false, focusForEvidence?: () => Promise<void>) {
  await page.setViewportSize({ width, height: width <= 430 ? 900 : width === 768 ? 1024 : 1100 });
  await focusForEvidence?.();
  await page.waitForTimeout(50);
  const result = await page.evaluate(() => {
    const visible = (element: HTMLElement) => {
      const style = getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" && rect.width > 0 && rect.height > 0;
    };
    const inHorizontalScroller = (element: HTMLElement) => {
      for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
        const overflow = getComputedStyle(parent).overflowX;
        if (overflow === "auto" || overflow === "scroll") return true;
      }
      return false;
    };
    const controlsOutsideViewport = Array.from(document.querySelectorAll<HTMLElement>("a,button,input,select,textarea,[role=button]"))
      .filter(visible)
      .filter((element) => {
        if (inHorizontalScroller(element)) return false;
        const rect = element.getBoundingClientRect();
        return rect.left < -1 || rect.right > window.innerWidth + 1;
      })
      .slice(0, 8)
      .map((element) => {
        const rect = element.getBoundingClientRect();
        return { tag: element.tagName.toLowerCase(), id: element.id || null, className: String(element.className).slice(0, 100), left: Math.round(rect.left), right: Math.round(rect.right) };
      });
    return {
      viewportWidth: window.innerWidth,
      documentWidth: document.documentElement.scrollWidth,
      bodyWidth: document.body.scrollWidth,
      controlsOutsideViewport,
      pathname: location.pathname,
    };
  });
  const entry = { role, surface, requestedWidth: width, ...result };
  measurements.push(entry);
  expect(result.documentWidth, `${role} ${surface} at ${width}px document width: ${JSON.stringify(entry)}`).toBeLessThanOrEqual(result.viewportWidth + 1);
  expect(result.bodyWidth, `${role} ${surface} at ${width}px body width: ${JSON.stringify(entry)}`).toBeLessThanOrEqual(result.viewportWidth + 1);
  expect(result.controlsOutsideViewport, `${role} ${surface} at ${width}px controls outside viewport`).toEqual([]);
  if (captureEvidence && representativeWidths.has(width)) await capture(page, testInfo, `${role}-${surface}-${width}`);
}

test("QR-058 responsive audit across authenticated roles and routes", async ({ page, browser, qr }, testInfo) => {
  test.setTimeout(300_000);
  if (evidenceDirectory) {
    await mkdir(evidenceDirectory, { recursive: true, mode: 0o700 });
    await chmod(evidenceDirectory, 0o700);
  }

  await page.setViewportSize({ width: 320, height: 900 });
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: /iniciar sesión/i })).toBeVisible();
  for (const width of viewports) await inspectViewport(page, "public", "login", width, testInfo, true);

  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await expect(page.getByText("Propietario", { exact: true })).toBeVisible();
  const ownerRoutes = [
    ["dashboard", "/admin"],
    ["employees", "/admin/empleados"],
    ["employee-profile", `/admin/empleados/${qr.fixture("EMPLOYEE_A_ID")}`],
    ["schedules", "/admin/horarios"],
    ["attendance-history", "/admin/asistencias"],
    ["reports", "/admin/reportes"],
    ["overtime", "/admin/horas-extra"],
    ["notifications", "/admin/notificaciones"],
    ["supervisors-devices", "/admin/supervisores"],
    ["company-settings", "/admin/configuracion"],
  ] as const;
  for (const [surface, route] of ownerRoutes) {
    await page.goto(route);
    await expect(page.locator("main").last(), `Owner route ${route} must render its authenticated main surface`).toBeVisible({ timeout: 20_000 });
    for (const width of viewports) await inspectViewport(page, "owner", surface, width, testInfo,
      surface === "dashboard" || surface === "attendance-history" || surface === "notifications");
  }

  await page.goto("/admin/empleados");
  await page.goto(`/admin/empleados/${qr.fixture("EMPLOYEE_A_ID")}`);
  await page.setViewportSize({ width: 390, height: 900 });
  await page.getByRole("button", { name: "Mostrar QR" }).click();
  await expect(page.getByRole("dialog", { name: "Credencial QR" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Ayuda" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Reportar un problema" })).toBeHidden();
  for (const width of [320, 390, 1440]) await inspectViewport(page, "owner", "profile-credential-dialog", width, testInfo, true);
  await page.getByRole("button", { name: "Cerrar credencial" }).click();

  await page.goto("/admin/horarios");
  await page.getByRole("button", { name: "Crear horario", exact: true }).first().click();
  const scheduleDialog = page.getByRole("dialog", { name: "Crear horario" });
  await expect(scheduleDialog).toBeVisible();
  await expect(page.getByRole("button", { name: "Ayuda" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Reportar un problema" })).toBeHidden();
  await expect(scheduleDialog.getByText("Horario general de comida")).toBeVisible();
  for (const width of viewports) {
    await inspectViewport(page, "owner", "schedule-meal-dialog", width, testInfo, true, () => scheduleDialog.getByText("Horario general de comida").scrollIntoViewIfNeeded());
  }
  await scheduleDialog.getByRole("button", { name: "Cerrar" }).click();

  await page.goto("/admin/configuracion");
  await page.locator("details#avanzada > summary").click();
  await expect(page.locator("#authorized-people-title")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Enlaces de acceso" })).toBeVisible();
  for (const width of viewports) await inspectViewport(page, "owner", "invitations-and-access", width, testInfo, true, () => page.getByRole("heading", { name: "Invitar por correo" }).scrollIntoViewIfNeeded());

  const ownerScannerApi: Array<{ status: number; role?: string; error?: string }> = [];
  page.on("response", async (response) => {
    if (!new URL(response.url()).pathname.endsWith("/api/supervisor/scanner/context")) return;
    try {
      const body = await response.json() as { contexts?: Array<{ actorRole?: unknown }>; error?: { code?: unknown } };
      ownerScannerApi.push({ status: response.status(), role: typeof body.contexts?.[0]?.actorRole === "string" ? body.contexts[0].actorRole : undefined, error: typeof body.error?.code === "string" ? body.error.code : undefined });
    } catch { ownerScannerApi.push({ status: response.status() }); }
  });
  await page.getByRole("link", { name: "Escáner", exact: true }).first().click();
  await expect(page).toHaveURL(/\/scanner(?:\?|$)/);
  await expect(page.locator("h1").first(), `Owner scanner heading; API status/role only: ${JSON.stringify(ownerScannerApi)}`).toHaveText(/Escáner del propietario/i);
  const ownerBranch = page.getByLabel("Sucursal para registrar asistencia");
  if (await ownerBranch.count()) await ownerBranch.selectOption(qr.fixture("BRANCH_A_ID"));
  for (const width of viewports) await inspectViewport(page, "owner", "scanner", width, testInfo, true);

  const supervisorContext = await browser.newContext({ viewport: { width: 320, height: 900 } });
  await qr.guardBrowserOrigins(supervisorContext);
  const supervisorPage = await supervisorContext.newPage();
  try {
    await qr.signIn(supervisorPage, qr.fixture("SUPERVISOR_EMAIL"), qr.fixture("SUPERVISOR_PASSWORD"));
    await expect(supervisorPage).toHaveURL(/\/scanner(?:\?|$)/);
    await expect(supervisorPage.getByRole("heading", { name: "Escáner del supervisor" })).toBeVisible();
    for (const width of viewports) await inspectViewport(supervisorPage, "supervisor", "scanner", width, testInfo, true);
  } finally {
    await supervisorContext.close();
  }

  const employeeContext = await browser.newContext({ viewport: { width: 320, height: 900 } });
  await qr.guardBrowserOrigins(employeeContext);
  const employeePage = await employeeContext.newPage();
  try {
    await qr.signIn(employeePage, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
    await expect(employeePage).toHaveURL(/\/mi-qr(?:\?|$)/);
    await expect(employeePage.getByRole("heading", { name: /Hola,/ })).toBeVisible();
    for (const width of viewports) await inspectViewport(employeePage, "employee", "overview", width, testInfo, true);

    const tabs = ["Inicio", "Mi horario", "Asistencias", "Historial laboral", "Solicitudes y disputas", "Notificaciones", "Horas extra", "Credencial"];
    for (const width of viewports) {
      await employeePage.setViewportSize({ width, height: width <= 430 ? 900 : width === 768 ? 1024 : 1100 });
      for (const label of tabs) {
        await employeePage.getByRole("button", { name: label, exact: true }).click();
        const activeTab = width < 768
          ? employeePage.locator('nav[aria-label="Navegación móvil"] button[aria-current="page"]')
          : employeePage.locator('nav[aria-label="Secciones del portal"] button[aria-current="page"]');
        await expect(activeTab).toHaveAccessibleName(label);
        await inspectViewport(
          employeePage,
          "employee",
          `section-${label.toLowerCase().replaceAll(/[^a-z0-9]+/g, "-")}`,
          width,
          testInfo,
          label === "Solicitudes y disputas" && (width === 390 || width === 1440),
        );
      }
    }

    for (const width of [390, 1440]) {
      await employeePage.setViewportSize({ width, height: width === 390 ? 900 : 1100 });
      await employeePage.getByRole("button", { name: "Inicio", exact: true }).click();
      await employeePage.getByRole("button", { name: "Credencial", exact: true }).click();
      const credentialCard = employeePage.getByTestId("employee-credential-card");
      await expect(credentialCard).toBeVisible();
      await credentialCard.scrollIntoViewIfNeeded();
      await inspectViewport(employeePage, "employee", "credential-card", width, testInfo, true);
    }
    await employeePage.getByRole("button", { name: "Historial laboral", exact: true }).click();
    for (const width of [390, 1440]) {
      await employeePage.setViewportSize({ width, height: width === 390 ? 900 : 1100 });
      await inspectViewport(employeePage, "employee", "labor-history", width, testInfo, true);
    }
  } finally {
    await employeeContext.close();
  }

  if (evidenceDirectory) {
    const output = join(evidenceDirectory, "responsive-measurements.json");
    const sanitizedMeasurements = measurements.map(({ role, surface, requestedWidth, viewportWidth, documentWidth, bodyWidth, controlsOutsideViewport }) => ({
      role,
      surface,
      requestedWidth,
      viewportWidth,
      documentWidth,
      bodyWidth,
      controlsOutsideViewportCount: Array.isArray(controlsOutsideViewport) ? controlsOutsideViewport.length : 0,
    }));
    await writeFile(output, `${JSON.stringify({ viewports, surfaces: sanitizedMeasurements }, null, 2)}\n`, { mode: 0o600 });
    await chmod(output, 0o600);
  }
  expect(measurements.length).toBeGreaterThan(100);
});

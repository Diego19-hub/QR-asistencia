import { expect, test } from "./fixtures/qr005-test";

test("supervisor autorizado abre el escáner y un rol insuficiente no entra a administración", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("SUPERVISOR_EMAIL"), qr.fixture("SUPERVISOR_PASSWORD"));
  await expect(page).toHaveURL(/\/scanner(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Escáner del supervisor" })).toBeVisible();
  await expect(page.getByText("Dispositivo autorizado")).toBeVisible();

  await page.goto("/admin");
  await expect(page).toHaveURL(/\/login\?error=no-company/);
  await expect(page.getByText("Tu cuenta aún no está asignada a una empresa.", { exact: false })).toBeVisible();
});

test("Owner abre el escáner desde su menú y autoriza una sucursal de su empresa", async ({ page, qr }) => {
  await qr.signIn(page, qr.fixture("OWNER_EMAIL"), qr.fixture("OWNER_PASSWORD"));
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  await page.getByRole("link", { name: "Escáner", exact: true }).click();
  await expect(page).toHaveURL(/\/scanner(?:\?|$)/);
  await expect(page.getByRole("heading", { name: "Escáner del propietario" })).toBeVisible();
  let signalBranchResponse!: () => void;
  let releaseBranchResponse!: () => void;
  const branchResponseArrived = new Promise<void>((resolve) => { signalBranchResponse = resolve; });
  const branchResponseGate = new Promise<void>((resolve) => { releaseBranchResponse = resolve; });
  let ownerContextResponse: { status: number; context?: { actorRole?: string; authorized?: boolean; branchId?: string | null } } | undefined;
  const branchId = qr.fixture("BRANCH_A_ID");
  await page.route("**/api/supervisor/scanner/context", async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    const body = route.request().postDataJSON() as { branchId?: string };
    if (body.branchId !== branchId) return route.continue();
    const response = await route.fetch();
    const payload = await response.json() as { contexts?: Array<{ actorRole?: string; authorized?: boolean; branchId?: string | null }> };
    ownerContextResponse = { status: response.status(), context: payload.contexts?.[0] };
    signalBranchResponse();
    await branchResponseGate;
    await route.fulfill({ response });
  });
  await page.getByLabel("Sucursal para registrar asistencia").selectOption(qr.fixture("BRANCH_A_ID"));
  await branchResponseArrived;
  try {
    await expect(page.getByRole("status").filter({ hasText: "Validando el acceso del navegador a esta sucursal" })).toBeVisible();
    await expect(page.getByRole("status").filter({ hasText: "No fue posible autorizar el navegador" })).toBeHidden();
    expect(ownerContextResponse).toMatchObject({ status: 200, context: { actorRole: "owner", authorized: true, branchId } });
  } finally { releaseBranchResponse(); }
  await expect(page.getByText("Dispositivo autorizado")).toBeVisible();
  await expect(page.getByText(`${qr.fixture("COMPANY_A_NAME")} ·`, { exact: false })).toBeVisible();
  await page.unroute("**/api/supervisor/scanner/context");
});

test("cuentas sin membresía activa no alcanzan rutas protegidas", async ({ page, qr }) => {
  const accounts = [
    { key: "NO_MEMBERSHIP", email: qr.fixture("NO_MEMBERSHIP_EMAIL"), password: qr.fixture("NO_MEMBERSHIP_PASSWORD") },
    { key: "INACTIVE_MEMBERSHIP", email: qr.fixture("INACTIVE_MEMBERSHIP_EMAIL"), password: qr.fixture("INACTIVE_MEMBERSHIP_PASSWORD") },
    { key: "INACTIVE_EMPLOYEE", email: qr.fixture("INACTIVE_EMPLOYEE_EMAIL"), password: qr.fixture("INACTIVE_EMPLOYEE_PASSWORD") },
  ];
  for (const { key, email, password } of accounts) {
    await page.context().clearCookies();
    await qr.signIn(page, email, password);
    await expect(page).toHaveURL(/\/crear-empresa(?:\?|$)/);
    if (key === "NO_MEMBERSHIP") {
      await expect(page.getByRole("heading", { name: "Completar alta de empresa" })).toBeVisible();
    } else {
      await expect(page.getByRole("heading", { name: "Esta cuenta ya está vinculada" })).toBeVisible();
    }
  }
});

test("una membresía revocada deja de autorizar la ruta del escáner", async ({ page, browser, qr }) => {
  await qr.signIn(page, qr.fixture("REVOKED_SUPERVISOR_EMAIL"), qr.fixture("REVOKED_SUPERVISOR_PASSWORD"));
  if (new URL(page.url()).pathname === "/scanner") {
    await expect(page.getByRole("heading", { name: "Escáner del supervisor" })).toBeVisible();
    const adminContext = await browser.newContext();
    await qr.guardBrowserOrigins(adminContext);
    const adminPage = await adminContext.newPage();
    try {
      await qr.signIn(adminPage, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
      const companyId = qr.fixture("COMPANY_A_ID");
      const membershipId = qr.fixture("REVOKED_SUPERVISOR_MEMBERSHIP_ID");
      const status = await adminPage.evaluate(async ({ companyId: selectedCompanyId, membershipId: targetMembershipId }) => {
        const response = await fetch(`/api/admin/access?companyId=${selectedCompanyId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "deactivate", membershipId: targetMembershipId }),
        });
        return response.status;
      }, { companyId, membershipId });
      expect(status).toBe(200);
    } finally {
      await adminContext.close();
    }
  }
  await page.goto("/scanner");
  await expect(page).toHaveURL(/\/login(?:\?|$)/);
});

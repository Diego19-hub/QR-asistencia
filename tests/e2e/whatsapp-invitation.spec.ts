import { randomUUID } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/qr005-test";

type MailpitMessage = {
  ID?: string;
  id?: string;
  To?: { Address?: string; address?: string }[];
  to?: { Address?: string; address?: string }[];
};

async function saveVisualEvidence(page: Page, fileName: string) {
  const directory = process.env.QR0561_EVIDENCE_DIR;
  if (!directory) return;
  const targetDirectory = resolve(directory);
  await mkdir(targetDirectory, { recursive: true, mode: 0o700 });
  await page.screenshot({ path: join(targetDirectory, fileName), fullPage: true });
}

async function confirmationUrl(mailpitUrl: URL, email: string, appOrigin: string) {
  const response = await fetch(new URL("/api/v1/messages?limit=100", mailpitUrl));
  expect(response.status).toBe(200);
  const payload = await response.json() as { messages?: MailpitMessage[] } | MailpitMessage[];
  const messages = Array.isArray(payload) ? payload : payload.messages ?? [];
  const matching = messages.filter((message) => (message.To ?? message.to ?? [])
    .some((recipient) => (recipient.Address ?? recipient.address ?? "").toLowerCase() === email.toLowerCase()));
  expect(matching).toHaveLength(1);
  const messageId = matching[0].ID ?? matching[0].id;
  expect(typeof messageId).toBe("string");
  const detailResponse = await fetch(new URL(`/api/v1/message/${encodeURIComponent(messageId!)}`, mailpitUrl));
  expect(detailResponse.status).toBe(200);
  const detail = await detailResponse.json() as Record<string, unknown>;
  const body = [detail.HTML, detail.Text, detail.html, detail.text].flatMap((value) => Array.isArray(value) ? value : [value])
    .filter((value): value is string => typeof value === "string").join("\n");
  const rawHref = /href\s*=\s*["']([^"'<>]*\/auth\/confirm\?[^"'<>]+)["']/i.exec(body)?.[1];
  expect(typeof rawHref).toBe("string");
  const url = new URL(rawHref!.replaceAll("&amp;", "&"));
  expect(url.origin).toBe(appOrigin);
  expect(url.pathname).toBe("/auth/confirm");
  expect(url.searchParams.get("type")).toBe("invite");
  expect(url.searchParams.get("token_hash")).toBeTruthy();
  return url.toString();
}

async function createShareInvitation(page: Page, baseUrl: URL, email: string, role: "employee" | "supervisor", companyName: string, employeeId?: string) {
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
  expect(page.url()).toContain(baseUrl.origin);
  const navigation = page.getByRole("button", { name: "Abrir navegación" });
  if (await navigation.isVisible()) await navigation.click();
  await page.getByRole("link", { name: "Configuración", exact: true }).click();
  await expect(page).toHaveURL(/\/admin\/configuracion(?:\?|$)/);
  await page.getByRole("navigation", { name: "Secciones de Configuración", exact: true })
    .getByRole("link", { name: "Configuración avanzada" }).click();
  const advanced = page.locator("#avanzada");
  if (!(await advanced.evaluate((element) => (element as HTMLDetailsElement).open))) await advanced.locator("summary").click();
  await expect(advanced).toHaveAttribute("open", "");
  await page.locator("#usuarios-accesos").scrollIntoViewIfNeeded();
  const inviteForm = page.getByLabel("Correo de trabajo").locator("xpath=ancestor::form");
  await inviteForm.getByLabel("Correo de trabajo").fill(email);
  await inviteForm.getByRole("combobox").selectOption(role);
  if (role === "employee") {
    expect(employeeId, "Employee WhatsApp invitations must identify their existing expediente").toBeTruthy();
    const employeeSelector = inviteForm.getByLabel("Expediente a vincular");
    await expect(employeeSelector).toHaveAttribute("required", "");
    await expect(employeeSelector).toHaveValue(employeeId!);
  }
  await inviteForm.getByRole("button", { name: "Enviar invitación" }).click();
  await expect(page.getByText(email, { exact: true })).toBeVisible();
  const invitationRow = page.locator("#usuarios-accesos").locator("div.flex.flex-col.gap-3.p-3").filter({ hasText: email });
  await invitationRow.getByRole("button", { name: "Crear enlace de invitación" }).click();
  const shareInput = page.getByLabel("Enlace individual de invitación");
  await expect(shareInput).toHaveValue(/\/invitacion\/compartida#t=/);
  const shareUrl = await shareInput.inputValue();
  const whatsappButton = invitationRow.getByRole("link", { name: "Enviar invitación por WhatsApp" });
  const whatsappHref = await whatsappButton.getAttribute("href");
  expect(whatsappHref).toBeTruthy();
  const whatsappUrl = new URL(whatsappHref!);
  expect(["wa.me", "api.whatsapp.com"].includes(whatsappUrl.hostname)).toBe(true);
  const message = whatsappUrl.searchParams.get("text") ?? "";
  expect(message).toContain(shareUrl);
  expect(message).toContain(role === "employee" ? "Empleado" : "Supervisor");
  expect(message).not.toContain(`${baseUrl.origin}/mi-qr`);
  expect(message).toContain(companyName);
  const popupPromise = page.waitForEvent("popup");
  await whatsappButton.click();
  const whatsappPopup = await popupPromise;
  await whatsappPopup.close();
  return shareUrl;
}

async function createEmployeeInvitationFromDossier(page: Page, baseUrl: URL, employeeId: string, email: string) {
  await page.goto(new URL(`/admin/empleados/${employeeId}`, baseUrl).href);
  const panel = page.getByRole("region", { name: "Acceso del empleado" });
  await expect(panel).toBeVisible();
  const popupPromise = page.waitForEvent("popup");
  const createResponsePromise = page.waitForResponse((response) => response.url().includes("/api/admin/access?") && response.request().method() === "POST");
  await panel.getByRole("button", { name: "Invitar por WhatsApp" }).click();
  const [popup, createResponse] = await Promise.all([popupPromise, createResponsePromise]);
  expect(createResponse.status()).toBe(201);
  const createBody = await createResponse.json();
  expect(createBody.delivery).toBe("share");
  expect(createResponse.request().postDataJSON()).toMatchObject({ email, role: "employee", employeeId, deliveryChannel: "share" });
  const shareInput = panel.getByLabel("Enlace personal de invitación");
  await expect(shareInput).toHaveValue(/\/invitacion\/compartida#t=/);
  let shareUrl = await shareInput.inputValue();
  expect(shareUrl).not.toContain(`${baseUrl.origin}/mi-qr`);
  await popup.close();

  await page.context().grantPermissions(["clipboard-read"]);
  page.once("dialog", (dialog) => void dialog.accept());
  await panel.getByRole("button", { name: "Copiar enlace de invitación" }).click();
  await expect(panel.getByRole("status")).toContainText("Enlace de invitación copiado.");
  const copiedUrl = await page.evaluate(() => navigator.clipboard.readText());
  await expect(shareInput).toHaveValue(/\/invitacion\/compartida#t=/);
  shareUrl = await shareInput.inputValue();
  expect(copiedUrl).toBe(shareUrl);

  await panel.getByRole("button", { name: "Reenviar por correo" }).click();
  await expect(panel.getByRole("status")).toContainText("Reenviamos la invitación al correo del empleado.");
  return shareUrl;
}

async function expectInviteLoginGuidance(page: Page) {
  await expect(page.getByRole("heading", { name: "Iniciar sesión" })).toBeVisible();
  await expect(page).toHaveURL((current) => current.pathname === "/login"
    && current.searchParams.get("next") === "/invitacion/compartida");
  await expect(page.getByText(/No necesitas crear una empresa/)).toBeVisible();
  await expect(page.getByRole("link", { name: "Crear empresa" })).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Volver a la invitación" })).toBeVisible();
}

function observeInvitationLoginNavigation(page: Page) {
  const allowedPaths = new Set(["/login", "/invitacion/compartida", "/auth/confirm"]);
  const startedAt = Date.now();
  const events: { type: "navigation" | "request" | "response" | "lifecycle" | "requestfailed"; atMs: number; method?: string; path: string; status?: number; resourceType?: string; error?: string; redirectedFrom?: string | null; redirectTo?: string | null; readyState?: string; loginRedirectToShared?: boolean; loginFormPresent?: boolean; setCookieNames?: string[] }[] = [];
  const elapsed = () => Date.now() - startedAt;
  const origin = new URL(page.url()).origin;
  const safePath = (value: string) => {
    const url = new URL(value);
    return url.origin === origin && allowedPaths.has(url.pathname)
      ? `${url.pathname}${url.search ? `?keys=${[...new Set(url.searchParams.keys())].sort().join(",")}` : ""}`
      : null;
  };
  page.on("framenavigated", (frame) => {
    if (frame !== page.mainFrame()) return;
    const path = safePath(frame.url());
    if (path) events.push({ type: "navigation", atMs: elapsed(), path });
  });
  page.on("request", (request) => {
    if (!request.isNavigationRequest()) return;
    try {
      if (request.frame() !== page.mainFrame()) return;
    } catch { return; }
    const path = safePath(request.url());
    if (!path) return;
    const redirectedFrom = request.redirectedFrom();
    events.push({ type: "request", atMs: elapsed(), method: request.method(), path,
      redirectedFrom: redirectedFrom ? safePath(redirectedFrom.url()) : null });
  });
  const recordLifecycle = () => {
    const path = safePath(page.url());
    if (!path) return;
    const readyState = page.evaluate(() => document.readyState).catch(() => "unavailable");
    void readyState.then((state) => events.push({ type: "lifecycle", atMs: elapsed(), path, readyState: state }));
  };
  page.on("domcontentloaded", recordLifecycle);
  page.on("load", recordLifecycle);
  page.on("response", async (response) => {
    const path = safePath(response.url());
    if (!path) return;
    const event: typeof events[number] = { type: "response", atMs: elapsed(), method: response.request().method(), path, status: response.status() };
    if (["/login", "/auth/confirm"].includes(new URL(response.url()).pathname)) {
      try {
        const headers = await response.allHeaders();
        const location = headers.location;
        event.redirectTo = location ? safePath(new URL(location, response.url()).href) : null;
        const setCookie = headers["set-cookie"] ?? "";
        event.setCookieNames = [...new Set([...setCookie.matchAll(/(?:^|,\s*)([^=;,\s]+)=/g)].map((match) => match[1]!))].sort();
      } catch { /* A body may be unavailable for a cancelled navigation. */ }
      if (new URL(response.url()).pathname === "/login") {
        try {
          // Inspect only in memory. Never retain or print response content.
          const body = await response.text();
          event.loginRedirectToShared = body.includes("/invitacion/compartida")
            && (body.includes("NEXT_REDIRECT") || body.includes("Redirect"));
          event.loginFormPresent = /name=["']email["']|type=["']email["']/.test(body);
        } catch { /* A body may be unavailable for a cancelled navigation. */ }
      }
    }
    events.push(event);
  });
  page.on("requestfailed", (request) => {
    const path = safePath(request.url());
    if (!path) return;
    const error = request.failure()?.errorText ?? "request failed";
    events.push({ type: "requestfailed", atMs: elapsed(), method: request.method(), path, resourceType: request.resourceType(), error: /^net::ERR_[A-Z_]+$/.test(error) ? error : "request failed" });
  });
  return events;
}

async function safeInvitationLoginState(page: Page) {
  return page.evaluate((tokenKey) => {
    const headings = [...document.querySelectorAll("h1")].map((heading) => heading.textContent?.trim() ?? "");
    return {
      pathname: window.location.pathname,
      queryKeys: [...new Set(new URLSearchParams(window.location.search).keys())].sort(),
      loginHeading: headings.includes("Iniciar sesión"),
      invitationHeading: headings.includes("Invitación individual"),
      loginEmailInput: Boolean(document.querySelector('input[type="email"]')),
      authenticatedInvitationState: document.body.textContent?.includes("Sesión autenticada. El servidor comprobará") ?? false,
      readyState: document.readyState,
      visibilityState: document.visibilityState,
      historyLength: window.history.length,
      shareTokenStillInTab: Boolean(window.sessionStorage.getItem(tokenKey)),
    };
  }, "qr-share-invitation-token");
}

async function clickInvitationLoginAndVerify(page: Page) {
  const navigation = observeInvitationLoginNavigation(page);
  try {
    await page.getByRole("link", { name: "Iniciar sesión para continuar" }).click();
    await expectInviteLoginGuidance(page);
  } catch (error) {
    const state = await safeInvitationLoginState(page).catch(() => ({ unavailable: true }));
    console.error(`WHATSAPP_INVITATION_LOGIN_DIAGNOSTIC ${JSON.stringify({ navigation, state })}`);
    throw error;
  }
  return navigation;
}

async function acceptNewAccountInvitation(page: Page, shareUrl: string, email: string, role: "employee" | "supervisor", companyName: string, qr: { mailpitUrl: URL; baseUrl: URL }) {
  await page.goto(shareUrl);
  await expect(page.getByRole("heading", { name: "Invitación individual" })).toBeVisible();
  await expect(page.getByRole("heading", { name: `Te invitaron a ${companyName}` })).toBeVisible();
  await expect(page.getByText(`Acceso asignado: ${role === "employee" ? "Empleado" : "Supervisor"}`)).toBeVisible();
  await saveVisualEvidence(page, `${role}-whatsapp-invitation-mobile.png`);
  await expect(page.getByRole("link", { name: "Iniciar sesión para continuar" })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(sessionStorage.getItem("qr-share-invitation-token")))).toBe(true);
  const loginNavigation = await clickInvitationLoginAndVerify(page);

  // Open the email link in a separate tab, as an email client does. The
  // browser context shares Auth cookies while sessionStorage stays in the
  // original invitation tab, preserving its one-time WhatsApp token.
  const confirmation = await confirmationUrl(qr.mailpitUrl, email, qr.baseUrl.origin);
  const beforeConfirmationNavigation = await safeInvitationLoginState(page).catch(() => ({ unavailable: true }));
  const confirmationPage = await page.context().newPage();
  const confirmationNavigation = observeInvitationLoginNavigation(confirmationPage);
  let confirmationResponse;
  try {
    confirmationResponse = await confirmationPage.goto(confirmation, { waitUntil: "domcontentloaded" });
  } catch (error) {
    const state = await safeInvitationLoginState(page).catch(() => ({ unavailable: true }));
    const confirmationState = await safeInvitationLoginState(confirmationPage).catch(() => ({ unavailable: true }));
    console.error(`WHATSAPP_CONFIRM_NAVIGATION_DIAGNOSTIC ${JSON.stringify({ loginNavigation, confirmationNavigation, beforeConfirmationNavigation, state, confirmationState })}`);
    throw error;
  }
  expect(confirmationResponse?.status()).toBe(200);
  await expect(confirmationPage).toHaveURL(/\/auth\/confirm\?/);
  await confirmationPage.getByRole("button", { name: "Confirmar invitación" }).click();
  await expect(confirmationPage.getByRole("heading", { name: "Completar cuenta y aceptar invitación" })).toBeVisible();
  await expect(confirmationPage.getByText("Correo confirmado", { exact: true })).toBeVisible();
  await expect(confirmationPage.getByText(companyName, { exact: true })).toBeVisible();
  await expect(confirmationPage.getByText(`Acceso: ${role === "employee" ? "Empleado" : "Supervisor"}`)).toBeVisible();
  await confirmationPage.getByLabel("Nombre completo").fill(`Persona ${role} WhatsApp Sintética`);
  const emailField = confirmationPage.getByLabel("Correo electrónico");
  await expect(emailField).toHaveValue(email);
  await expect(emailField).toHaveAttribute("readonly", "");
  await saveVisualEvidence(confirmationPage, `${role}-onboarding-mobile.png`);
  const password = `Invite-${role}-${randomUUID()}-A9`;
  await confirmationPage.getByLabel("Contraseña", { exact: true }).fill(password);
  await confirmationPage.getByLabel("Confirmar contraseña", { exact: true }).fill(password);
  await confirmationPage.getByRole("button", { name: "Guardar datos y continuar" }).click();
  await expect(confirmationPage.getByRole("status")).toContainText("Cuenta configurada");

  await confirmationPage.close();
  await page.goto(shareUrl);
  await expect(page.getByText(`Acceso asignado: ${role === "employee" ? "Empleado" : "Supervisor"}`)).toBeVisible();
  await expect(page.getByRole("button", { name: "Aceptar invitación" })).toBeVisible();
  await page.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(page).toHaveURL(role === "employee" ? /\/mi-qr(?:\?|$)/ : /\/scanner(?:\?|$)/);
}

async function expectEmployeePortalLinked(page: Page, companyId: string, employeeId: string) {
  const portal = await page.evaluate(async () => {
    const response = await fetch("/api/employee/portal?page=1", { cache: "no-store" });
    return { status: response.status, body: await response.json() };
  });
  expect(portal.status).toBe(200);
  expect(portal.body.linked).toBe(true);
  expect(portal.body.items.filter((item: { company?: { id?: string } }) => item.company?.id === companyId)).toHaveLength(1);
  expect(portal.body.items).toContainEqual(expect.objectContaining({
    company: expect.objectContaining({ id: companyId }),
    employee: expect.objectContaining({ id: employeeId }),
  }));
}

async function acceptExistingAccountInvitation(page: Page, shareUrl: string, email: string, password: string, role: "employee" | "supervisor", companyId: string, companyName: string, employeeId?: string, retainedCompanyId?: string) {
  await page.goto(shareUrl);
  await expect(page.getByRole("heading", { name: `Te invitaron a ${companyName}` })).toBeVisible();
  await expect(page.getByText(`Acceso asignado: ${role === "employee" ? "Empleado" : "Supervisor"}`)).toBeVisible();
  await page.getByRole("link", { name: "Iniciar sesión para continuar" }).click();
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/invitacion\/compartida(?:\?|$)/);
  await page.getByRole("button", { name: "Aceptar invitación" }).click();
  await expect(page).toHaveURL(role === "employee" ? /\/mi-qr(?:\?|$)/ : /\/scanner(?:\?|$)/);
  const finalMemberships = await page.evaluate(async () => {
    const response = await fetch("/api/me", { cache: "no-store" });
    const body = await response.json();
    return body.memberships ?? [];
  });
  expect(finalMemberships).toContainEqual(expect.objectContaining({ companyId, role }));
  if (retainedCompanyId) {
    expect(finalMemberships.some((membership: { companyId?: string }) => membership.companyId === retainedCompanyId)).toBe(true);
  }
  if (role === "employee") {
    expect(employeeId, "Employee invitation acceptance must resolve to the selected expediente").toBeTruthy();
    await expectEmployeePortalLinked(page, companyId, employeeId!);
  }
}

test("invitación WhatsApp crea una cuenta nueva de supervisor y conserva empresa/rol tras confirmar correo", async ({ browser, qr }) => {
  const adminContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const inviteeContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await qr.guardBrowserOrigins(adminContext);
  await qr.guardBrowserOrigins(inviteeContext);
  const adminPage = await adminContext.newPage();
  const inviteePage = await inviteeContext.newPage();
  const email = `whatsapp-new-supervisor-${randomUUID()}@qr-asistencia.invalid`;
  try {
    await qr.signIn(adminPage, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
    const companyId = qr.fixture("COMPANY_A_ID");
    const companyName = qr.fixture("COMPANY_A_NAME");
    const shareUrl = await createShareInvitation(adminPage, qr.baseUrl, email, "supervisor", companyName);
    await acceptNewAccountInvitation(inviteePage, shareUrl, email, "supervisor", companyName, qr);
    const membership = await inviteePage.evaluate(async ({ companyId }) => {
      const response = await fetch("/api/me", { cache: "no-store" });
      const body = await response.json();
      return (body.memberships ?? []).find((item: { companyId?: string; company_id?: string }) => (item.companyId ?? item.company_id) === companyId)?.role ?? null;
    }, { companyId });
    expect(membership).toBe("supervisor");
  } finally { await adminContext.close(); await inviteeContext.close(); }
});

test("invitación WhatsApp incorpora una cuenta nueva y la vincula con el expediente Employee existente", async ({ browser, qr }, testInfo) => {
  const adminContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const inviteeContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await qr.guardBrowserOrigins(adminContext);
  await qr.guardBrowserOrigins(inviteeContext);
  const adminPage = await adminContext.newPage();
  const inviteePage = await inviteeContext.newPage();
  expect(testInfo.retry).toBeLessThan(2);
  const retryFixtures = [
    { email: qr.fixture("WHATSAPP_NEW_EMPLOYEE_EMAIL_RETRY_0"), employeeId: qr.fixture("WHATSAPP_NEW_EMPLOYEE_TARGET_ID_RETRY_0") },
    { email: qr.fixture("WHATSAPP_NEW_EMPLOYEE_EMAIL_RETRY_1"), employeeId: qr.fixture("WHATSAPP_NEW_EMPLOYEE_TARGET_ID_RETRY_1") },
  ] as const;
  const { email, employeeId } = retryFixtures[testInfo.retry];
  try {
    await qr.signIn(adminPage, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
    const companyName = qr.fixture("COMPANY_A_NAME");
    const shareUrl = await createEmployeeInvitationFromDossier(adminPage, qr.baseUrl, employeeId, email);
    await acceptNewAccountInvitation(inviteePage, shareUrl, email, "employee", companyName, qr);
    await expectEmployeePortalLinked(inviteePage, qr.fixture("COMPANY_A_ID"), employeeId);
  } finally { await adminContext.close(); await inviteeContext.close(); }
});

test("invitación WhatsApp activa la empresa invitada de una cuenta Employee existente y conserva sus membresías", async ({ browser, qr }, testInfo) => {
  const adminContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const inviteeContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await qr.guardBrowserOrigins(adminContext);
  await qr.guardBrowserOrigins(inviteeContext);
  const adminPage = await adminContext.newPage();
  const inviteePage = await inviteeContext.newPage();
  const retry = testInfo.retry;
  expect(retry).toBeLessThan(2);
  const retryFixtures = [
    { email: qr.fixture("WHATSAPP_EXISTING_EMPLOYEE_EMAIL_RETRY_0"), password: qr.fixture("WHATSAPP_EXISTING_EMPLOYEE_PASSWORD_RETRY_0"), employeeId: qr.fixture("WHATSAPP_EXISTING_EMPLOYEE_TARGET_ID_RETRY_0") },
    { email: qr.fixture("WHATSAPP_EXISTING_EMPLOYEE_EMAIL_RETRY_1"), password: qr.fixture("WHATSAPP_EXISTING_EMPLOYEE_PASSWORD_RETRY_1"), employeeId: qr.fixture("WHATSAPP_EXISTING_EMPLOYEE_TARGET_ID_RETRY_1") },
  ];
  const { email: inviteeEmail, password: inviteePassword, employeeId } = retryFixtures[retry];
  try {
    await qr.signIn(adminPage, qr.fixture("ADMIN_B_EMAIL"), qr.fixture("ADMIN_B_PASSWORD"));
    const shareUrl = await createShareInvitation(adminPage, qr.baseUrl, inviteeEmail, "employee", qr.fixture("COMPANY_B_NAME"), employeeId);
    await acceptExistingAccountInvitation(inviteePage, shareUrl, inviteeEmail, inviteePassword, "employee", qr.fixture("COMPANY_B_ID"), qr.fixture("COMPANY_B_NAME"), employeeId, qr.fixture("COMPANY_A_ID"));
  } finally { await adminContext.close(); await inviteeContext.close(); }
});

test("invitación WhatsApp activa la empresa invitada de una cuenta Supervisor existente y conserva sus membresías", async ({ browser, qr }, testInfo) => {
  const adminContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  const inviteeContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
  await qr.guardBrowserOrigins(adminContext);
  await qr.guardBrowserOrigins(inviteeContext);
  const adminPage = await adminContext.newPage();
  const inviteePage = await inviteeContext.newPage();
  const retry = testInfo.retry;
  expect(retry).toBeLessThan(2);
  const retryFixtures = [
    { email: qr.fixture("WHATSAPP_EXISTING_SUPERVISOR_EMAIL_RETRY_0"), password: qr.fixture("WHATSAPP_EXISTING_SUPERVISOR_PASSWORD_RETRY_0") },
    { email: qr.fixture("WHATSAPP_EXISTING_SUPERVISOR_EMAIL_RETRY_1"), password: qr.fixture("WHATSAPP_EXISTING_SUPERVISOR_PASSWORD_RETRY_1") },
  ];
  const { email: inviteeEmail, password: inviteePassword } = retryFixtures[retry];
  try {
    await qr.signIn(adminPage, qr.fixture("ADMIN_B_EMAIL"), qr.fixture("ADMIN_B_PASSWORD"));
    const shareUrl = await createShareInvitation(adminPage, qr.baseUrl, inviteeEmail, "supervisor", qr.fixture("COMPANY_B_NAME"));
    await acceptExistingAccountInvitation(inviteePage, shareUrl, inviteeEmail, inviteePassword, "supervisor", qr.fixture("COMPANY_B_ID"), qr.fixture("COMPANY_B_NAME"), undefined, qr.fixture("COMPANY_A_ID"));
  } finally { await adminContext.close(); await inviteeContext.close(); }
});

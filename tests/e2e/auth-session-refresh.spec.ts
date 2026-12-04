import { expect, test } from "./fixtures/qr005-test";

type Cookie = { name: string; value: string };

function readAuthSession(cookies: Cookie[]) {
  const chunks = cookies.filter((cookie) => /^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name));
  expect(chunks.length).toBeGreaterThan(0);
  const baseName = chunks[0].name.replace(/\.\d+$/, "");
  const ordered = chunks.filter((cookie) => cookie.name === baseName || cookie.name.startsWith(`${baseName}.`))
    .sort((left, right) => {
      const leftIndex = left.name === baseName ? -1 : Number(left.name.slice(baseName.length + 1));
      const rightIndex = right.name === baseName ? -1 : Number(right.name.slice(baseName.length + 1));
      return leftIndex - rightIndex;
    });
  let encoded = ordered.map(({ value }) => value).join("");
  if (encoded.startsWith("base64-")) encoded = Buffer.from(encoded.slice(7), "base64url").toString("utf8");
  const session = JSON.parse(decodeURIComponent(encoded)) as { access_token?: string; refresh_token?: string; expires_at?: number };
  expect(session.access_token).toBeTruthy();
  expect(session.refresh_token).toBeTruthy();
  const payload = session.access_token!.split(".")[1];
  expect(payload).toBeTruthy();
  const exp = Number(JSON.parse(Buffer.from(payload, "base64url").toString("utf8")).exp);
  expect(Number.isFinite(exp)).toBe(true);
  return { exp, refreshToken: session.refresh_token! };
}

test("sesión recupera tras expiración real del JWT para Owner, Supervisor y Empleado", async ({ browser, qr }) => {
  test.setTimeout(240_000);
  const roles = [
    { name: "Owner", email: qr.fixture("OWNER_EMAIL"), password: qr.fixture("OWNER_PASSWORD"), destination: "/admin" },
    { name: "Supervisor", email: qr.fixture("SUPERVISOR_EMAIL"), password: qr.fixture("SUPERVISOR_PASSWORD"), destination: "/scanner" },
    { name: "Empleado", email: qr.fixture("EMPLOYEE_EMAIL"), password: qr.fixture("EMPLOYEE_PASSWORD"), destination: "/mi-qr" },
  ];

  const issued = await Promise.all(roles.map(async (role) => {
    const context = await browser.newContext();
    await qr.guardBrowserOrigins(context);
    const page = await context.newPage();
    await page.goto("/login");
    await page.getByLabel("Correo electrónico").fill(role.email);
    await page.getByLabel("Contraseña").fill(role.password);
    await page.getByLabel("Mantener sesión iniciada en este dispositivo").check();
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page).toHaveURL(new RegExp(`${role.destination.replaceAll("/", "\\/")}(?:\\?|$)`));
    const cookies = await context.cookies(qr.baseUrl.href);
    const preference = cookies.find((cookie) => cookie.name === "qr_remember_session");
    expect(preference?.httpOnly).toBe(true);
    expect(preference?.expires).toBeGreaterThan(Date.now() / 1000 + 29 * 24 * 60 * 60);
    const auth = readAuthSession(cookies);
    expect(auth.exp).toBeGreaterThan(Date.now() / 1000 + 90);
    const storageState = await context.storageState();
    await context.close();
    return { ...role, auth, storageState };
  }));

  const lastIssuedJwtExpiry = Math.max(...issued.map(({ auth }) => auth.exp));
  const waitUntilExpiryMs = Math.max(0, (lastIssuedJwtExpiry + 2) * 1000 - Date.now());
  await new Promise((resolve) => setTimeout(resolve, waitUntilExpiryMs));
  expect(Date.now() / 1000).toBeGreaterThan(lastIssuedJwtExpiry);

  await Promise.all(issued.map(async (role) => {
    const context = await browser.newContext({ storageState: role.storageState });
    await qr.guardBrowserOrigins(context);
    const page = await context.newPage();

    // Model a suspended/offline browser after the JWT has really expired. No
    // request reaches Auth until connectivity returns, so the refresh token is
    // not consumed or replaced during the interruption.
    await context.setOffline(true);
    await expect(page.goto(new URL(role.destination, qr.baseUrl).href)).rejects.toThrow();
    await context.setOffline(false);

    // Reopen through /login so Auth refreshes before its role redirect, while
    // an API request races it with the same expired access/refresh-token pair.
    const [navigation, meResponse] = await Promise.all([
      page.goto(new URL("/login", qr.baseUrl).href),
      page.request.get(new URL("/api/me", qr.baseUrl).href),
    ]);
    expect(navigation?.status()).toBeLessThan(400);
    await expect(page).toHaveURL(new RegExp(`${role.destination.replaceAll("/", "\\/")}(?:\\?|$)`));
    expect(meResponse.status()).toBe(200);

    const renewedCookies = await context.cookies(qr.baseUrl.href);
    const renewedPreference = renewedCookies.find((cookie) => cookie.name === "qr_remember_session");
    expect(renewedPreference?.expires).toBeGreaterThan(Date.now() / 1000 + 29 * 24 * 60 * 60);
    const renewed = readAuthSession(renewedCookies);
    expect(renewed.exp).toBeGreaterThan(role.auth.exp);
    expect(renewed.refreshToken).not.toBe(role.auth.refreshToken);
    await context.close();
  }));
});

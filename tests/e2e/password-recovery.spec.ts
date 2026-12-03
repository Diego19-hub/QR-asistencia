import { expect, test } from "./fixtures/qr005-test";

type MailpitMessage = {
  ID?: string;
  id?: string;
  To?: { Address?: string; address?: string }[];
  to?: { Address?: string; address?: string }[];
};

async function recoveryEmailLink(mailpitUrl: URL, email: string, authOrigin: string) {
  const listResponse = await fetch(new URL("/api/v1/messages?limit=100", mailpitUrl));
  expect(listResponse.status).toBe(200);
  const payload = await listResponse.json() as { messages?: MailpitMessage[] } | MailpitMessage[];
  const messages = Array.isArray(payload) ? payload : payload.messages ?? [];
  const matches = messages.filter((message) => (message.To ?? message.to ?? [])
    .some((recipient) => (recipient.Address ?? recipient.address ?? "").toLowerCase() === email.toLowerCase()));
  expect(matches).toHaveLength(1);
  const id = matches[0].ID ?? matches[0].id;
  expect(id).toBeTruthy();
  const detailResponse = await fetch(new URL(`/api/v1/message/${encodeURIComponent(id!)}`, mailpitUrl));
  expect(detailResponse.status).toBe(200);
  const detail = await detailResponse.json() as Record<string, unknown>;
  const body = [detail.HTML, detail.Text, detail.html, detail.text]
    .filter((value): value is string => typeof value === "string").join("\n");
  const candidate = body.match(/https?:\/\/[^\s"'<>]+/g)?.map((value) => value.replaceAll("&amp;", "&"))
    .find((value) => value.includes("type=recovery"));
  expect(candidate).toBeTruthy();
  const link = new URL(candidate!);
  expect(link.origin).toBe(authOrigin);
  expect(link.pathname).toMatch(/\/auth\/v1\/verify$/);
  expect(link.searchParams.get("type")).toBe("recovery");
  expect(link.searchParams.get("redirect_to")).toContain("/auth/callback?next=%2Frestablecer-contrasena");
  return link.href;
}

test("recuperación de contraseña valida el correo local, PKCE, enlaces inválidos/reutilizados y regresión de login", async ({ page, qr }) => {
  const email = qr.fixture("RECOVERY_EMAIL");
  const oldPassword = qr.fixture("RECOVERY_PASSWORD");
  const newPassword = "Nueva-Qr053-" + Math.random().toString(36).slice(2, 12);

  await page.goto("/restablecer-contrasena");
  await expect(page).toHaveURL(/\/login\?error=auth/);
  await page.goto("/auth/callback?next=%2Frestablecer-contrasena&code=invalid-synthetic-code");
  await expect(page).toHaveURL(/\/login\?error=auth/);
  await page.goto("/auth/callback?next=%2Frestablecer-contrasena&error=access_denied&error_code=otp_expired");
  await expect(page).toHaveURL(/\/login\?error=auth/);

  await page.goto("/login");
  await page.getByRole("link", { name: "¿Olvidaste tu contraseña?" }).click();
  await expect(page).toHaveURL(/\/recuperar-contrasena$/);
  await page.getByLabel("Correo electrónico").fill("no-existe-qr053@qr-asistencia.invalid");
  await page.getByRole("button", { name: "Enviar instrucciones" }).click();
  await expect(page.getByRole("status")).toHaveText("Si la cuenta existe, enviaremos un enlace de recuperación.");
  const unknownMailResponse = await fetch(new URL("/api/v1/messages?limit=100", qr.mailpitUrl));
  expect(unknownMailResponse.status).toBe(200);
  const unknownMailPayload = await unknownMailResponse.json() as { messages?: MailpitMessage[] } | MailpitMessage[];
  const unknownMessages = Array.isArray(unknownMailPayload) ? unknownMailPayload : unknownMailPayload.messages ?? [];
  expect(unknownMessages.some((message) => (message.To ?? message.to ?? [])
    .some((recipient) => (recipient.Address ?? recipient.address ?? "").toLowerCase() === "no-existe-qr053@qr-asistencia.invalid"))).toBe(false);

  await page.goto("/recuperar-contrasena");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByRole("button", { name: "Enviar instrucciones" }).click();
  await expect(page.getByRole("status")).toHaveText("Si la cuenta existe, enviaremos un enlace de recuperación.");

  const link = await recoveryEmailLink(qr.mailpitUrl, email, qr.supabaseUrl.origin);
  await page.goto(link);
  await expect(page).toHaveURL(/\/restablecer-contrasena$/);
  await expect(page.getByRole("heading", { name: "Crear nueva contraseña" })).toBeVisible();
  await page.getByLabel("Nueva contraseña").fill(newPassword);
  await page.getByLabel("Confirmar contraseña").fill(newPassword + "diferente");
  await page.getByRole("button", { name: "Restablecer contraseña" }).click();
  await expect(page).toHaveURL(/\/restablecer-contrasena\?error=invalid/);
  await expect(page.locator('p[role="alert"]')).toContainText("deben coincidir");

  await page.getByLabel("Nueva contraseña").fill("corta");
  await page.getByLabel("Confirmar contraseña").fill("corta");
  await page.getByRole("button", { name: "Restablecer contraseña" }).click();
  await expect(page).toHaveURL(/\/restablecer-contrasena\?error=invalid/);

  await page.getByLabel("Nueva contraseña").fill(newPassword);
  await page.getByLabel("Confirmar contraseña").fill(newPassword);
  await page.getByRole("button", { name: "Restablecer contraseña" }).click();
  await expect(page).toHaveURL(/\/login\?password=updated/);
  await expect(page.getByRole("status")).toContainText("La contraseña se actualizó");

  await page.goto(link);
  await expect(page).toHaveURL(/\/login\?error=auth/);
  await page.goto("/login");
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(oldPassword);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/login\?error=credentials/);
  await page.getByLabel("Correo electrónico").fill(email);
  await page.getByLabel("Contraseña").fill(newPassword);
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page).toHaveURL(/\/admin(?:\?|$)/);
});

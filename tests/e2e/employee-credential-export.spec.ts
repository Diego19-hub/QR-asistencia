import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./fixtures/qr005-test";
import { sanitizeQr070Text, writeQr070Diagnostic } from "../helpers/qr070-diagnostics.mjs";

const zxingBrowserBundle = resolve(process.cwd(), "node_modules/@zxing/browser/umd/zxing-browser.min.js");
const browserErrors = new WeakMap<Page, string[]>();

test.afterEach(async ({ page }, testInfo) => {
  const directory = process.env.QR070_DIAGNOSTICS_DIR;
  if (!directory) return;
  let navigation;
  try {
    navigation = await page.locator("nav").evaluateAll((navs) => navs.map((nav) => ({
      role: "navigation",
      accessibleName: nav.getAttribute("aria-label") ?? "",
      visible: nav.getClientRects().length > 0 && getComputedStyle(nav).display !== "none",
      buttons: [...nav.querySelectorAll("button")].map((button) => {
        const ariaLabel = button.getAttribute("aria-label");
        const text = (button.innerText ?? "").replace(/\s+/g, " ").trim();
        return {
          role: "button",
          accessibleName: ariaLabel || text,
          ariaLabel,
          text,
          visible: button.getClientRects().length > 0 && getComputedStyle(button).display !== "none",
          disabled: button.disabled,
        };
      }),
    })));
  } catch (error) {
    navigation = { captureError: sanitizeQr070Text(error instanceof Error ? error.message : "DOM snapshot unavailable") };
  }
  await writeQr070Diagnostic(directory, "credential-export.json", {
    scenario: "employee credential QR export",
    status: testInfo.status,
    effectiveRetries: testInfo.project.retries,
    navigation: Array.isArray(navigation) ? navigation.map((nav) => ({
      ...nav,
      accessibleName: sanitizeQr070Text(nav.accessibleName),
      buttons: nav.buttons.map((button) => ({ ...button, accessibleName: sanitizeQr070Text(button.accessibleName), ariaLabel: button.ariaLabel ? sanitizeQr070Text(button.ariaLabel) : null, text: sanitizeQr070Text(button.text) })),
    })) : navigation,
    browserErrors: browserErrors.get(page) ?? [],
  });
});

async function decodeDataUrl(page: Page, dataUrl: string) {
  const hasDecoder = await page.evaluate(() => Boolean((window as Window & { ZXingBrowser?: { BrowserQRCodeReader?: unknown } }).ZXingBrowser?.BrowserQRCodeReader));
  if (!hasDecoder) await page.addScriptTag({ path: zxingBrowserBundle });
  return page.evaluate(async (source) => {
    const readerType = (window as Window & { ZXingBrowser?: { BrowserQRCodeReader?: new () => { decodeFromImageElement(source: HTMLImageElement): Promise<{ getText(): string }> } } }).ZXingBrowser?.BrowserQRCodeReader;
    if (!readerType) throw new Error("ZXing QR decoder is unavailable in the browser.");
    const image = new Image();
    image.src = source;
    await image.decode();
    try {
      return (await new readerType().decodeFromImageElement(image)).getText();
    } catch {
      throw new Error("ZXing could not decode the exported QR image.");
    }
  }, dataUrl);
}

async function decodeBuffer(page: Page, bytes: Buffer, mimeType: string) {
  return decodeDataUrl(page, `data:${mimeType};base64,${bytes.toString("base64")}`);
}

function embeddedJpegFromPdf(pdf: Buffer) {
  const source = pdf.toString("latin1");
  const imageMarker = source.indexOf("/Subtype /Image");
  expect(imageMarker).toBeGreaterThan(0);
  const dictionaryStart = source.lastIndexOf("<<", imageMarker);
  const dictionaryEnd = source.indexOf(">>", imageMarker);
  const dictionary = source.slice(dictionaryStart, dictionaryEnd);
  const length = Number(/\/Length\s+(\d+)/.exec(dictionary)?.[1]);
  expect(Number.isInteger(length) && length > 0).toBe(true);
  const streamMarker = Buffer.from("stream\n", "latin1");
  const streamOffset = pdf.indexOf(streamMarker, dictionaryEnd);
  expect(streamOffset).toBeGreaterThan(dictionaryEnd);
  return pdf.subarray(streamOffset + streamMarker.length, streamOffset + streamMarker.length + length);
}

async function openCredentialTab(page: Page) {
  const navigation = page.getByRole("navigation", { name: /^(Secciones del portal|Navegación móvil)$/ });
  const tab = navigation.getByRole("button", { name: "Credencial", exact: true });
  await expect(tab).toHaveCount(1);
  await expect(tab).toBeVisible();
  await tab.click();
}

test("credencial QR descarga PNG y PDF decodificables, imprime y bloquea exportar tras revocación", async ({ browser, page, qr }, testInfo) => {
  if (process.env.QR0679_STRICT_E2E === "1") expect(testInfo.project.retries).toBe(0);
  const errors: string[] = [];
  browserErrors.set(page, errors);
  page.on("pageerror", (error) => errors.push(sanitizeQr070Text(error.message)));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(sanitizeQr070Text(message.text()));
  });
  const downloads: string[] = [];
  await page.context().addInitScript(() => {
    window.print = () => { document.documentElement.dataset.qrPrintInvoked = "true"; };
  });
  page.on("download", (download) => downloads.push(download.suggestedFilename()));

  await qr.signIn(page, qr.fixture("EMPLOYEE_EMAIL"), qr.fixture("EMPLOYEE_PASSWORD"));
  await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
  await openCredentialTab(page);
  const card = page.getByTestId("employee-credential-card");
  await expect(card).toBeVisible();
  const previewUrl = await card.getAttribute("src");
  expect(previewUrl).toMatch(/^data:image\/png;base64,/);
  const originalToken = await decodeDataUrl(page, previewUrl!);
  expect(originalToken).toMatch(/^[A-Za-z0-9_-]{40,60}$/);

  const foreignStatus = await page.evaluate(async (employeeId) => fetch(`/api/employee/credential?employeeId=${encodeURIComponent(employeeId)}`, { cache: "no-store" }).then((response) => response.status), qr.fixture("EMPLOYEE_B_ID"));
  expect(foreignStatus).toBe(403);

  const [pngDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Descargar PNG" }).click()]);
  expect(pngDownload.suggestedFilename()).toBe("credencial-qr.png");
  const png = await readFile((await pngDownload.path())!);
  expect(png.subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
  const pngToken = await decodeBuffer(page, png, "image/png");
  expect(pngToken).toBe(originalToken);

  const [pdfDownload] = await Promise.all([page.waitForEvent("download"), page.getByRole("button", { name: "Descargar PDF" }).click()]);
  expect(pdfDownload.suggestedFilename()).toBe("credencial-qr.pdf");
  const pdf = await readFile((await pdfDownload.path())!);
  const pdfText = pdf.toString("latin1");
  expect(pdfText).toMatch(/\/MediaBox \[0 0 242\.646 153\.071\]/);
  const pdfCardJpeg = embeddedJpegFromPdf(pdf);
  expect(pdfCardJpeg.subarray(0, 2).toString("hex")).toBe("ffd8");
  const pdfToken = await decodeBuffer(page, pdfCardJpeg, "image/jpeg");
  expect(pdfToken).toBe(originalToken);

  const popupPromise = page.waitForEvent("popup");
  await page.getByRole("button", { name: "Imprimir" }).click();
  const popup = await popupPromise;
  const printImage = popup.locator("img[alt='Credencial QR']");
  await expect(printImage).toBeVisible();
  const printUrl = await printImage.getAttribute("src");
  expect(await decodeDataUrl(page, printUrl!)).toBe(originalToken);
  expect(await popup.locator("style").innerText()).toContain("85.6mm 54mm");
  await expect.poll(() => popup.locator("html").getAttribute("data-qr-print-invoked")).toBe("true");
  await popup.close();

  const adminContext = await browser.newContext();
  await qr.guardBrowserOrigins(adminContext);
  const adminPage = await adminContext.newPage();
  try {
    await qr.signIn(adminPage, qr.fixture("ADMIN_EMAIL"), qr.fixture("ADMIN_PASSWORD"));
    await expect(adminPage).toHaveURL(/\/admin(?:\?|$)/);
    const revokeStatus = await adminPage.evaluate(async ({ employeeId, companyId }) => fetch(`/api/employees/${employeeId}/qr?companyId=${encodeURIComponent(companyId)}`, { method: "DELETE" }).then((response) => response.status), {
      employeeId: qr.fixture("EMPLOYEE_A_ID"), companyId: qr.fixture("COMPANY_A_ID"),
    });
    expect(revokeStatus).toBe(200);
  } finally {
    await adminContext.close();
  }

  const pngButtonAfterRevocation = page.getByRole("button", { name: "Descargar PNG" });
  if (await pngButtonAfterRevocation.count()) await pngButtonAfterRevocation.click();
  else {
    await page.reload();
    await expect(page).toHaveURL(/\/mi-qr(?:\?|$)/);
    await openCredentialTab(page);
  }
  const revokedCredential = await page.evaluate(async (employeeId) => {
    const response = await fetch(`/api/employee/credential?employeeId=${encodeURIComponent(employeeId)}`, { cache: "no-store" });
    const body = await response.json() as { status?: string; token?: string };
    return { httpStatus: response.status, status: body.status, exposesToken: typeof body.token === "string" };
  }, qr.fixture("EMPLOYEE_A_ID"));
  expect(revokedCredential).toEqual({ httpStatus: 200, status: "revoked", exposesToken: false });
  await expect(page.getByText(/credencial (?:ya no está activa|fue revocada)/i)).toBeVisible();
  expect(downloads).toEqual(["credencial-qr.png", "credencial-qr.pdf"]);
});

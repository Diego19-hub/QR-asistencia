import { chmod, mkdir } from "node:fs/promises";
import { isAbsolute, relative, resolve, sep } from "node:path";
import type { Locator, Page } from "@playwright/test";

const evidenceNames = new Set([
  "owner-attendance-correction-review.png",
  "employee-correction-review.png",
  "shared-calculator-mobile.png",
  "owner-agreement-review.png",
  "owner-correction-notification.png",
  "employee-correction-notification.png",
]);

function evidenceDirectory() {
  const configured = process.env.QR066_EVIDENCE_DIR;
  const runnerTemp = process.env.RUNNER_TEMP;
  if (!configured || !runnerTemp) return null;

  const root = resolve(runnerTemp);
  const directory = resolve(configured);
  const relativePath = relative(root, directory);
  if (relativePath !== "qr066-evidence" || isAbsolute(relativePath) || relativePath.startsWith(`..${sep}`)) {
    throw new Error("QR-066 visual evidence must be written only to RUNNER_TEMP/qr066-evidence.");
  }
  return directory;
}

export async function captureQR066Evidence(page: Page, name: string, target?: Locator) {
  const directory = evidenceDirectory();
  if (!directory) return;
  const fileName = `${name}.png`;
  if (!evidenceNames.has(fileName)) throw new Error(`QR-066 evidence name is not allowlisted: ${name}`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await chmod(directory, 0o700);
  const path = resolve(directory, fileName);
  const relativePath = relative(directory, path);
  if (isAbsolute(relativePath) || relativePath.startsWith(`..${sep}`)) throw new Error("QR-066 evidence path escaped its allowlisted directory.");
  const screenshotTarget = target ?? page;
  await screenshotTarget.screenshot({
    path,
    fullPage: false,
    animations: "disabled",
    mask: [page.locator('input[type="password"]')],
  });
  await chmod(path, 0o600);
}

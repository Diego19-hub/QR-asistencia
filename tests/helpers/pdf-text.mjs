import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

export function extractPdfText(bytes) {
  const extracted = spawnSync("pdftotext", ["-layout", "-", "-"], { input: bytes, encoding: "utf8", maxBuffer: 8 * 1024 * 1024 });
  assert.equal(extracted.error, undefined, "pdftotext must be installed to inspect generated PDF text");
  assert.equal(extracted.status, 0, "pdftotext must decode the generated PDF");
  return extracted.stdout;
}

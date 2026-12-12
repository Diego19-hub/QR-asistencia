import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";

const allowedFiles = new Set(["server-actions.json", "credential-export.json"]);

export function sanitizeQr070Text(value) {
  return String(value ?? "")
    .replace(/https?:\/\/[^\s"'<>]+/gi, "[url]")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[redacted-token]")
    .replace(/\b[A-Za-z0-9_-]{40,}\b/g, "[redacted-token]")
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/gi, "[id]")
    .replace(/\b(password|authorization|cookie|token|secret)\s*[:=]\s*[^\s,;]+/gi, "$1=[redacted]")
    .replace(/[\r\n\t]+/g, " ")
    .slice(0, 240);
}

export async function writeQr070Diagnostic(directory, filename, diagnostic) {
  if (!directory || !allowedFiles.has(filename)) return;
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(join(directory, filename), `${JSON.stringify(diagnostic, null, 2)}\n`, { mode: 0o600 });
}

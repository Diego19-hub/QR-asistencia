import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isLegalDocumentPublishable } from "../src/lib/legal/publication-policy.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const approved = {
  approved: true,
  approvalReference: "LEGAL-APPROVAL-1",
  version: "1.0",
  effectiveDate: "2026-12-01",
  sections: [{ heading: "Alcance", paragraphs: ["Texto aprobado."] }],
};

test("la publicación requiere bandera exacta, aprobación, versión, vigencia y contenido", () => {
  assert.equal(isLegalDocumentPublishable(undefined, approved), false);
  assert.equal(isLegalDocumentPublishable("false", approved), false);
  assert.equal(isLegalDocumentPublishable("TRUE", approved), false);
  assert.equal(isLegalDocumentPublishable("true", { ...approved, approved: false }), false);
  assert.equal(isLegalDocumentPublishable("true", { ...approved, approvalReference: null }), false);
  assert.equal(isLegalDocumentPublishable("true", { ...approved, version: null }), false);
  assert.equal(isLegalDocumentPublishable("true", { ...approved, effectiveDate: "2026-02-31" }), false);
  assert.equal(isLegalDocumentPublishable("true", { ...approved, sections: [] }), false);
  assert.equal(isLegalDocumentPublishable("true", approved), true);
});

test("las rutas públicas son dinámicas y llaman notFound si el gate del servidor no publica", () => {
  for (const [slug, file] of [["privacidad", "privacidad"], ["terminos", "terminos"]]) {
    const source = readFileSync(path.join(root, "src/app", slug, "page.tsx"), "utf8");
    assert.match(source, /dynamic = "force-dynamic"/);
    assert.match(source, /getPublishedLegalDocument/);
    assert.match(source, /if \(!document\) notFound\(\)/);
    assert.equal(source.includes("docs/legal"), false);
    assert.equal(existsSync(path.join(root, "public", file + ".md")), false);
  }
});

test("el servidor no importa borradores y el registro inicial permanece sin aprobar", () => {
  const source = readFileSync(path.join(root, "src/lib/legal/public-documents.ts"), "utf8");
  assert.match(source, /import "server-only"/);
  assert.match(source, /QR_LEGAL_DOCUMENTS_PUBLISHED === "true"/);
  assert.equal(source.includes("docs/legal/"), false);
  assert.equal(source.includes("approved: false"), true);
  assert.equal(source.includes("sections: []"), true);
  assert.equal(readdirSync(path.join(root, "public")).some((entry) => entry === "legal"), false);
});

test("login, alta de empresa y portal solo preparan enlaces condicionados al estado publicado", () => {
  const sources = [
    "src/app/(auth)/login/page.tsx",
    "src/app/(auth)/crear-empresa/page.tsx",
    "src/app/(employee)/mi-qr/page.tsx",
    "src/app/(auth)/crear-empresa/registration-form.tsx",
    "src/components/employee/employee-portal.tsx",
  ].map((file) => readFileSync(path.join(root, file), "utf8"));
  assert.equal(sources.every((source) => source.includes("LegalDocumentLinks") || source.includes("legalDocumentsAvailable")), true);
  assert.equal(sources.some((source) => /name=["'](?:legal|privacy|terms)["'][^>]*type=["']checkbox/.test(source)), false);
});

test("invitaciones, Owner y Supervisor reutilizan el gate de publicación sin aceptación", () => {
  const sources = [
    "src/app/(auth)/invitacion/page.tsx",
    "src/app/(auth)/invitacion/compartida/page.tsx",
    "src/app/(admin)/admin/layout.tsx",
    "src/components/admin/admin-shell.tsx",
    "src/app/(supervisor)/scanner/page.tsx",
  ].map((file) => readFileSync(path.join(root, file), "utf8"));
  assert.equal(sources.every((source) => source.includes("LegalDocumentLinks") || source.includes("legalDocumentsAvailable")), true);
  assert.equal(sources.some((source) => /type=["']checkbox["'][^>]*(?:legal|privacy|terms)|(?:legal|privacy|terms)[^>]*type=["']checkbox["']/.test(source)), false);
  assert.equal(sources.every((source) => source.includes("arePublicLegalDocumentsAvailable") || source.includes("legalDocumentsAvailable")), true);
});

test("la vista previa solo lee borradores allowlisted en desarrollo y loopback", () => {
  const source = readFileSync(path.join(root, "src/app/dev/legal-preview/[document]/page.tsx"), "utf8");
  assert.match(source, /process\.env\.NODE_ENV !== "development"/);
  assert.match(source, /process\.env\.QR_LOCAL_LEGAL_PREVIEW !== "true"/);
  assert.match(source, /!isLoopback\(process\.env\.HOSTNAME \?\? null\)/);
  assert.match(source, /isLoopback\(host\)/);
  assert.match(source, /forwardedFor && !isLoopback\(forwardedFor\)/);
  assert.match(source, /Object\.hasOwn\(drafts, document\)/);
  assert.match(source, /readFile\(join\(process\.cwd\(\), "docs", "legal", draft\.file\), "utf8"\)/);
  assert.match(source, /if \(!isLoopback\(host\).*notFound\(\)/s);
  for (const file of ["AVISO-PRIVACIDAD-INTEGRAL-BORRADOR.md", "TERMINOS-SERVICIO-BORRADOR.md", "PROCEDIMIENTO-ARCO-BORRADOR.md"]) {
    assert.equal(source.includes(file), true);
  }
  const packageJson = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));
  assert.equal(packageJson.scripts["dev:legal-preview"], "QR_LOCAL_LEGAL_PREVIEW=true HOSTNAME=127.0.0.1 next dev --hostname 127.0.0.1");
});

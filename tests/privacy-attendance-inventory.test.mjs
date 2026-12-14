import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (file) => readFileSync(path.join(root, file), "utf8");

test("el inventario PRIV incluye Owner Direct, conformidad y expediente descargable", () => {
  const inventory = read("docs/PRIVACY-DATA-INVENTORY.md");
  const retention = read("docs/legal/POLITICA-RETENCION-DATOS-BORRADOR.md");
  const dossier = read("src/lib/reports/employee-dossier.ts");

  for (const term of ["Registro directo Owner", "Conformidad de registro directo Employee", "Expediente electrónico de asistencia", "no-store, private", "HASH"])
    assert.match(inventory, new RegExp(term, "i"));
  assert.match(retention, /registro directo Owner y acuse Employee/i);
  assert.match(retention, /expediente técnico JSON\/PDF\/XLSX/i);
  assert.match(dossier, /attendance_owner_direct_entries/);
  assert.match(dossier, /attendance_owner_direct_acknowledgements/);
  assert.match(dossier, /no determina admisibilidad, autenticidad certificada ni valor probatorio pleno/);
});

test("el expediente permanece acotado a permisos existentes y no persiste en la respuesta", () => {
  const route = read("src/app/api/reports/export/route.ts");
  const data = read("src/lib/reports/data.ts");
  assert.match(route, /resolveAdminScope\(request\)/);
  assert.match(route, /p_permission: "attendance\.read"/);
  assert.match(route, /includeDossier && !employeeId/);
  assert.match(route, /"Cache-Control": "no-store, private"/);
  assert.match(route, /p_permission: "company\.manage"/);
  assert.match(route, /p_permission: "attendance\.review_adjustments"/);
  assert.match(route, /p_permission: "overtime\.manage"/);
  assert.match(data, /p_permission: "reports\.read"/);
});

test("los borradores no sustituyen el trámite ARCO ni habilitan publicación legal", () => {
  const arco = read("docs/legal/PROCEDIMIENTO-ARCO-BORRADOR.md");
  const notice = read("docs/legal/AVISO-PRIVACIDAD-INTEGRAL-BORRADOR.md");
  const publication = read("src/lib/legal/public-documents.ts");

  assert.match(arco, /NO ES UN CANAL ACTIVO/);
  assert.match(arco, /ni equivale a todos los datos de Auth, logs, proveedores, correo o respaldos/i);
  assert.match(notice, /BORRADOR/);
  assert.match(publication, /approved: false/);
  assert.match(publication, /QR_LEGAL_DOCUMENTS_PUBLISHED === "true"/);
  assert.match(publication, /sections: \[\]/);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const [settings, shell, context] = await Promise.all([
  readFile(new URL("src/components/admin/company-settings.tsx", root), "utf8"),
  readFile(new URL("src/components/admin/admin-shell.tsx", root), "utf8"),
  readFile(new URL("src/components/admin/admin-context.tsx", root), "utf8"),
]);

test("company PIN requirement has one control, save path, and navigation target", () => {
  assert.equal((settings.match(/name="requireEmployeePin"/g) ?? []).length, 1);
  assert.equal((settings.match(/id="asistencia"/g) ?? []).length, 1);
  assert.doesNotMatch(settings, /updatePinRequirement|savingAttendanceSetting/);
  assert.match(settings, /employerRegistrationNumber: form\.get\("employerRegistrationNumber"\), requireEmployeePin \}\)/);
  assert.match(settings, /if \(!canManage \|\| !companyData\) return/);
  assert.match(settings, /la operación quedó en auditoría/);
});

test("company settings use one section navigation with direct links to essentials and advanced options", () => {
  assert.doesNotMatch(settings, /aria-label="Secciones de configuración"/);
  for (const [href, label] of [
    ["/admin/configuracion", "Empresa"],
    ["/admin/configuracion#asistencia", "Asistencia"],
    ["/admin/configuracion#sucursales", "Sucursales"],
    ["/admin/configuracion#avanzada", "Configuración avanzada"],
  ]) {
    assert.match(shell, new RegExp(`href: "${href.replaceAll("#", "\\#")}", label: "${label}"`));
  }
  assert.match(settings, /id="avanzada" open=\{advancedOpen\}/);
});

test("admin profile shows a Spanish label derived from the active company role", () => {
  assert.match(context, /role: "owner" \| "supervisor" \| "employee"/);
  assert.match(shell, /owner: "Propietario"/);
  assert.match(shell, /supervisor: "Supervisor"/);
  assert.match(shell, /employee: "Empleado"/);
  assert.match(shell, /\{roleLabels\[company\.role\]\}/);
});

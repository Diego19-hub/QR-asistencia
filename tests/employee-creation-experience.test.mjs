import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);
const [management, detail] = await Promise.all([
  readFile(new URL("src/components/employees/employee-management.tsx", root), "utf8"),
  readFile(new URL("src/components/employees/employee-detail.tsx", root), "utf8"),
]);

test("new employee form groups fields in a natural personal and work order", () => {
  const form = management.slice(management.indexOf("id=\"create-employee-title\""));
  assert.ok(form.indexOf('name="first_name"') < form.indexOf('name="last_name"'));
  assert.ok(form.indexOf('name="last_name"') < form.indexOf('name="email"'));
  assert.ok(form.indexOf('name="email"') < form.indexOf('name="nss"'));
  assert.ok(form.indexOf('name="nss"') < form.indexOf('name="personal_rfc"'));
  assert.ok(form.indexOf('name="personal_rfc"') < form.indexOf('name="employee_number"'));
  assert.match(form, /Datos personales/);
  assert.match(form, /Datos del trabajo/);
  assert.match(form, /Completa los campos marcados con \*/);
  assert.match(form, /placeholder="EMP-001"/);
});

test("creation keeps field errors connected and exposes expediente next actions on success", () => {
  const createHandler = management.slice(management.indexOf("async function createEmployee"), management.indexOf("async function toggleActive"));
  assert.match(management, /aria-invalid=\{Boolean\(fieldErrors\.first_name\)\}/);
  assert.match(management, /<FieldError id="create-first-name-error" message=\{fieldErrors\.first_name\}/);
  assert.match(management, /setFieldErrors\(fields\)/);
  assert.match(management, /if \(!response\.ok\)[\s\S]*?setFieldErrors\(fields\)[\s\S]*?setFormError/);
  assert.ok(createHandler.indexOf("if (!response.ok)") < createHandler.indexOf("setCreateOpen(false)"));
  assert.doesNotMatch(createHandler, /\.reset\(/);
  assert.match(management, /setCreatedEmployee\(\{ id: created\.id, fullName:/);
  assert.match(management, /Abrir expediente/);
  assert.match(management, /Asignar horario/);
  assert.match(management, /Generar credencial/);
  assert.match(management, /Invitar al empleado/);
  assert.match(detail, /id="invitar-empleado"/);
  assert.match(detail, /id="credencial"/);
});

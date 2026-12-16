import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const migration = await readFile("supabase/migrations/20261216031259_employee_pin_confidential_setup.sql", "utf8");
const route = await readFile("src/app/api/attendance/pin-setup/route.ts", "utf8");
const scanner = await readFile("src/components/scanner/mobile-scanner.tsx", "utf8");
const credentials = await readFile("src/components/employees/employee-credentials.tsx", "utf8");
const jwtMatrix = await readFile("tests/security-jwt-matrix.integration.mjs", "utf8");

test("PIN setup is one-use, short-lived, QR/tenant/branch/device/Owner bound and digest-only", () => {
  assert.match(migration, /authorization_hash bytea not null/);
  assert.match(migration, /authorization_hash=extensions\.digest\(convert_to\(p_authorization_token,'UTF8'\),'sha256'\)/);
  assert.match(migration, /expires_at_value:=statement_timestamp\(\)\+interval '5 minutes'/);
  assert.match(migration, /authz\.owner_user_id<>actor/);
  assert.match(migration, /authz\.authorized_device_id<>device\.device_id or authz\.branch_id<>device\.branch_id/);
  assert.match(migration, /q\.token_hash=extensions\.digest\(convert_to\(p_employee_qr_token,'UTF8'\),'sha256'\)/);
  assert.match(migration, /consumed_request_id=p_request_id/);
  assert.match(migration, /unique \(company_id, authorization_hash\)/i);
});

test("employee PIN verification uses the existing bcrypt verifier and commits failed attempts", () => {
  assert.match(migration, /private\.verify_employee_pin\(p_company_id,employee\.id,p_current_pin\)/);
  assert.doesNotMatch(migration, /raise exception[^;]*pin invalid/i);
  assert.match(migration, /extensions\.crypt\(p_new_pin,extensions\.gen_salt\('bf',12\)\)/);
  assert.match(migration, /return jsonb_build_object\('pinError'/);
  assert.match(migration, /failed_attempts=0,\s*locked_until=null,\s*setup_method='employee_present'/);
});

test("only Owner may initiate setup; legacy setter is disabled and old PIN source remains distinguishable", () => {
  assert.match(migration, /m\.active and m\.role='owner'/);
  assert.match(migration, /default 'administrative_legacy'/);
  assert.match(migration, /revoke all on function public\.set_employee_pin\(uuid,uuid,text\) from public,anon,authenticated,service_role/);
  assert.match(migration, /'EMPLOYEE_PIN_RESET_AUTHORIZED'/);
  assert.match(migration, /trim\(p_reset_reason\)/);
  assert.doesNotMatch(credentials, /fetch\([^\n]*\/pin/);
  assert.match(jwtMatrix, /authorize_employee_pin_setup/);
  assert.match(jwtMatrix, /complete_employee_pin_setup/);
  assert.doesNotMatch(jwtMatrix, /'set_employee_pin',[^\n]*\{kind:'ok'\}/);
});

test("same authorized scanner UI asks employee to enter PIN; server response and forms avoid caching or echoing PIN", () => {
  assert.match(route, /isAllowedRequestOrigin\(request\)/);
  assert.match(route, /employees\.manage/);
  assert.match(route, /randomBytes\(32\)\.toString\("base64url"\)/);
  assert.match(route, /Cache-Control": "no-store, private"/);
  assert.match(route, /privateResponse\(\{ credential: data \}\)/);
  assert.doesNotMatch(route, /return privateResponse\(\{[^}]*newPin/i);
  assert.match(scanner, /El propietario autoriza; después entrega el dispositivo al empleado/);
  assert.match(scanner, /type="password"/);
  assert.match(scanner, /setPinSetupNewPin\(""\)/);
  assert.match(scanner, /mode === "change" \? \{ currentPin/);
});

test("migration is additive and does not replace attendance/preattendance schema", () => {
  assert.match(migration, /^begin;/im);
  assert.match(migration, /^commit;/im);
  assert.doesNotMatch(migration, /\bdrop\s+(?:table|column)\b/i);
  assert.doesNotMatch(migration, /attendance_(?:sessions|events)|preattendance/i);
});

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const [route, profileRoute, migration, taxpayerMigration, rfcValidatorMigration, legalNameMigration, shell, currentMigration, chooser, employeePortal, creationPage, creationActions, additionalCompanyTest] = await Promise.all([
  readFile(new URL("../src/app/api/companies/route.ts", import.meta.url), "utf8"),
  readFile(new URL("../src/app/api/company/route.ts", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261109150000_required_company_and_employee_sensitive_data.sql", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261117090000_add_company_taxpayer_type.sql", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261117120000_allow_company_rfc_by_taxpayer_type.sql", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261109045525_require_company_legal_name.sql", import.meta.url), "utf8"),
  readFile(new URL("../src/components/admin/admin-shell.tsx", import.meta.url), "utf8"),
  readFile(new URL("../supabase/migrations/20261215150000_authenticated_users_create_companies.sql", import.meta.url), "utf8"),
  readFile(new URL("../src/app/(auth)/seleccionar-empresa/page.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/app/(auth)/crear-empresa/page.tsx", import.meta.url), "utf8"),
  readFile(new URL("../src/app/(auth)/crear-empresa/actions.ts", import.meta.url), "utf8"),
  readFile(new URL("../supabase/tests/create_additional_company_test.sql", import.meta.url), "utf8"),
]);

test("company creation API derives the actor from Supabase Auth and maps safe validation errors", () => {
  assert.match(route, /supabase\.auth\.getUser\(\)/);
  assert.match(route, /create_company_for_current_owner/);
  assert.match(route, /p_name: parsed\.data\.name/);
  assert.match(route, /legalName: requiredCompanyLegalNameSchema/);
  assert.match(route, /p_legal_name: parsed\.data\.legalName/);
  assert.match(route, /p_address: parsed\.data\.address/);
  assert.match(route, /p_employer_registration_number: parsed\.data\.employerRegistrationNumber/);
  assert.match(route, /taxpayerType: z\.enum/);
  assert.match(route, /p_taxpayer_type: parsed\.data\.taxpayerType/);
  assert.match(route, /owner_required.*403/s);
  assert.match(route, /validation_failed.*422/s);
  assert.match(route, /Cache-Control.*no-store, private/);
  assert.doesNotMatch(route, /service_role|SUPABASE_SERVICE_ROLE_KEY/);
});

test("company profile updates require a nonblank legal name whenever the profile is saved", () => {
  assert.match(profileRoute, /legalName: requiredCompanyLegalNameSchema\.optional\(\)/);
  assert.match(profileRoute, /\["name", "legalName", "address", "rfc", "employerRegistrationNumber"\]/);
  assert.match(profileRoute, /legalName: parsed\.data\.legalName/);
  assert.doesNotMatch(profileRoute, /parsed\.data\.legalName \?\? null/);
});

test("any authenticated identity can create a separate company without changing prior memberships", () => {
  assert.match(currentMigration, /auth\.uid\(\)/);
  assert.match(currentMigration, /auth\.role\(\)\) is distinct from 'authenticated'/);
  assert.doesNotMatch(currentMigration, /exists\s*\(\s*select[^;]*company_memberships/i);
  assert.match(currentMigration, /create or replace function public\.create_company_for_current_owner/);
  assert.match(currentMigration, /set_config\('qr_asistencia\.create_company_owner',actor::text,true\)/);
  assert.match(currentMigration, /insert into public\.company_memberships\(company_id,user_id,role,active\)\s+values\(new_company,actor,'owner',true\)/);
  assert.doesNotMatch(currentMigration, /update\s+public\.company_memberships|delete\s+from\s+public\.company_memberships/i);
  assert.match(currentMigration, /revoke all on function public\.create_company_for_current_owner\(text,text,text,text,text\)\s+from public,anon,authenticated/);
  assert.match(currentMigration, /revoke all on function public\.create_company_for_current_owner\(text,text,text,text,text,text\)\s+from public,anon/);
  assert.match(currentMigration, /grant execute on function public\.create_company_for_current_owner\(text,text,text,text,text,text\)\s+to authenticated/);
  assert.doesNotMatch(currentMigration, /grant execute[^;]*\(text,text,text,text,text\)\s+to authenticated/i);
  assert.match(currentMigration, /private\.company_sensitive_data/);
  assert.match(currentMigration, /public\.audit_log/);
  assert.match(currentMigration, /pg_advisory_xact_lock/);
  assert.match(additionalCompanyTest, /^begin;/im);
  assert.match(additionalCompanyTest, /select plan\(28\)/i);
  assert.match(additionalCompanyTest, /^rollback;/im);
  assert.match(additionalCompanyTest, /Supervisor account receives Owner only/i);
  assert.match(additionalCompanyTest, /Employee account receives Owner only/i);
  assert.match(additionalCompanyTest, /without previous memberships/i);
  assert.match(additionalCompanyTest, /preserves the existing Supervisor membership/i);
  assert.match(additionalCompanyTest, /preserves the existing Employee membership/i);
  assert.match(migration, /create or replace function public\.create_company_for_current_owner/);
  assert.match(migration, /grant execute on function public\.create_company_for_current_owner\(text,text,text,text,text\) to authenticated/);
  assert.match(migration, /private\.company_sensitive_data/);
  assert.match(migration, /create unique index company_sensitive_data_rfc_unique/);
  assert.match(migration, /complete company details required/);
  assert.match(taxpayerMigration, /add column taxpayer_type text/);
  assert.match(taxpayerMigration, /taxpayer_type is null or taxpayer_type in/);
  assert.match(taxpayerMigration, /create_first_company_for_current_user\(\s*p_taxpayer_type text/);
  assert.match(taxpayerMigration, /where id=created\.company_id and taxpayer_type is null/);
  assert.match(taxpayerMigration, /create_company_for_current_owner\(\s*p_taxpayer_type text/);
  assert.equal((rfcValidatorMigration.match(/\^\(\[A-Z&Ñ\]\{3\}\|\[A-Z&Ñ\]\{4\}\)\[0-9\]\{6\}\[A-Z0-9\]\{3\}\$/g) ?? []).length, 2);
  assert.doesNotMatch(migration, /grant (?:insert|all).*public\.companies to authenticated/i);
  assert.match(legalNameMigration, /before insert or update of legal_name on public\.companies/i);
  assert.match(legalNameMigration, /btrim\(new\.legal_name\) = ''/);
  assert.match(legalNameMigration, /company legal name is required/);
});

test("creation uses the current session and is reachable from admin, company chooser and employee portal", () => {
  assert.match(creationPage, /auth\.user/);
  assert.doesNotMatch(creationPage, /from\("company_memberships"\)|email_confirmed_at|role === "owner"/);
  assert.match(creationPage, /Tu cuenta será propietaria únicamente de la nueva empresa/);
  assert.match(creationActions, /createCompanyForCurrentUser/);
  assert.match(creationActions, /supabase\.rpc\("create_company_for_current_owner"/);
  assert.doesNotMatch(creationActions, /from\("company_memberships"\)|create_first_company_for_current_user/);
  assert.match(creationActions, /await setActiveMembershipCookie\(created\.membership_id\)/);
  assert.match(shell, /value=\{CREATE_COMPANY_OPTION\}/);
  assert.match(shell, /router\.push\("\/crear-empresa"\)/);
  assert.match(shell, /href="\/crear-empresa"[^>]*>[\s\S]*?Crear empresa/);
  assert.match(shell, /href="\/seleccionar-empresa"[^>]*>Cambiar empresa o rol/);
  assert.match(chooser, /href="\/crear-empresa"[^>]*>Crear empresa/);
  assert.match(chooser, /if \(!memberships\?\.length\) redirect\("\/crear-empresa"\)/);
  assert.match(employeePortal, /href="\/crear-empresa" aria-label="Crear empresa"/);
  assert.match(employeePortal, /href="\/seleccionar-empresa" aria-label="Cambiar empresa o rol"/);
});

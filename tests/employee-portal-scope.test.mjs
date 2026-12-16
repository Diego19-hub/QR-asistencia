import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { activeEmployeeCompanyIds, isOwnActiveEmployee } from "../src/lib/employee/portal-scope.ts";

const memberships = [
  { company_id: "company-a", role: "owner", active: true },
  { company_id: "company-a", role: "admin", active: true },
  { company_id: "company-a", role: "supervisor", active: true },
  { company_id: "company-a", role: "employee", active: true },
  { company_id: "company-b", role: "employee", active: false },
];

test("portal scope includes only active employee-role memberships", () => {
  assert.deepEqual(activeEmployeeCompanyIds(memberships), ["company-a"]);
});

test("owner, admin and supervisor memberships do not qualify as employee portal access", () => {
  assert.deepEqual(activeEmployeeCompanyIds(memberships.slice(0, 3)), []);
});

test("inactive employee membership does not qualify", () => {
  assert.deepEqual(activeEmployeeCompanyIds([memberships[4]]), []);
});

test("only the employee linked by auth_user_id in an active member company is accepted", () => {
  const scope = new Set(activeEmployeeCompanyIds(memberships));
  assert.equal(isOwnActiveEmployee({ company_id: "company-a", auth_user_id: "user-a", active: true }, "user-a", scope), true);
  assert.equal(isOwnActiveEmployee({ company_id: "company-a", auth_user_id: "user-b", active: true }, "user-a", scope), false);
});

test("an employee from another company is rejected even when the row is active", () => {
  const scope = new Set(activeEmployeeCompanyIds(memberships));
  assert.equal(isOwnActiveEmployee({ company_id: "company-b", auth_user_id: "user-a", active: true }, "user-a", scope), false);
});

test("inactive employee profiles are not returned", () => {
  const scope = new Set(activeEmployeeCompanyIds(memberships));
  assert.equal(isOwnActiveEmployee({ company_id: "company-a", auth_user_id: "user-a", active: false }, "user-a", scope), false);
});

test("portal endpoint binds the employee lookup to the verified auth user and accepts no employee id filter", () => {
  const source = readFileSync(new URL("../src/app/api/employee/portal/route.ts", import.meta.url), "utf8");
  assert.match(source, /\.eq\("auth_user_id", auth\.user\.id\)/);
  assert.doesNotMatch(source, /params\.get\(["']employeeId["']\)/);
});

test("portal credential response calls the status RPC and never reads token material", () => {
  const source = readFileSync(new URL("../src/app/api/employee/portal/route.ts", import.meta.url), "utf8");
  assert.match(source, /get_own_employee_credential_status/);
  assert.doesNotMatch(source, /token_hash|qr_token/i);
});

test("portal presents a generated QR only after requesting the employee-only recovery endpoint", () => {
  const component = readFileSync(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  assert.match(component, /\/api\/employee\/credential\?employeeId=/);
  assert.doesNotMatch(component, /import QRCode from ["']qrcode["']/);
  assert.match(component, /await import\(["']qrcode["']\)/);
  assert.match(component, /QRCode\.toDataURL\(body\.token/);
  assert.match(component, /Mi credencial/);
  assert.match(component, /item\.credential\.status === "not_issued"/);
  assert.match(component, /credentialMeta\.recoverable === false/);
  assert.match(component, /role="status" className=\{`inline-flex rounded-full/);
  assert.match(component, /muestra el QR en tu celular o en tu credencial impresa/);
  assert.match(component, /Pide a la administración una nueva/);
  assert.match(component, /El supervisor leerá el código para registrar tu asistencia/);
  assert.doesNotMatch(component, /Mostrar el QR no registra asistencia ni solicita un PIN/);
  assert.equal((component.match(/id="employee-more-mobile"/g) ?? []).length, 1);
  assert.match(component, /setCredentialQr\(null\)/);
});

test("portal initializes deep-linked employee selection without synchronizing state in an effect", () => {
  const component = readFileSync(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  assert.match(component, /useState\(requestedEmployeeId \?\? ""\)/);
  assert.match(component, /setEmployeeId\(\(current\) => body\.items\.some\(\(item\) => item\.employee\.id === current\) \? current : body\.items\[0\]\.employee\.id\)/);
  assert.doesNotMatch(component, /if \(requestedEmployeeId && payload\?\.items\.some\([\s\S]{0,180}?setEmployeeId\(/);
});

test("notification deep links open history immediately and skip the full portal payload", () => {
  const component = readFileSync(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  assert.match(component, /useState<Tab>\(isPortalTab\(requestedTab\) \? requestedTab : "resumen"\)/);
  assert.match(component, /useState\(requestedTab !== "historial"\)/);
  assert.match(component, /if \(!portalLoadEnabled\) return/);
  assert.match(component, /tab !== "historial" && Boolean\(payload\)/);
  assert.match(component, /<EmployeeLaborHistory[\s\S]{0,180}?refreshKey=\{historyRefreshKey\}/);
  const portalRoute = readFileSync(new URL("../src/app/api/employee/portal/route.ts", import.meta.url), "utf8");
  assert.match(portalRoute, /const \[\{ data: branches[\s\S]{0,350}?Promise\.all\(/);
  assert.match(portalRoute, /schedule_template_days/);
});

test("history notification loads its own session before the full-period summary", () => {
  const component = readFileSync(new URL("../src/components/employee/employee-labor-history.tsx", import.meta.url), "utf8");
  const historyRoute = readFileSync(new URL("../src/app/api/employee/history/route.ts", import.meta.url), "utf8");
  assert.match(component, /params\.set\("sessionId", targetSessionId\)/);
  assert.match(component, /if \(!historyReady\) return/);
  assert.match(component, /Reintentar jornadas/);
  assert.match(component, /Reintentar indicadores/);
  assert.match(historyRoute, /requestedSessionId && !z\.string\(\)\.uuid\(\)\.safeParse\(requestedSessionId\)\.success/);
  assert.match(historyRoute, /\.eq\("company_id", scope\.companyId\)\.eq\("employee_id", scope\.employeeId\)/);
  assert.match(historyRoute, /if \(requestedSessionId\) query = query\.eq\("session_id", requestedSessionId\)/);
  assert.match(historyRoute, /if \(!from && !requestedSessionId\)/);
});

test("a deep-linked history request defers its default date to the authenticated employee timezone", () => {
  const component = readFileSync(new URL("../src/components/employee/employee-labor-history.tsx", import.meta.url), "utf8");
  const historyRoute = readFileSync(new URL("../src/app/api/employee/history/route.ts", import.meta.url), "utf8");
  assert.match(component, /timezone\?: string/);
  assert.match(component, /if \(filters\.to\) params\.set\("to", filters\.to\)/);
  assert.match(component, /if \(body\.timezone\) setScopeTimezone\(body\.timezone\)/);
  assert.match(historyRoute, /params\.get\("to"\) \|\| dateInTimeZone\(new Date\(\), scope\.timezone\)/);
  assert.match(historyRoute, /timezone: scope\.timezone/);
});

test("employee overtime portal reads only RLS-protected preauthorizations for linked tenant identities", () => {
  const portalRoute = readFileSync(new URL("../src/app/api/employee/portal/route.ts", import.meta.url), "utf8");
  const component = readFileSync(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  assert.match(portalRoute, /section: z\.enum\(\["portal", "overtime"\]\)/);
  assert.match(portalRoute, /if \(parsed\.data\.section === "overtime"\)/);
  assert.match(portalRoute, /from\("overtime_pre_authorizations"\)\s*\.select\([\s\S]*?\.in\("company_id", companyIds\)\.in\("employee_id", employeeIds\)/);
  assert.match(portalRoute, /\.limit\(1001\)/);
  assert.match(portalRoute, /limited: \(preAuthorizations \?\? \[\]\)\.length > 1000/);
  assert.match(portalRoute, /Cache-Control": "no-store, private", "Vary": "Cookie"/);
  assert.match(component, /fetch\("\/api\/employee\/portal\?section=overtime"/);
  assert.match(component, /tab !== "horas-extra"\) return/);
  assert.match(component, /Se muestran las 1,000 autorizaciones anticipadas más recientes/);
});

test("Employee overtime separates anticipatory balances, post-work approvals and history without double-counting reviewed rows", () => {
  const component = readFileSync(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
  const migration = readFileSync(new URL("../supabase/migrations/20261214180000_qr07319_overtime_pre_authorizations.sql", import.meta.url), "utf8");
  assert.match(component, /authorization\.status === "authorized"\)\s*\.reduce\(\(sum, authorization\) => sum \+ authorization\.authorized_minutes/);
  assert.match(component, /Autorizado después de la jornada/);
  assert.match(component, /Anticipado pendiente de revisión/);
  assert.match(component, /Próximas autorizaciones/);
  assert.match(component, /Historial de autorizaciones anticipadas/);
  assert.match(component, /Revisada después de la jornada/);
  assert.match(component, /no se suma otra vez al anticipo/);
  assert.match(component, /tab !== "historial" && Boolean\(payload\)/);
  assert.match(component, /if \(tab === "horas-extra"\) setOvertimeRefreshKey/);
  assert.match(migration, /where e\.company_id=new\.company_id and e\.id=new\.employee_id and e\.active/);
  assert.match(migration, /m\.role='employee' and m\.active/);
  assert.match(migration, /on conflict \(recipient_user_id,source_table,source_id,event_type\) do nothing/);
});

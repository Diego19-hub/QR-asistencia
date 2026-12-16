import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("QR009 PostgreSQL benchmark adds microbusiness sizes and preserves prior cardinalities", () => {
  const source = read("./performance/web-performance.spec.ts");
  assert.match(source, /for \(const volume of \[1, 5, 10, 100, 500\]\)/);
  assert.match(source, /expect\(Number\(count\.rows\[0\]\?\.count\)\)\.toBe\(volume\)/);
});

test("QR009 optional browser scenarios measure one and five active employees without changing the legacy sample count", () => {
  const runner = read("../tests/qr004-auth-matrix.local.integration.mjs");
  const source = read("./performance/web-performance.spec.ts");
  assert.match(runner, /QR009_EMPLOYEE_SCENARIOS accepts only the supported microbusiness sizes 1 and 5/);
  assert.match(runner, /QR009_BASE_EMPLOYEE_ID: employeeA\.employeeId/);
  assert.match(runner, /QR009_BASE_EMPLOYEE_B_ID: employeeB\.employeeId/);
  assert.match(runner, /QR009_BREAK_RULE_A_ID: performanceBreakRuleAId/);
  assert.match(runner, /QR009_BREAK_RULE_B_ID: performanceBreakRuleBId/);
  assert.match(source, /const employeeScenarioCounts = \(process\.env\.QR009_EMPLOYEE_SCENARIOS \?\? ""\)/);
  assert.match(source, /const expectedBrowserSamples = 100 \+ employeeScenarioCounts\.length \* 60/);
  assert.match(source, /await setEmployeeScenario\(databaseUrl!, companyScenario\.companyId, companyScenario\.branchId, companyScenario\.baseEmployeeId, employeeCount\)/);
  assert.match(source, /scenarioSetup\.set\(employeeCount/);
});

test("QR009 microbusiness history uses valid synthetic Owner Direct sessions across the prior 30 days", () => {
  const runner = read("../tests/qr004-auth-matrix.local.integration.mjs");
  const source = read("./performance/web-performance.spec.ts");
  assert.match(source, /function workDatesForLast30Days\(\)/);
  assert.match(source, /scheduleTemplateConfirmed: false/);
  assert.match(source, /eventType: "clock_in"[\s\S]*eventType: "break_start"[\s\S]*eventType: "break_end"[\s\S]*eventType: "clock_out"/);
  assert.match(source, /fetch\("\/api\/attendance\/direct"/);
  assert.match(source, /await readAttendanceSnapshot\(databaseUrl!\)\)\.toEqual\(attendanceBeforeBrowsing\)/);
  assert.match(source, /let breakRuleId = process\.env\.QR009_BREAK_RULE_A_ID/);
  assert.match(source, /if \(employeeCount === 5\)[\s\S]*QR009_BREAK_RULE_B_ID/);
  assert.match(runner, /attendance_sessions\.length, expectedSessions/);
  assert.match(runner, /attendance_events\.length, expectedSessions \* 4/);
  assert.match(runner, /attendance_breaks\.length, expectedSessions/);
  assert.match(runner, /event\.metadata\?\.source_kind === "owner_direct"/);
});

test("QR009 small business browser pass captures attendance requests and PDF/Excel generation", () => {
  const source = read("./performance/web-performance.spec.ts");
  assert.match(source, /"\/api\/attendance", "\/api\/attendance\/summary"/);
  assert.match(source, /"\/admin\/asistencias": "\/api\/attendance"/);
  assert.match(source, /const routes = \["\/admin", `\/admin\/asistencias\?/);
  assert.match(source, /reportExports: scenarioExports/);
  assert.match(source, /apiRequests: Object\.fromEntries\(apiPathsForRoute\.map/);
  assert.match(source, /async function measureReportExport\(page: Page, employeeCount: number, format: "pdf" \| "xlsx"/);
  assert.match(source, /scenarioExports\.push\(await measureReportExport\(scenario\.page, employeeCount, "pdf", reportRoute\)\)/);
  assert.match(source, /scenarioExports\.push\(await measureReportExport\(scenario\.page, employeeCount, "xlsx", reportRoute\)\)/);
  assert.match(source, /url\.pathname === "\/api\/reports\/export" && url\.searchParams\.get\("format"\) === format/);
  assert.match(source, /signature\.startsWith\("%PDF-"\)/);
  assert.match(source, /signature\.startsWith\("PK"\)/);
});

test("attendance summary overlaps independent permission and coverage lookups", () => {
  const source = read("../src/app/api/attendance/summary/route.ts");
  const permissionStart = source.indexOf("const overtimePermissionPromise = scope.supabase.rpc(");
  const firstDateLookup = source.indexOf('rpc("attendance_history_first_date"');
  const permissionAwait = source.indexOf("await overtimePermissionPromise");
  assert.ok(permissionStart >= 0 && firstDateLookup > permissionStart && permissionAwait > firstDateLookup);
  assert.match(source, /p_permission: "overtime\.manage"/);
  assert.match(source, /p_include_authorized_overtime: overtimePermission\.data === true/);
});

test("dashboard batches independent attendance detail reads after deriving bounded session IDs", () => {
  const source = read("../src/app/api/dashboard/summary/route.ts");
  const idsStart = source.indexOf("const openSessionIds =");
  const parallelStart = source.indexOf("const [currentBreaksResult, incompleteBreaksResult, recentSessionsResult] = await Promise.all([");
  assert.ok(idsStart >= 0 && parallelStart > idsStart);
  const parallelBlock = source.slice(parallelStart, source.indexOf("const { data: currentBreaks", parallelStart));
  assert.match(parallelBlock, /attendance_breaks/);
  assert.match(parallelBlock, /attendance_sessions/);
  assert.match(source, /eq\("company_id", scope\.company\.companyId\)/);
  assert.match(source, /in\("session_id", openSessionIds\)/);
  assert.match(source, /in\("session_id", relevantSessionIds\)/);
  assert.match(source, /in\("id", recentSessionIds\)/);
});

test("notification destination and adjustment-state reads do not wait on each other", () => {
  const source = read("../src/app/api/attendance/notifications/route.ts");
  const parallelStart = source.indexOf("const [directSessions, [responses, resolutions, supersededEvents], overtimeRecords] = await Promise.all([");
  assert.ok(parallelStart >= 0);
  const parallelBlock = source.slice(parallelStart, source.indexOf("if (directSessions.error", parallelStart));
  assert.match(parallelBlock, /attendance_sessions/);
  assert.match(parallelBlock, /attendance_correction_responses/);
  assert.match(parallelBlock, /attendance_correction_resolutions/);
  assert.match(parallelBlock, /proposal_superseded/);
  assert.match(parallelBlock, /overtime_pre_authorizations/);
  assert.match(source, /in\("id", directSessionIds\)/);
  assert.match(source, /in\("adjustment_id", adjustmentIds\)/);
});

test("scanner derives eligible and total active memberships from one authenticated lookup", () => {
  const source = read("../src/app/api/supervisor/scanner/context/route.ts");
  assert.equal((source.match(/from\("company_memberships"\)/g) ?? []).length, 1);
  assert.match(source, /select\("id,company_id,role"\)[\s\S]*?eq\("user_id", auth\.user\.id\)\.eq\("active", true\)/);
  assert.match(source, /membership\.role === "owner" \|\| membership\.role === "supervisor"/);
  assert.match(source, /allMemberships\?\.length === 1 && memberships\.length === 1/);
  assert.match(source, /company_selection_required/);
});

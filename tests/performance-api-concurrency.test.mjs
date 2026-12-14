import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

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

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");

test("direct attendance is server validated, owner scoped, and version-bound without a UI path", () => {
  const migration = read("../supabase/migrations/20261214120000_qr0735_owner_direct_attendance.sql");
  const ownerRoute = read("../src/app/api/attendance/direct/route.ts");
  const previewRoute = read("../src/app/api/attendance/direct/preview/route.ts");
  const employeeRoute = read("../src/app/api/employee/attendance/direct/acknowledge/route.ts");
  const reports = read("../src/lib/reports/data.ts");
  const exports = read("../src/lib/reports/export-files.ts");
  const ownerAttendance = read("../src/app/api/attendance/route.ts");
  const employeeHistory = read("../src/app/api/employee/history/route.ts");
  const employeePortal = read("../src/app/api/employee/portal/route.ts");
  const employeeHistoryView = read("../src/components/employee/employee-labor-history.tsx");
  const employeePortalView = read("../src/components/employee/employee-portal.tsx");
  const acknowledgementHelper = read("../src/lib/attendance/owner-direct-acknowledgement.ts");
  const ownerView = read("../src/components/attendance/attendance-management.tsx");
  assert.match(ownerRoute, /resolveAdminScope/);
  assert.match(ownerRoute, /attendance\.record_direct/);
  assert.match(ownerRoute, /ownerConfirmed: z\.literal\(true\)/);
  assert.match(ownerRoute, /scheduleTemplateConfirmed: z\.boolean\(\)/);
  assert.match(ownerRoute, /create_owner_direct_attendance_batch/);
  assert.match(migration, /m\.role='owner'/);
  assert.match(migration, /attendance\.record_direct/);
  assert.match(migration, /attendance_sessions_origin_kind_check[\s\S]*owner_direct/);
  assert.match(migration, /attendance_owner_direct_entries_append_only/);
  assert.match(migration, /pg_advisory_xact_lock/);
  assert.match(migration, /^-- QR-on-QR behavior is unchanged; a direct capture conflicts with any QR session\.$/m);
  assert.match(migration, /effective_timezone:=coalesce\(assignment\.timezone,branch_row\.timezone\)/);
  assert.match(migration, /at time zone effective_timezone/);
  assert.match(migration, /owner_direct_acknowledgement_statuses\(p_company_id uuid, p_session_ids uuid\[\]\)/);
  assert.match(migration, /private\.can_manage_branch\(company_id, branch_id, 'attendance\.read'\)/);
  assert.doesNotMatch(migration.match(/create policy attendance_owner_direct_entries_read[\s\S]*?\);/)?.[0] ?? "", /auth\.uid/);
  assert.match(acknowledgementHelper, /rpc\("owner_direct_acknowledgement_statuses"/);
  assert.doesNotMatch(acknowledgementHelper, /from\("attendance_owner_direct_entries"\)/);
  assert.match(migration, /idempotency key reused with different payload/);
  assert.match(migration, /event_at>statement_timestamp\(\)/);
  assert.match(migration, /schedule_template_confirmed/);
  assert.match(employeeRoute, /recordVersion/);
  assert.match(employeeRoute, /recordHash/);
  assert.match(employeeRoute, /acknowledge_owner_direct_attendance/);
  assert.match(employeeRoute, /authData\.user/);
  assert.match(employeeRoute, /stale_attendance_version/);
  assert.match(migration, /m\.role='employee'/);
  assert.match(migration, /p_record_version is distinct from entry\.record_version or p_record_hash is distinct from entry\.record_hash/);
  assert.match(employeeHistory, /directAttendance/);
  assert.match(employeeHistory, /acknowledgementResult\.records\.get/);
  assert.match(employeeHistoryView, /Confirmo este registro/);
  assert.match(employeeHistoryView, /no significa aceptar/);
  assert.match(employeeHistoryView, /Solicitar revisión/);
  assert.match(employeeHistoryView, /employee\/attendance\/direct\/acknowledge/);
  assert.match(employeePortalView, /Conformidad pendiente/);
  assert.match(employeePortalView, /Conformidad registrada/);
  assert.match(ownerAttendance, /attendance_acknowledgement_missing/);
  assert.match(employeePortal, /portal_attendance_acknowledgement_missing/);
  assert.match(employeeRoute, /error\.code === "42501" \? 403 : error\.code === "40001" \? 409/);
  assert.match(ownerView, /Conformidad pendiente/);
  assert.match(ownerView, /Persona empleada conforme/);
  assert.match(reports, /total\.origin_kind === "owner_direct" \? "owner_direct"/);
  assert.match(exports, /Registro directo de la \$\{reportRoleLabels\.owner\}/);
  assert.doesNotMatch(ownerRoute, /from\("attendance_events"\)\.insert/);
  assert.match(previewRoute, /attendance\.record_direct/);
  assert.match(previewRoute, /loadAssignedCorrectionSchedules/);
  assert.match(previewRoute, /previewOwnerDirectTemplate/);
  assert.match(previewRoute, /requiresExplicitConfirmation: true/);
  assert.match(previewRoute, /canSubmit: conflicts\.length === 0/);
  assert.match(previewRoute, /employeeIds: z\.array\(uuid\)\.min\(1\)\.max\(100\)/);
  assert.doesNotMatch(previewRoute, /\.insert\(/);
  assert.match(ownerRoute, /ownerConfirmed: z\.literal\(true\)/);
  assert.match(ownerRoute, /employeeAcknowledgementStatus: "pending"/);
  for (const route of [ownerAttendance, employeeHistory, employeePortal]) {
    assert.match(route, /loadOwnerDirectAcknowledgementStatuses/);
    assert.match(route, /employeeAcknowledgementStatus/);
  }
});

test("preview and registration use the same active Owner scope and effective permission gate", () => {
  const permission = read("../src/lib/admin/scope.ts");
  const access = read("../src/lib/access/user-management.ts");
  for (const path of ["../src/app/api/attendance/direct/preview/route.ts", "../src/app/api/attendance/direct/route.ts"]) {
    const route = read(path);
    assert.match(route, /resolveAdminScope\(request\)/);
    assert.match(route, /checkAdminCompanyPermission\(scope,\s*"attendance\.record_direct"\)/);
    assert.match(route, /permissionCheckError\(/);
  }
  assert.match(permission, /rpc\("current_user_has_company_permission"/);
  assert.match(access, /return role === "owner"/);
  assert.match(access, /data === true \? \{ allowed: true \} : \{ allowed: false, reason: "denied" \}/);
});

test("direct attendance and exact Employee acknowledgements reuse the authorized notification inbox", () => {
  const migration = read("../supabase/migrations/20261214160000_qr0739_owner_direct_attendance_notifications.sql");
  const route = read("../src/app/api/attendance/notifications/route.ts");
  const authorizationAudit = read("../supabase/tests/qr004_privileged_rpc_authorization_test.sql");
  assert.match(migration, /adjustment_id drop not null/);
  assert.match(migration, /session_id uuid/);
  assert.match(migration, /owner_direct_recorded/);
  assert.match(migration, /owner_direct_acknowledged/);
  assert.match(migration, /employee\.self/);
  assert.match(migration, /attendance\.read/);
  assert.match(migration, /set search_path = ''/);
  assert.match(migration, /on conflict \(recipient_user_id,source_table,source_id,event_type\) do nothing/);
  assert.match(route, /session_id,source_table/);
  assert.match(route, /attendance_owner_direct_entries/);
  assert.match(route, /localWorkDate/);
  assert.match(authorizationAudit, /contains 127 SECURITY DEFINER functions/);
  assert.match(authorizationAudit, /private\.notify_owner_direct_attendance\(\)/);
  assert.match(authorizationAudit, /direct Owner capture creates one actionable Employee inbox record/);
  assert.match(authorizationAudit, /Employee acknowledgement notifies the authorized Owner/);
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dedupeAttendanceNotifications, getAttendanceNotificationHref, isCurrentAgreementSnapshot, markAttendanceNotificationRead, presentAttendanceNotification } from "../src/lib/attendance/notification-presentation.ts";

test("new proposal and accepted agreement identify the responding party", () => {
  const proposal = presentAttendanceNotification({ event: "request_created", role: "owner", responses: [{ party: "employee", decision: "accepted" }], applied: false, superseded: false });
  assert.equal(proposal.actionRequired, true);
  assert.equal(proposal.responder, "Te corresponde responder");
  const accepted = presentAttendanceNotification({ event: "agreement_accepted", role: "employee", responses: [{ party: "owner", decision: "accepted" }], applied: false, superseded: false });
  assert.equal(accepted.status, "Requiere tu respuesta");
  assert.equal(accepted.actionRequired, true);
});

test("applied, pending-application, rejected and superseded proposals stay informational", () => {
  assert.equal(presentAttendanceNotification({ event: "agreement_accepted", role: "owner", responses: [{ party: "owner", decision: "accepted" }, { party: "employee", decision: "accepted" }], applied: false, superseded: false }).status, "Acuerdo pendiente de aplicación");
  assert.equal(presentAttendanceNotification({ event: "correction_applied", role: "employee", responses: [], applied: false, superseded: false }).status, "Corrección aplicada");
  assert.equal(presentAttendanceNotification({ event: "agreement_rejected", role: "owner", responses: [], applied: false, superseded: false }).actionRequired, false);
  assert.equal(presentAttendanceNotification({ event: "request_created", role: "employee", responses: [], applied: false, superseded: true }).status, "Versión sustituida");
});

test("supervisors keep notifications informational and links target the authorized module", () => {
  assert.equal(presentAttendanceNotification({ event: "request_created", role: "supervisor", responses: [], applied: false, superseded: false }).actionRequired, false);
  assert.equal(presentAttendanceNotification({ event: "request_created", role: "employee", responses: [], applied: false, superseded: false }).status, "Propuesta informativa · sin respuesta bilateral");
  assert.equal(presentAttendanceNotification({ event: "request_created", role: "employee", responses: [], applied: false, superseded: false }).actionRequired, false);
  assert.equal(getAttendanceNotificationHref({ employee: true, companyId: "c", adjustmentId: "a b" }), "/mi-qr?tab=correcciones&adjustmentId=a%20b#employee-adjustments-title");
  assert.equal(getAttendanceNotificationHref({ employee: false, companyId: "c id", adjustmentId: "a" }), "/admin/asistencias?companyId=c%20id&notificationAdjustment=a#attendance-corrections-title");
});

test("Owner direct attendance notifications are actionable for Employee and informative for the Owner", () => {
  const employeeItem = presentAttendanceNotification({ event: "owner_direct_recorded", role: "employee", responses: [], applied: false, superseded: false });
  assert.equal(employeeItem.actionRequired, true);
  assert.equal(employeeItem.status, "Pendiente de tu conformidad");
  const ownerItem = presentAttendanceNotification({ event: "owner_direct_acknowledged", role: "owner", responses: [], applied: false, superseded: false });
  assert.equal(ownerItem.actionRequired, false);
  assert.equal(ownerItem.status, "La persona empleada confirmó la asistencia");
  assert.equal(presentAttendanceNotification({ event: "owner_direct_acknowledged", role: "supervisor", responses: [], applied: false, superseded: false }).actionRequired, false);
  assert.equal(getAttendanceNotificationHref({ employee: true, companyId: "company", employeeId: "employee", sessionId: "session" }), "/mi-qr?tab=historial&employeeId=employee#attendance-session-session");
  assert.equal(getAttendanceNotificationHref({ employee: false, companyId: "company", employeeId: "employee", branchId: "branch", localWorkDate: "2026-12-12", sessionId: "session" }), "/admin/asistencias?companyId=company&from=2026-12-12&to=2026-12-12&branchId=branch&employeeId=employee");
});

test("overtime authorization and post-work review notify the Employee without implying legal classification or consent", () => {
  const authorized = presentAttendanceNotification({ event: "overtime_authorized", role: "employee", responses: [], applied: false, superseded: false });
  assert.equal(authorized.title, "Horas extra autorizadas");
  assert.equal(authorized.status, "Horas extra autorizadas por anticipado");
  assert.equal(authorized.actionRequired, false);
  const reviewed = presentAttendanceNotification({ event: "overtime_reviewed", role: "employee", responses: [], applied: false, superseded: false });
  assert.equal(reviewed.title, "Revisión de horas extra completada");
  assert.equal(reviewed.actionRequired, false);
  assert.equal(getAttendanceNotificationHref({ employee: true, companyId: "company", overtime: true }), "/mi-qr?tab=horas-extra");
  assert.equal(getAttendanceNotificationHref({ employee: false, companyId: "company", overtime: true }), "/admin/horas-extra");
  const route = readFileSync(new URL("../src/app/api/attendance/notifications/route.ts", import.meta.url), "utf8");
  assert.match(route, /overtime: Boolean\(overtime\)/);
  assert.match(route, /overtime\?\.local_work_date/);
});

test("duplicate notification payload IDs are rendered once", () => {
  assert.deepEqual(dedupeAttendanceNotifications([{ id: "one" }, { id: "one" }, { id: "two" }]), [{ id: "one" }, { id: "two" }]);
});

test("marking a notification read is idempotent under repeated or concurrent updates", () => {
  const initial = { items: [{ id: "one", read_at: null }, { id: "two", read_at: null }], unreadCount: 2 };
  const once = markAttendanceNotificationRead(initial, "one", "2026-12-09T12:00:00.000Z");
  const twice = markAttendanceNotificationRead(once, "one", "2026-12-09T12:00:01.000Z");
  assert.equal(once.unreadCount, 1);
  assert.equal(twice.unreadCount, 1);
  assert.equal(twice.items[0].read_at, "2026-12-09T12:00:00.000Z");
  assert.equal(markAttendanceNotificationRead(once, "unknown", "2026-12-09T12:00:00.000Z"), once);
});

test("response preflight accepts only the fresh, unresolved version without a prior viewer response", () => {
  const base = { actualVersion: 2, actualHash: "fresh", expectedVersion: 2, expectedHash: "fresh", superseded: false, applied: false, disputed: false, responses: [{ party: "owner", decision: "accepted" }], viewer: "employee" };
  assert.equal(isCurrentAgreementSnapshot(base), true);
  assert.equal(isCurrentAgreementSnapshot({ ...base, actualVersion: 1 }), false);
  assert.equal(isCurrentAgreementSnapshot({ ...base, superseded: true }), false);
  assert.equal(isCurrentAgreementSnapshot({ ...base, disputed: true }), false);
  assert.equal(isCurrentAgreementSnapshot({ ...base, responses: [...base.responses, { party: "employee", decision: "accepted" }] }), false);
});

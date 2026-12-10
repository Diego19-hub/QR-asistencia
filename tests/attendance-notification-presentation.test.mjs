import test from "node:test";
import assert from "node:assert/strict";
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

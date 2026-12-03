import assert from "node:assert/strict";
import test from "node:test";

import {
  canManageAssignedRole,
  classifyCompanyPermissionCheck,
  destinationForRole,
  isAdministrativeRole,
  invitationSchema,
  membershipActionSchema,
  selectInitialMembership,
} from "../src/lib/access/user-management.ts";

test("invitation email is normalized and employee linking is optional", () => {
  const parsed = invitationSchema.parse({ email: "  New.User@Example.com ", role: "employee", employeeId: "" });
  assert.equal(parsed.email, "new.user@example.com");
  assert.equal(parsed.employeeId, null);
});

test("invitations accept only operational roles and only employees can link an expediente", () => {
  const id = "a93815a3-a625-4bb6-8e88-f563819603eb";
  assert.equal(invitationSchema.safeParse({ email: "worker@example.com", role: "employee", employeeId: id }).success, true);
  assert.equal(invitationSchema.safeParse({ email: "worker@example.com", role: "supervisor", employeeId: id }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "bad", role: "employee" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "x@example.com", role: "owner" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "x@example.com", role: "admin" }).success, false);
});

test("Owner manages only non-owner operational memberships", () => {
  assert.equal(canManageAssignedRole("owner", "employee", "supervisor"), true);
  assert.equal(canManageAssignedRole("owner", "employee", "employee"), true);
  assert.equal(canManageAssignedRole("owner", "owner", "employee"), false);
  assert.equal(canManageAssignedRole("supervisor", "employee", "employee"), false);
});

test("permission RPC failures are distinct from valid denials", () => {
  assert.deepEqual(classifyCompanyPermissionCheck(true, null), { allowed: true });
  assert.deepEqual(classifyCompanyPermissionCheck(false, null), { allowed: false, reason: "denied" });
  assert.deepEqual(classifyCompanyPermissionCheck(null, { code: "PGRST202" }), { allowed: false, reason: "unavailable" });
});

test("membership actions accept only strict, tenant-scoped operation shapes", () => {
  assert.equal(membershipActionSchema.safeParse({ action: "deactivate", membershipId: "a93815a3-a625-4bb6-8e88-f563819603eb" }).success, true);
  assert.equal(membershipActionSchema.safeParse({ action: "link-employee", membershipId: "a93815a3-a625-4bb6-8e88-f563819603eb", employeeId: "b93815a3-a625-4bb6-8e88-f563819603eb" }).success, true);
  assert.equal(membershipActionSchema.safeParse({ action: "deactivate", membershipId: "not-a-uuid", companyId: "other-tenant" }).success, false);
  assert.equal(membershipActionSchema.safeParse({ action: "change-role", membershipId: "a93815a3-a625-4bb6-8e88-f563819603eb", role: "owner" }).success, false);
});

test("all memberships require explicit selection; no array-first routing", () => {
  const memberships = [
    { companyId: "company-a", role: "owner", membershipId: "membership-a" },
    { companyId: "company-b", role: "supervisor", membershipId: "membership-b" },
  ];
  assert.equal(selectInitialMembership(memberships).kind, "choose");
  assert.equal(selectInitialMembership(memberships, "membership-b").membership.role, "supervisor");
  assert.deepEqual(selectInitialMembership([{ companyId: "company-a", role: "admin", membershipId: "legacy" }]), { kind: "none" });
  assert.deepEqual(selectInitialMembership([]), { kind: "none" });
  assert.equal(destinationForRole("owner"), "/admin");
  assert.equal(destinationForRole("admin"), "/login?error=no-company");
  assert.equal(destinationForRole("supervisor"), "/scanner");
  assert.equal(destinationForRole("employee"), "/mi-qr");
});

test("only Owner enters the administrative workspace", () => {
  assert.equal(isAdministrativeRole("owner"), true);
  assert.equal(isAdministrativeRole("admin"), false);
  assert.equal(isAdministrativeRole("supervisor"), false);
  assert.equal(isAdministrativeRole("employee"), false);
});

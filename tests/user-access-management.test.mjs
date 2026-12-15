import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import {
  canManageAssignedRole,
  classifyCompanyPermissionCheck,
  destinationForRole,
  isAdministrativeRole,
  invitationSchema,
  membershipActionSchema,
  selectInitialMembership,
  suggestedInvitationEmployeeId,
} from "../src/lib/access/user-management.ts";

test("employee invitations require an expediente while supervisor invitations remain unlinked", () => {
  const id = "a93815a3-a625-4bb6-8e88-f563819603eb";
  const parsed = invitationSchema.parse({ email: "  New.User@Example.com ", role: "employee", employeeId: id });
  assert.equal(parsed.email, "new.user@example.com");
  assert.equal(parsed.employeeId, id);
  assert.equal(invitationSchema.safeParse({ email: "new.user@example.com", role: "employee" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "new.user@example.com", role: "employee", employeeId: "" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "new.user@example.com", role: "employee", employeeId: null }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "supervisor@example.com", role: "supervisor", employeeId: null }).success, true);
});

test("invitations accept only operational roles and only employees can link an expediente", () => {
  const id = "a93815a3-a625-4bb6-8e88-f563819603eb";
  assert.equal(invitationSchema.safeParse({ email: "worker@example.com", role: "employee", employeeId: id }).success, true);
  assert.equal(invitationSchema.safeParse({ email: "worker@example.com", role: "supervisor", employeeId: id }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "bad", role: "employee" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "x@example.com", role: "owner" }).success, false);
  assert.equal(invitationSchema.safeParse({ email: "x@example.com", role: "admin" }).success, false);
});

test("an exact invitation email suggests only one matching unlinked employee expediente", () => {
  const employees = [
    { id: "employee-a", email: " Worker@Example.com " },
    { id: "employee-b", email: null },
  ];
  assert.equal(suggestedInvitationEmployeeId(" worker@example.com ", employees), "employee-a");
  assert.equal(suggestedInvitationEmployeeId("other@example.com", employees), "");
  assert.equal(suggestedInvitationEmployeeId("worker@example.com", [...employees, { id: "employee-c", email: "worker@example.com" }]), "");
  assert.equal(suggestedInvitationEmployeeId("", employees), "");
});

test("the invitation form requires an expediente and applies a unique match when the email changes", () => {
  const component = readFileSync(new URL("../src/components/admin/user-access-management.tsx", import.meta.url), "utf8");
  assert.match(component, /suggestedInvitationEmployeeId\(inviteEmail, employees\)/);
  assert.match(component, /key=\{inviteEmail\.trim\(\)\.toLowerCase\(\)\}[^\n]*defaultValue=\{suggestedEmployeeId\}/);
  assert.match(component, /name="employeeId" required/);
  assert.match(component, /Selecciona el expediente correspondiente/);
  assert.doesNotMatch(component, /Sin vincular: se podrá usar credencial QR física/);
  assert.match(component, /No hay un expediente activo y disponible compatible con este correo/);
  assert.match(component, /El vínculo se activa cuando la persona acepta con esa cuenta/);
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

test("employee dossier reuses scoped invitation, resend, and personalized share endpoints", async () => {
  const [panel, detail, accessRoute, shareRoute, actionClient] = await Promise.all([
    readFileSync(new URL("../src/components/employees/employee-invitation-actions.tsx", import.meta.url), "utf8"),
    readFileSync(new URL("../src/components/employees/employee-detail.tsx", import.meta.url), "utf8"),
    readFileSync(new URL("../src/app/api/admin/access/route.ts", import.meta.url), "utf8"),
    readFileSync(new URL("../src/app/api/admin/access/invitations/[id]/share-link/route.ts", import.meta.url), "utf8"),
    readFileSync(new URL("../src/lib/access/invitation-actions.ts", import.meta.url), "utf8"),
  ]);
  assert.match(detail, /<EmployeeInvitationActions employee=\{\{ id: employee\.id/);
  for (const label of ["Invitar por WhatsApp", "Invitar por correo", "Copiar enlace de invitación"]) assert.ok(panel.includes(label));
  assert.match(panel, /createAccessInvitation\(company\.companyId,[\s\S]*role: "employee", employeeId: employee\.id/);
  assert.match(panel, /filter\(\(item\) => item\.employeeId === employee\.id && item\.role === "employee"\)/);
  assert.match(panel, /resendAccessInvitation\(company\.companyId, invitation\.id\)/);
  assert.match(panel, /createAccessInvitationShareLink\(company\.companyId, invitationId\)/);
  assert.match(panel, /createWhatsAppShareUrl\([\s\S]*?, link\)/);
  assert.match(accessRoute, /deliveryChannel !== "email" && deliveryChannel !== "share"/);
  assert.match(accessRoute, /create_company_user_invitation/);
  const createHandler = accessRoute.slice(accessRoute.indexOf("export async function POST"), accessRoute.indexOf("export async function PATCH"));
  assert.ok(createHandler.indexOf('if (deliveryChannel === "share")') < createHandler.indexOf("inviteOrNotifyExisting"), "WhatsApp and copy-link invitations use the same database invitation without sending an unintended email");
  assert.match(accessRoute, /p_company_id: scope\.company\.companyId/);
  assert.match(actionClient, /deliveryChannel/);
  assert.match(actionClient, /\/resend/);
  assert.match(actionClient, /\/share-link/);
  assert.match(shareRoute, /set_company_user_invitation_share_link/);
});

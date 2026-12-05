"use server";

import { redirect } from "next/navigation";

import { createClient } from "@/lib/supabase/server";
import { destinationForRole, type MembershipRole } from "@/lib/access/user-management";
import { setActiveMembershipCookie } from "@/lib/access/active-membership-cookie";
import {
  hasCompletedInvitationAccountSetup,
  isValidInvitationPassword,
  normalizeInvitationFullName,
} from "@/lib/access/invitation-password";
import { createAuthAdminClient } from "@/lib/supabase/auth-admin";

export async function acceptInvitation(formData: FormData) {
  const invitationId = formData.get("invitationId");
  if (typeof invitationId !== "string") redirect("/invitacion?error=invalid");
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  if (!hasCompletedInvitationAccountSetup(auth.user.app_metadata?.access_setup_completed_at)) {
    redirect("/invitacion?error=password");
  }
  const { error } = await supabase.rpc("accept_company_user_invitation", { p_invitation_id: invitationId });
  if (error) redirect(`/invitacion?error=${error.code === "42501" ? "forbidden" : "expired"}`);
  const { data: remaining, error: pendingError } = await supabase.rpc("list_my_pending_company_invitations");
  if (pendingError) redirect("/login?error=service");
  if (Array.isArray(remaining) && remaining.length > 0) redirect("/invitacion?accepted=1");
  const { data: memberships, error: membershipError } = await supabase.from("company_memberships")
    .select("id,company_id,role").eq("user_id", auth.user.id).eq("active", true);
  if (membershipError || !memberships?.length) redirect("/login?error=no-company");
  if (memberships.length > 1) redirect("/seleccionar-empresa");
  const membership = memberships[0];
  await setActiveMembershipCookie(membership.id);
  redirect(destinationForRole(membership.role as MembershipRole));
}

export async function setInvitationPassword(formData: FormData) {
  const returnTo = formData.get("returnTo") === "/invitacion/compartida" ? "/invitacion/compartida" : "/invitacion";
  const fullName = normalizeInvitationFullName(formData.get("fullName"));
  const passwordValue = formData.get("password");
  const confirmationValue = formData.get("confirmation");
  if (!fullName) redirect(`${returnTo}?error=name`);
  if (typeof passwordValue !== "string" || typeof confirmationValue !== "string" || passwordValue !== confirmationValue) {
    redirect(`${returnTo}?error=password-match`);
  }
  if (!isValidInvitationPassword(passwordValue, confirmationValue)) redirect(`${returnTo}?error=password`);
  const password: string = passwordValue;
  const verifiedFullName: string = fullName;

  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) redirect("/login");
  const verifiedEmail = typeof auth.user.email === "string" ? auth.user.email.trim().toLowerCase() : "";
  if (!verifiedEmail || !auth.user.email_confirmed_at) redirect(`${returnTo}?error=email`);
  if (hasCompletedInvitationAccountSetup(auth.user.app_metadata?.access_setup_completed_at)) redirect(`${returnTo}?error=invalid`);

  const { data: pending, error: invitationError } = await supabase.rpc("list_my_pending_company_invitations");
  if (invitationError) redirect("/login?error=service");
  const hasMatchingInvitation = Array.isArray(pending)
    && pending.some((invitation) => typeof invitation?.email === "string" && invitation.email.trim().toLowerCase() === verifiedEmail);
  if (!hasMatchingInvitation) redirect(`${returnTo}?error=invitation`);

  const admin = createAuthAdminClient();
  if (!admin) redirect("/login?error=service");
  const { error: passwordError } = await supabase.auth.updateUser({ password, data: { full_name: verifiedFullName } });
  if (passwordError) redirect(`${returnTo}?error=password-policy`);
  const { error } = await admin.auth.admin.updateUserById(auth.user.id, {
    app_metadata: { ...auth.user.app_metadata, access_setup_completed_at: new Date().toISOString() },
  });
  if (error) redirect(`${returnTo}?error=setup-retry`);
  redirect(`${returnTo}?setup=complete`);
}

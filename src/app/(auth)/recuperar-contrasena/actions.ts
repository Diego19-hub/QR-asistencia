"use server";
import { redirect } from "next/navigation";
import { getAuthRedirectUrl } from "@/lib/access/auth-redirect";
import { createClient } from "@/lib/supabase/server";
import { clearRememberSessionPreference } from "@/lib/supabase/session-cookie-preference";
import { isValidInvitationPassword } from "@/lib/access/invitation-password";

export async function requestPasswordReset(formData: FormData) {
  const email = formData.get("email");
  const generic = "/recuperar-contrasena?sent=1";
  if (typeof email !== "string" || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) redirect(generic);
  const redirectTo = getAuthRedirectUrl("callback-recovery");
  if (!redirectTo) redirect("/recuperar-contrasena?error=service");
  try {
    const supabase = await createClient();
    await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: redirectTo.href });
  } catch { /* Generic response prevents account enumeration. */ }
  redirect(generic);
}

export async function setNewPassword(formData: FormData) {
  const { cookies } = await import("next/headers");
  const jar = await cookies();
  const fail = () => redirect("/login?error=auth");
  if (jar.get("qr_password_recovery")?.value !== "1") fail();
  const password = formData.get("password"), confirmation = formData.get("confirmation");
  if (!isValidInvitationPassword(password, confirmation)) redirect("/restablecer-contrasena?error=invalid");
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user?.recovery_sent_at) fail();
  const { error: updateError } = await supabase.auth.updateUser({ password });
  if (updateError) fail();
  const { error: globalSignOutError } = await supabase.auth.signOut({ scope: "global" });
  if (globalSignOutError) await supabase.auth.signOut({ scope: "local" });
  jar.delete("qr_password_recovery");
  await clearRememberSessionPreference();
  redirect(globalSignOutError ? "/login?password=updated&sessions=warning" : "/login?password=updated");
}

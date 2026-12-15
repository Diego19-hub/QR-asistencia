import Link from "next/link";

import { createClient } from "@/lib/supabase/server";
import { loginPathForAccessDestination } from "@/lib/access/access-links";
import { SharedInvitationAcceptance } from "./shared-invitation-acceptance";
import { LegalDocumentLinks } from "@/components/legal/legal-document-links";
import { arePublicLegalDocumentsAvailable } from "@/lib/legal/public-documents";
import { hasCompletedInvitationAccountSetup } from "@/lib/access/invitation-password";
import { InvitationAccountSetupForm } from "@/components/access/invitation-account-setup-form";

export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };

export default async function SharedInvitationPage({ searchParams }: { searchParams: Promise<{ error?: string; setup?: string }> }) {
  const query = await searchParams;
  const supabase = await createClient();
  const { data } = await supabase.auth.getUser();
  const user = data.user;
  const needsPasswordSetup = Boolean(user?.email_confirmed_at && !hasCompletedInvitationAccountSetup(user.app_metadata?.access_setup_completed_at));
  const errors: Record<string, string> = {
    invalid: "No se pudo validar esta sesión de incorporación.",
    email: "Confirma primero el correo de la cuenta.",
    invitation: "No encontramos una invitación pendiente para el correo confirmado.",
    name: "Escribe tu nombre completo para continuar.",
    password: "La contraseña debe cumplir la política de seguridad vigente.",
    "password-match": "Las contraseñas no coinciden.",
    "password-policy": "La contraseña no cumple los requisitos de seguridad. Elige otra e inténtalo de nuevo.",
    "setup-retry": "No se pudo terminar la configuración. Inicia sesión con la contraseña elegida e inténtalo de nuevo.",
  };
  return <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
    <section className="w-full max-w-lg rounded-2xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-900/5 sm:p-9">
      <p className="text-xs font-semibold uppercase tracking-[.15em] text-blue-700">Asistencia QR</p>
      <h1 className="mt-2 text-2xl font-bold text-slate-950">Invitación individual</h1>
      {query.error && errors[query.error] ? <p role="alert" className="mt-4 rounded-lg bg-rose-50 p-3 text-sm text-rose-800">{errors[query.error]}</p> : null}
      {query.setup === "complete" ? <p role="status" className="mt-4 rounded-lg bg-emerald-50 p-3 text-sm text-emerald-800">Cuenta configurada. Ahora acepta la invitación vigente.</p> : null}
      {!user ? <>
        <p className="mt-3 text-sm leading-6 text-slate-600">Revisa la empresa y el acceso asignado abajo. Para continuar, inicia sesión con el correo invitado. Si es tu primera vez, confirma el correo de tu cuenta; después verás el formulario para completar tu nombre y contraseña. No necesitas crear una empresa. El enlace de WhatsApp no crea cuentas ni confirma tu identidad.</p>
        <Link href={loginPathForAccessDestination("/invitacion/compartida")} className="mt-6 inline-flex h-11 items-center rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white">Iniciar sesión para continuar</Link>
      </> : !user.email_confirmed_at ? <p className="mt-3 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">Confirma el correo de tu cuenta de Asistencia QR antes de aceptar. El enlace de WhatsApp no verifica tu identidad.</p> : <>
        <p className="mt-3 text-sm leading-6 text-slate-600">Sesión autenticada. El servidor comprobará que el correo confirmado de tu cuenta coincide con el destinatario autorizado.</p>
      </>}
      {needsPasswordSetup ? <InvitationAccountSetupForm email={user!.email ?? ""} fullName={typeof user!.user_metadata?.full_name === "string" ? user!.user_metadata.full_name : ""} returnTo="/invitacion/compartida" /> : null}
      <SharedInvitationAcceptance canAccept={Boolean(user?.email_confirmed_at && !needsPasswordSetup)} requiresSetup={needsPasswordSetup} />
      <p className="mt-6 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">Las invitaciones vencen y se usan una sola vez. Si el enlace dejó de funcionar, solicita otro a la persona propietaria.</p>
      <LegalDocumentLinks enabled={arePublicLegalDocumentsAvailable()} />
    </section>
  </main>;
}

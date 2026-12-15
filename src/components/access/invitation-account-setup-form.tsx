import { setInvitationPassword } from "@/app/(auth)/invitacion/actions";
import { INVITATION_FULL_NAME_MAX_LENGTH, INVITATION_FULL_NAME_MIN_LENGTH, INVITATION_PASSWORD_MAX_LENGTH, INVITATION_PASSWORD_MIN_LENGTH } from "@/lib/access/invitation-password";

export function InvitationAccountSetupForm({ email, fullName, returnTo = "/invitacion" }: { email: string; fullName?: string; returnTo?: "/invitacion" | "/invitacion/compartida" }) {
  return <form action={setInvitationPassword} className="mt-6 space-y-3 rounded-xl border border-blue-100 bg-blue-50 p-4">
    <input type="hidden" name="returnTo" value={returnTo} />
    <h2 className="text-sm font-semibold text-blue-950">Completa tu perfil de acceso</h2>
    <p className="text-xs leading-5 text-blue-900">El nombre se guarda solo como dato de presentación. La contraseña se valida con los requisitos de seguridad vigentes; nunca se comparte con la persona que envió la invitación ni se guarda en tu expediente.</p>
    <label className="block text-xs font-semibold text-slate-700">Nombre completo<input name="fullName" type="text" minLength={INVITATION_FULL_NAME_MIN_LENGTH} maxLength={INVITATION_FULL_NAME_MAX_LENGTH} autoComplete="name" required className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" defaultValue={fullName ?? ""} /></label>
    <label className="block text-xs font-semibold text-slate-700">Correo electrónico<input name="invitedEmail" type="email" autoComplete="email" readOnly required className="mt-1 h-11 w-full cursor-not-allowed rounded-lg border border-slate-200 bg-slate-100 px-3 text-sm" value={email} /></label>
    <p className="-mt-2 text-[11px] text-slate-600">Usamos el correo que confirmaste; no puede cambiarse desde este formulario.</p>
    <label className="block text-xs font-semibold text-slate-700">Contraseña<input name="password" type="password" minLength={INVITATION_PASSWORD_MIN_LENGTH} maxLength={INVITATION_PASSWORD_MAX_LENGTH} autoComplete="new-password" required className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" /></label>
    <label className="block text-xs font-semibold text-slate-700">Confirmar contraseña<input name="confirmation" type="password" minLength={INVITATION_PASSWORD_MIN_LENGTH} maxLength={INVITATION_PASSWORD_MAX_LENGTH} autoComplete="new-password" required className="mt-1 h-11 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm" /></label>
    <button className="h-10 rounded-lg bg-blue-700 px-4 text-sm font-semibold text-white">Guardar datos y continuar</button>
  </form>;
}

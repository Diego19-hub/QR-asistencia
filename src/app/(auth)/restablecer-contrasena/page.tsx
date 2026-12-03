import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { setNewPassword } from "../recuperar-contrasena/actions";
export default async function ResetPage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
 const jar = await cookies();
 if (jar.get("qr_password_recovery")?.value !== "1") redirect("/login?error=auth");
 const supabase = await createClient(); const { data, error } = await supabase.auth.getUser();
 if (error || !data.user?.recovery_sent_at) redirect("/login?error=auth");
 const { error: formError } = await searchParams;
 return <main className="readable-interface flex min-h-screen items-center justify-center px-4 py-12"><section className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-8 shadow-xl sm:p-10"><p className="text-sm font-semibold uppercase tracking-widest text-blue-700">Asistencia QR</p><h1 className="mt-2 text-2xl font-semibold">Crear nueva contraseña</h1><p className="mt-2 text-sm text-slate-600">Usa entre 6 y 128 caracteres.</p><form action={setNewPassword} className="mt-6 space-y-4"><label className="block text-sm font-medium">Nueva contraseña<input name="password" type="password" autoComplete="new-password" minLength={6} maxLength={128} required className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-3" /></label><label className="block text-sm font-medium">Confirmar contraseña<input name="confirmation" type="password" autoComplete="new-password" minLength={6} maxLength={128} required className="mt-2 w-full rounded-lg border border-slate-300 px-3 py-3" /></label>{formError ? <p role="alert" className="text-sm text-red-700">Las contraseñas deben coincidir y tener entre 6 y 128 caracteres.</p> : null}<button className="w-full rounded-lg bg-blue-700 px-4 py-3 font-semibold text-white">Restablecer contraseña</button></form></section></main>;
}

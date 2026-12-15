import { createClient } from "@/lib/supabase/server";
import { FirstCompanyCompletionForm, OwnerRegistrationForm } from "./registration-form";
import { arePublicLegalDocumentsAvailable } from "@/lib/legal/public-documents";

type PageProps = { searchParams: Promise<{ error?: string; confirmed?: string }> };

export default async function CreateCompanyPage({ searchParams }: PageProps) {
  const query = await searchParams;
  const legalDocumentsAvailable = arePublicLegalDocumentsAvailable();
  const supabase = await createClient();
  const { data: auth } = await supabase.auth.getUser();

  if (!auth.user) {
    return <main className="readable-interface flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
      <section className="w-full max-w-xl space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-900/5 sm:p-9">
        <header>
          <p className="text-sm font-semibold uppercase tracking-[.16em] text-blue-700">Asistencia QR</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Crear cuenta y empresa</h1>
          <p className="mt-2 text-base leading-6 text-slate-600">Registra tu cuenta y crea una empresa. Tendrás el rol de propietaria en esa empresa.</p>
        </header>
        {query.confirmed ? <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-sm leading-6 text-emerald-900">Correo confirmado. Inicia sesión para completar la creación de tu empresa.</p> : null}
        {query.error ? <p role="alert" className="rounded-xl bg-rose-50 px-4 py-3 text-sm leading-6 text-rose-800">No fue posible continuar el alta. Inicia sesión y vuelve a intentarlo.</p> : null}
        <OwnerRegistrationForm legalDocumentsAvailable={legalDocumentsAvailable} />
      </section>
    </main>;
  }

  const fullName = typeof auth.user.user_metadata?.full_name === "string" ? auth.user.user_metadata.full_name : "";
  return <main className="readable-interface flex min-h-screen items-center justify-center bg-slate-50 px-4 py-10">
    <section className="w-full max-w-xl space-y-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xl shadow-slate-900/5 sm:p-9">
      <header>
        <p className="text-sm font-semibold uppercase tracking-[.16em] text-blue-700">Asistencia QR</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-slate-950">Crear una empresa</h1>
        <p className="mt-2 text-base leading-6 text-slate-600">Usaremos tu sesión actual. Tu cuenta será propietaria únicamente de la nueva empresa; tus demás accesos seguirán igual.</p>
      </header>
      <FirstCompanyCompletionForm fullName={fullName} legalDocumentsAvailable={legalDocumentsAvailable} />
    </section>
  </main>;
}

"use server";

import { redirect } from "next/navigation";

import {
  companyDetailsSchema,
  ownerRegistrationSchema,
  type CompanyDetails,
  type CompanyRegistrationActionState,
} from "@/lib/access/company-registration";
import { setActiveMembershipCookie } from "@/lib/access/active-membership-cookie";
import { clearRememberSessionPreference, setRememberSessionPreference } from "@/lib/supabase/session-cookie-preference";
import { createClient } from "@/lib/supabase/server";

const invalidState: CompanyRegistrationActionState = {
  status: "error",
  message: "Revisa los datos obligatorios, el tipo de contribuyente y el formato del RFC.",
};

function readCompanyDetails(formData: FormData): CompanyDetails | null {
  const parsed = companyDetailsSchema.safeParse({
    taxpayerType: formData.get("taxpayerType"),
    companyName: formData.get("companyName"),
    legalName: formData.get("legalName"),
    address: formData.get("address"),
    employerRegistrationNumber: formData.get("employerRegistrationNumber"),
    rfc: formData.get("rfc"),
  });
  return parsed.success ? parsed.data : null;
}

async function createCompanyForCurrentUser(details: CompanyDetails) {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_company_for_current_owner", {
    p_taxpayer_type: details.taxpayerType,
    p_name: details.companyName,
    p_legal_name: details.legalName,
    p_rfc: details.rfc,
    p_address: details.address,
    p_employer_registration_number: details.employerRegistrationNumber,
  });
  if (error) {
    if (error.code === "22023") return { state: invalidState };
    if (error.code === "23505") return { state: { status: "error", message: "No fue posible guardar el RFC porque ya existe un registro coincidente. Revisa el dato." } satisfies CompanyRegistrationActionState };
    if (error.code === "42501") return { state: { status: "error", message: "Tu sesión no tiene autorización para crear la empresa. Actualiza la página e inténtalo de nuevo." } satisfies CompanyRegistrationActionState };
    return { state: { status: "error", message: "No fue posible completar el alta. Puedes volver a intentarlo; no se guardó una empresa incompleta." } satisfies CompanyRegistrationActionState };
  }

  const created = Array.isArray(data) ? data[0] : null;
  if (!created?.company_id || !created?.membership_id) {
    return { state: { status: "error", message: "No fue posible confirmar el alta. Inicia sesión de nuevo para continuar." } satisfies CompanyRegistrationActionState };
  }
  await setActiveMembershipCookie(created.membership_id);
  return { redirectTo: "/admin" };
}

export async function registerOwner(
  _previous: CompanyRegistrationActionState,
  formData: FormData,
): Promise<CompanyRegistrationActionState> {
  const parsed = ownerRegistrationSchema.safeParse({
    fullName: formData.get("fullName"),
    email: formData.get("email"),
    password: formData.get("password"),
    confirmation: formData.get("confirmation"),
    companyName: formData.get("companyName"),
    legalName: formData.get("legalName"),
    address: formData.get("address"),
    employerRegistrationNumber: formData.get("employerRegistrationNumber"),
    rfc: formData.get("rfc"),
    taxpayerType: formData.get("taxpayerType"),
  });
  if (!parsed.success) {
    const confirmationIssue = parsed.error.issues.some((issue) => issue.path[0] === "confirmation");
    return { status: "error", message: confirmationIssue ? "Las contraseñas no coinciden o no cumplen la longitud requerida." : invalidState.message };
  }

  let redirectTo: string | undefined;
  let resultState: CompanyRegistrationActionState | undefined;
  try {
    const supabase = await createClient();
    const { data: current } = await supabase.auth.getUser();
    if (current.user) {
      await setRememberSessionPreference(true);
      const result = await createCompanyForCurrentUser(parsed.data);
      redirectTo = result.redirectTo;
      resultState = result.state;
    } else {
      await setRememberSessionPreference(true);
      const signupClient = await createClient();
      const { data, error } = await signupClient.auth.signUp({
        email: parsed.data.email,
        password: parsed.data.password,
        options: { data: { full_name: parsed.data.fullName } },
      });
      if (error) {
        await clearRememberSessionPreference();
        if (error.code === "weak_password") return { status: "error", message: "La contraseña no cumple los requisitos de seguridad. Elige otra e inténtalo de nuevo." };
        return { status: "error", message: "No fue posible completar el registro. Revisa los datos o, si ya tienes cuenta, inicia sesión." };
      }
      if (!data.user) {
        await clearRememberSessionPreference();
        return { status: "error", message: "No fue posible completar el registro. Revisa los datos o, si ya tienes cuenta, inicia sesión." };
      }
      if (data.user.identities?.length === 0) {
        await clearRememberSessionPreference();
        return { status: "error", message: "No fue posible completar el registro. Revisa los datos o, si ya tienes cuenta, inicia sesión." };
      }
      if (!data.session) {
        await clearRememberSessionPreference();
        return { status: "error", message: "No se pudo iniciar la sesión. Inténtalo de nuevo; no se creó la empresa." };
      }
      const result = await createCompanyForCurrentUser(parsed.data);
      redirectTo = result.redirectTo;
      resultState = result.state;
    }
  } catch {
    return { status: "error", message: "No fue posible completar el registro. Inicia sesión para intentarlo de nuevo o contacta a la administración." };
  }

  if (redirectTo) redirect(redirectTo);
  return resultState ?? { status: "error", message: "No fue posible completar el alta. Inténtalo de nuevo." };
}

export async function completeFirstCompany(
  _previous: CompanyRegistrationActionState,
  formData: FormData,
): Promise<CompanyRegistrationActionState> {
  const details = readCompanyDetails(formData);
  if (!details) return invalidState;
  let redirectTo: string | undefined;
  let state: CompanyRegistrationActionState | undefined;
  try {
    const supabase = await createClient();
    const { data: auth, error } = await supabase.auth.getUser();
    if (error || !auth.user) return { status: "error", message: "Inicia sesión para terminar el alta." };
    const result = await createCompanyForCurrentUser(details);
    redirectTo = result.redirectTo;
    state = result.state;
  } catch {
    return { status: "error", message: "No fue posible terminar el alta. Inténtalo de nuevo; no se guardó una empresa incompleta." };
  }
  if (redirectTo) redirect(redirectTo);
  return state ?? { status: "error", message: "No fue posible terminar el alta. Inténtalo de nuevo." };
}

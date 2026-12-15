"use server";

import { redirect } from "next/navigation";

import {
  companyDetailsSchema,
  companyRegistrationFieldErrors,
  ownerRegistrationSchema,
  type CompanyDetails,
  type CompanyRegistrationActionState,
} from "@/lib/access/company-registration";
import { setActiveMembershipCookie } from "@/lib/access/active-membership-cookie";
import { logCompanyCreationFailure } from "@/lib/access/company-registration-diagnostics";
import { clearRememberSessionPreference, setRememberSessionPreference } from "@/lib/supabase/session-cookie-preference";
import { createClient } from "@/lib/supabase/server";

const invalidState: CompanyRegistrationActionState = {
  status: "error",
  message: "Revisa los campos marcados.",
};

function readCompanyDetails(formData: FormData) {
  const parsed = companyDetailsSchema.safeParse({
    taxpayerType: formData.get("taxpayerType"),
    companyName: formData.get("companyName"),
    legalName: formData.get("legalName"),
    address: formData.get("address"),
    employerRegistrationNumber: formData.get("employerRegistrationNumber"),
    rfc: formData.get("rfc"),
  });
  return parsed;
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
    if (error.code === "22023" && error.message === "invalid company RFC format") {
      return { state: { status: "error", message: "Revisa el RFC indicado.", fieldErrors: { rfc: `El RFC debe tener ${details.taxpayerType === "physical_person_business" ? 13 : 12} caracteres y un formato válido.` } } satisfies CompanyRegistrationActionState };
    }
    if (error.code === "22023" && error.message === "invalid taxpayer type") {
      return { state: { status: "error", message: "Revisa los campos marcados.", fieldErrors: { taxpayerType: "Selecciona el tipo de contribuyente." } } satisfies CompanyRegistrationActionState };
    }
    if (error.code === "23505") return { state: { status: "error", message: "Revisa el RFC indicado.", fieldErrors: { rfc: "Ya existe un registro con ese RFC. Verifica el dato." } } satisfies CompanyRegistrationActionState };
    if (error.code === "42501") return { state: { status: "error", message: "Tu sesión no tiene autorización para crear la empresa. Actualiza la página e inténtalo de nuevo." } satisfies CompanyRegistrationActionState };
    logCompanyCreationFailure("rpc", error.code);
    return { state: { status: "error", message: "No fue posible completar el alta. Puedes volver a intentarlo; no se guardó una empresa incompleta." } satisfies CompanyRegistrationActionState };
  }

  const created = Array.isArray(data) ? data[0] : null;
  if (!created?.company_id || !created?.membership_id) {
    logCompanyCreationFailure("rpc", "EMPTY_RESULT");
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
    return { ...invalidState, fieldErrors: companyRegistrationFieldErrors(parsed.error.issues) };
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
    logCompanyCreationFailure("registration_action");
    return { status: "error", message: "No fue posible completar el registro. Inicia sesión para intentarlo de nuevo o contacta a la administración." };
  }

  if (redirectTo) redirect(redirectTo);
  return resultState ?? { status: "error", message: "No fue posible completar el alta. Inténtalo de nuevo." };
}

export async function completeFirstCompany(
  _previous: CompanyRegistrationActionState,
  formData: FormData,
): Promise<CompanyRegistrationActionState> {
  const parsed = readCompanyDetails(formData);
  if (!parsed.success) return { ...invalidState, fieldErrors: companyRegistrationFieldErrors(parsed.error.issues) };
  let redirectTo: string | undefined;
  let state: CompanyRegistrationActionState | undefined;
  try {
    const supabase = await createClient();
    const { data: auth, error } = await supabase.auth.getUser();
    if (error || !auth.user) return { status: "error", message: "Inicia sesión para terminar el alta." };
    const result = await createCompanyForCurrentUser(parsed.data);
    redirectTo = result.redirectTo;
    state = result.state;
  } catch {
    logCompanyCreationFailure("authenticated_action");
    return { status: "error", message: "No fue posible terminar el alta. Inténtalo de nuevo; no se guardó una empresa incompleta." };
  }
  if (redirectTo) redirect(redirectTo);
  return state ?? { status: "error", message: "No fue posible terminar el alta. Inténtalo de nuevo." };
}

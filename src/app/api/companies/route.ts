import { createClient } from "@/lib/supabase/server";
import { setActiveMembershipCookie } from "@/lib/access/active-membership-cookie";
import { companyDetailsSchema } from "@/lib/access/company-registration";
import { logCompanyCreationFailure } from "@/lib/access/company-registration-diagnostics";

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private" } });
}

export async function POST(request: Request) {
  let body: unknown;
  try { body = await request.json(); } catch { return error("invalid_json", "La solicitud no contiene datos válidos.", 400); }
  const submitted = typeof body === "object" && body !== null && !Array.isArray(body) ? body as Record<string, unknown> : {};
  const allowedFields = new Set(["taxpayerType", "name", "legalName", "address", "employerRegistrationNumber", "rfc"]);
  const hasUnknownFields = Object.keys(submitted).some((field) => !allowedFields.has(field));
  const parsed = hasUnknownFields ? null : companyDetailsSchema.safeParse({
    taxpayerType: submitted.taxpayerType,
    companyName: submitted.name,
    legalName: submitted.legalName,
    address: submitted.address,
    employerRegistrationNumber: submitted.employerRegistrationNumber,
    rfc: submitted.rfc,
  });
  if (!parsed || !parsed.success) {
    const fields = parsed && !parsed.success ? {
      ...parsed.error.flatten().fieldErrors,
      name: parsed.error.flatten().fieldErrors.companyName,
    } : {};
    return Response.json({ error: { code: "validation_failed", message: "Revisa los campos indicados.", fields } }, { status: 422, headers: { "Cache-Control": "no-store, private" } });
  }

  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return error("unauthenticated", "Inicia sesión para crear una empresa.", 401);
  const { data, error: rpcError } = await supabase.rpc("create_company_for_current_owner", {
    p_taxpayer_type: parsed.data.taxpayerType,
    p_name: parsed.data.companyName,
    p_legal_name: parsed.data.legalName,
    p_rfc: parsed.data.rfc,
    p_address: parsed.data.address,
    p_employer_registration_number: parsed.data.employerRegistrationNumber,
  });
  if (rpcError?.code === "42501") return error("owner_required", "Tu sesión no está autorizada para crear esta empresa.", 403);
  if (rpcError?.code === "22023" && rpcError.message === "invalid company RFC format") {
    const length = parsed.data.taxpayerType === "physical_person_business" ? 13 : 12;
    return Response.json({ error: { code: "validation_failed", message: "Revisa el RFC indicado.", fields: { rfc: `El RFC debe tener ${length} caracteres y un formato válido.` } } }, { status: 422, headers: { "Cache-Control": "no-store, private" } });
  }
  if (rpcError?.code === "22023" && rpcError.message === "invalid taxpayer type") {
    return Response.json({ error: { code: "validation_failed", message: "Revisa los campos indicados.", fields: { taxpayerType: "Selecciona el tipo de contribuyente." } } }, { status: 422, headers: { "Cache-Control": "no-store, private" } });
  }
  if (rpcError?.code === "22023") return Response.json({ error: { code: "validation_failed", message: "Revisa los datos de la empresa." } }, { status: 422, headers: { "Cache-Control": "no-store, private" } });
  if (rpcError?.code === "23505") return Response.json({ error: { code: "company_conflict", message: "Revisa el RFC indicado.", fields: { rfc: "Ya existe un registro con ese RFC. Verifica el dato." } } }, { status: 409, headers: { "Cache-Control": "no-store, private" } });
  if (rpcError || !Array.isArray(data) || !data[0]?.company_id || !data[0]?.membership_id) {
    if (rpcError) logCompanyCreationFailure("rpc", rpcError.code);
    else logCompanyCreationFailure("rpc", "EMPTY_RESULT");
    return error("company_create_unavailable", "No fue posible crear la empresa. Inténtalo más tarde.", 503);
  }
  await setActiveMembershipCookie(data[0].membership_id);
  return Response.json({ item: { id: data[0].company_id, name: data[0].company_name } }, {
    status: 201,
    headers: { "Cache-Control": "no-store, private", Vary: "Cookie" },
  });
}

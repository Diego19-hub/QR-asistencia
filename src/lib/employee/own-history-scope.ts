import { cookies } from "next/headers";

import { createClient } from "@/lib/supabase/server";

export type OwnHistoryScope = {
  ok: true;
  supabase: Awaited<ReturnType<typeof createClient>>;
  companyId: string;
  employeeId: string;
  timezone: string;
};

export type OwnHistoryScopeFailure = { ok: false; response: Response };

function failure(code: string, message: string, status: number): OwnHistoryScopeFailure {
  return { ok: false, response: Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private" } }) };
}

/** Resolve a single active employee only from the authenticated user and selected active employee membership. */
export async function resolveOwnHistoryScope(): Promise<OwnHistoryScope | OwnHistoryScopeFailure> {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure("unauthenticated", "Inicia sesión para consultar tu historial.", 401);
  const { data: memberships, error: membershipsError } = await supabase.from("company_memberships")
    .select("id,company_id,role,active").eq("user_id", auth.user.id).eq("active", true);
  if (membershipsError) return failure("membership_lookup_failed", "No fue posible validar tu membresía.", 503);
  const selectedId = (await cookies()).get("qr_active_membership_id")?.value;
  const selected = selectedId ? (memberships ?? []).find((item) => item.id === selectedId) : null;
  const sole = memberships?.length === 1 ? memberships[0] : null;
  const membership = selected ?? sole;
  if (!membership && (memberships ?? []).length > 1) return failure("company_selection_required", "Selecciona una empresa y un rol antes de consultar tu historial.", 409);
  if (!membership) return failure("employee_membership_required", "Se requiere una membresía laboral activa.", 403);
  if (membership.role !== "employee") return failure("employee_role_required", "Selecciona una membresía de empleado para consultar tu historial.", 403);

  const { data: employees, error: employeeError } = await supabase.from("employees")
    .select("id,branch_id,active").eq("company_id", membership.company_id).eq("auth_user_id", auth.user.id).eq("active", true).limit(2);
  if (employeeError) return failure("employee_lookup_failed", "No fue posible validar tu perfil laboral.", 503);
  if (employees?.length !== 1) return failure(employees?.length ? "employee_profile_ambiguous" : "employee_profile_inactive", "No hay un único perfil de empleado activo asociado a esta membresía.", 403);
  const branch = employees[0].branch_id ? await supabase.from("branches").select("timezone").eq("company_id", membership.company_id).eq("id", employees[0].branch_id).maybeSingle() : { data: null, error: null };
  if (branch.error) return failure("employee_branch_lookup_failed", "No fue posible validar la zona horaria laboral.", 503);
  return { ok: true, supabase, companyId: membership.company_id, employeeId: employees[0].id, timezone: branch.data?.timezone ?? "America/Mexico_City" };
}

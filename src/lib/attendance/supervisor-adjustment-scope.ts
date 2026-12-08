import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";

type Branch = { id: string; name: string; timezone: string };
type ScopeFailure = { ok: false; response: Response };
export type SupervisorAdjustmentScope = {
  ok: true;
  supabase: Awaited<ReturnType<typeof createClient>>;
  userId: string;
  companyId: string;
  membershipId: string;
  branches: Branch[];
};

function failure(code: string, message: string, status: number): ScopeFailure {
  return { ok: false, response: Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private" } }) };
}

/** A route-specific scope; deliberately does not broaden resolveAdminScope. */
export async function resolveSupervisorAdjustmentScope(): Promise<SupervisorAdjustmentScope | ScopeFailure> {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure("unauthenticated", "Inicia sesión para continuar.", 401);

  const [{ data: memberships, error: membershipError }, { data: allMemberships, error: allError }, store] = await Promise.all([
    supabase.from("company_memberships").select("id,company_id,role").eq("user_id", auth.user.id).eq("role", "supervisor").eq("active", true),
    supabase.from("company_memberships").select("id,role").eq("user_id", auth.user.id).eq("active", true),
    cookies(),
  ]);
  if (membershipError || allError) return failure("membership_lookup_failed", "No fue posible validar tu membresía.", 503);

  const selectedId = store.get("qr_active_membership_id")?.value;
  const selected = selectedId ? (memberships ?? []).find((item) => item.id === selectedId) : null;
  const sole = allMemberships?.length === 1 && memberships?.length === 1 ? memberships[0] : null;
  const membership = selected ?? sole;
  if (!membership) return failure(allMemberships?.length ? "supervisor_membership_required" : "supervisor_required", "Selecciona una membresía activa de Supervisor para continuar.", allMemberships?.length ? 409 : 403);

  const { data: allowed, error: permissionError } = await supabase.rpc("current_user_has_company_permission", {
    p_company_id: membership.company_id,
    p_permission: "attendance.adjust",
  });
  if (permissionError) return failure("permission_check_unavailable", "No fue posible validar el permiso para proponer correcciones.", 503);
  if (allowed !== true) return failure("adjustment_permission_required", "Tu membresía no tiene permiso vigente para proponer correcciones.", 403);

  const { data, error } = await supabase.rpc("get_supervisor_attendance_correction_branches", { p_company_id: membership.company_id });
  if (error || !data || typeof data !== "object") return failure(error?.code === "42501" ? "supervisor_required" : "branch_scope_unavailable", "No fue posible cargar tus sucursales autorizadas.", error?.code === "42501" ? 403 : 503);
  const rawBranches = (data as { branches?: unknown }).branches;
  const branches = Array.isArray(rawBranches) ? rawBranches.filter((item): item is Branch =>
    Boolean(item && typeof item === "object" && typeof (item as Branch).id === "string"
      && typeof (item as Branch).name === "string" && typeof (item as Branch).timezone === "string")) : [];
  return { ok: true, supabase, userId: auth.user.id, companyId: membership.company_id, membershipId: membership.id, branches };
}

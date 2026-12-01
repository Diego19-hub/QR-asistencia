import { z } from "zod";
import { apiError, resolveAdminScope, scopeError } from "@/lib/admin/scope";

type Context = { params: Promise<{ id: string }> };
export async function DELETE(request: Request, context: Context) {
  const result = await resolveAdminScope(request);
  if (!result.ok) return scopeError(result);
  const { id } = await context.params;
  if (!z.string().uuid().safeParse(id).success) return apiError("invalid_device", "El identificador de dispositivo no es válido.", 400);
  const deviceType = new URL(request.url).searchParams.get("deviceType") ?? "supervisor";
  if (deviceType !== "supervisor" && deviceType !== "autonomous_terminal") return apiError("invalid_device_type", "El tipo de dispositivo no es válido.", 400);
  const { data, error } = deviceType === "autonomous_terminal"
    ? await result.scope.supabase.rpc("revoke_autonomous_attendance_terminal", { p_company_id: result.scope.company.companyId, p_terminal_id: id })
    : await result.scope.supabase.rpc("revoke_supervisor_device", { p_company_id: result.scope.company.companyId, p_device_id: id });
  if (error) return apiError(error.code === "42501" ? "devices_manage_required" : "device_revoke_failed", error.code === "42501" ? "No tienes permiso para administrar dispositivos." : "No se pudo revocar el dispositivo.", error.code === "42501" ? 403 : 409);
  return Response.json(deviceType === "autonomous_terminal" ? { terminal: data } : { device: data }, { headers: { "Cache-Control": "no-store, no-cache" } });
}

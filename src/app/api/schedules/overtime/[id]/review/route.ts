import { z } from "zod";

import { apiError, checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

const idSchema = z.string().uuid();
const bodySchema = z.object({ sessionId: z.string().uuid() }).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (!isAllowedRequestOrigin(request)) return apiError("invalid_origin", "No se pudo validar el origen de la solicitud.", 403);
  const resolved = await resolveAdminScope(request);
  if (!resolved.ok) return scopeError(resolved);
  const { scope } = resolved;
  const permission = permissionCheckError(await checkAdminCompanyPermission(scope, "overtime.manage"), "No tienes permiso para revisar horas extra.");
  if (permission) return permission;
  const { id } = await context.params;
  if (!idSchema.safeParse(id).success) return apiError("invalid_overtime_authorization", "La autorización no es válida.", 400);
  const body = await readBoundedJson(request, 4_000);
  if (!body.ok) return apiError("invalid_body", "La solicitud no contiene JSON válido.", 400);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_overtime_review", "Selecciona la jornada cerrada correspondiente.", 400);
  const { data, error } = await scope.supabase.rpc("review_overtime_pre_authorization", {
    p_company_id: scope.company.companyId, p_pre_authorization_id: id, p_session_id: parsed.data.sessionId,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404 : error.code === "23514" ? 409 : error.code === "23505" ? 409 : 503;
    return apiError("overtime_review_failed", status === 403 ? "No tienes permiso para revisar esta autorización."
      : status === 404 ? "No se encontró la autorización o el resumen de la jornada."
        : error.code === "23505" ? "Ya existe otra autorización para esta jornada. Revisa esa autorización antes de continuar."
          : status === 409 ? "La jornada no está cerrada, no corresponde a esta autorización o ya fue revisada."
          : "No fue posible revisar el tiempo trabajado.", status);
  }
  return Response.json(data, { headers: { "Cache-Control": "no-store, private" } });
}

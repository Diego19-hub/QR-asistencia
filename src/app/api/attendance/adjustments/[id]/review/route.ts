import { z } from "zod";

import { apiError, checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

export const runtime = "nodejs";

const bodySchema = z.object({ approve: z.boolean(), note: z.string().trim().max(1000).optional().nullable() }).strict();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const scoped = await resolveAdminScope(request);
  if (!scoped.ok) return scopeError(scoped);
  const { scope } = scoped;
  const permission = await checkAdminCompanyPermission(scope, "attendance.review_adjustments");
  const permissionFailure = permissionCheckError(permission, "No tienes permiso para revisar solicitudes.");
  if (permissionFailure) return permissionFailure;
  if (!isAllowedRequestOrigin(request)) return apiError("origin_forbidden", "No fue posible validar el origen.", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return apiError("invalid_adjustment_review", "La revisión no es válida.", 400);
  const { id } = await context.params;
  const adjustmentId = z.string().uuid().safeParse(id);
  const body = await readBoundedJson(request, 8192);
  if (!adjustmentId.success || !body.ok) return apiError("invalid_adjustment_review", "La revisión no es válida.", 400);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_adjustment_review", "La decisión o nota no es válida.", 400);
  const { error } = await scope.supabase.rpc("review_attendance_adjustment", {
    p_adjustment_id: adjustmentId.data,
    p_approve: parsed.data.approve,
    p_review_note: parsed.data.note ?? null,
  });
  if (error?.code === "42501") return apiError("adjustment_review_forbidden", "No tienes permiso para revisar esta solicitud o la presentaste tú.", 403);
  if (error?.code === "23514") return apiError("adjustment_already_reviewed", "La solicitud ya tiene una revisión registrada.", 409);
  if (error?.code === "P0002") return apiError("adjustment_not_found", "La solicitud no está disponible.", 404);
  if (error) return apiError("adjustment_review_failed", "No fue posible registrar la revisión.", 503);
  return Response.json({ adjustmentId: adjustmentId.data, status: parsed.data.approve ? "approved" : "rejected", correctionApplied: false }, { headers: { "Cache-Control": "no-store, private" } });
}

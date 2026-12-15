import { z } from "zod";

import { apiError, checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { isCalendarDate } from "@/lib/attendance/history-period";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

export const runtime = "nodejs";

const uuid = z.string().uuid();
const event = z.object({
  eventType: z.enum(["clock_in", "break_start", "break_end", "clock_out"]),
  occurredAt: z.string().datetime({ offset: true }),
  breakRuleId: uuid.optional(),
}).strict();
const bodySchema = z.object({
  branchId: uuid,
  requestId: uuid,
  items: z.array(z.object({
    employeeId: uuid,
    workDate: z.string().refine(isCalendarDate),
    ownerConfirmed: z.literal(true),
    scheduleTemplateConfirmed: z.boolean(),
    events: z.array(event).min(2).max(40),
  }).strict()).min(1).max(100),
}).strict();

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return apiError("invalid_origin", "No se pudo validar el origen de la solicitud.", 403);
  const scoped = await resolveAdminScope(request);
  if (!scoped.ok) return scopeError(scoped);
  const { scope } = scoped;
  const permission = await checkAdminCompanyPermission(scope, "attendance.record_direct");
  const permissionFailure = permissionCheckError(permission, "Solo una persona propietaria autorizada puede registrar jornadas directamente.");
  if (permissionFailure) return permissionFailure;

  const parsedBody = await readBoundedJson(request, 128_000);
  if (!parsedBody.ok) return apiError("invalid_body", "La solicitud excede el tamaño permitido o no contiene JSON válido.", 400);
  const parsed = bodySchema.safeParse(parsedBody.value);
  if (!parsed.success) return apiError("invalid_direct_attendance", "Revisa los empleados, movimientos y confirmaciones del registro.", 400);

  const { data, error } = await scope.supabase.rpc("create_owner_direct_attendance_batch", {
    p_company_id: scope.company.companyId,
    p_branch_id: parsed.data.branchId,
    p_request_id: parsed.data.requestId,
    p_items: parsed.data.items,
  });
  if (error) {
    const status = error.code === "42501" ? 403
      : error.code === "23505" || error.code === "40001" ? 409
        : error.code === "22023" ? 400 : 503;
    const message = status === 403 ? "No tienes permiso para registrar la jornada en esa sucursal."
      : status === 409 ? "La jornada ya existe o la solicitud entra en conflicto con otro registro."
        : status === 400 ? "Los movimientos no son válidos o contienen fechas futuras."
          : "No fue posible guardar el registro de asistencia.";
    return apiError("direct_attendance_failed", message, status);
  }
  const responseData = data && typeof data === "object" && "items" in data && Array.isArray(data.items)
    ? { ...data, items: data.items.map((item: Record<string, unknown>) => ({ ...item, sourceKind: "owner_direct", employeeAcknowledgementStatus: "pending" })) }
    : data;
  return Response.json(responseData, { status: 201, headers: { "Cache-Control": "no-store, private" } });
}

import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { apiError } from "@/lib/admin/scope";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

export const runtime = "nodejs";

const bodySchema = z.object({
  sessionId: z.string().uuid(),
  recordVersion: z.number().int().positive(),
  recordHash: z.string().regex(/^[0-9a-f]{64}$/),
}).strict();

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return apiError("invalid_origin", "No se pudo validar el origen de la solicitud.", 403);
  const body = await readBoundedJson(request, 4_096);
  if (!body.ok) return apiError("invalid_body", "La solicitud no contiene JSON válido.", 400);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_acknowledgement", "La versión de la jornada no es válida.", 400);

  const supabase = await createClient();
  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData.user) return apiError("unauthenticated", "Inicia sesión para confirmar la jornada.", 401);
  const { data, error } = await supabase.rpc("acknowledge_owner_direct_attendance", {
    p_session_id: parsed.data.sessionId,
    p_record_version: parsed.data.recordVersion,
    p_record_hash: parsed.data.recordHash,
  });
  if (error) {
    const status = error.code === "42501" ? 403 : error.code === "40001" ? 409 : 503;
    return apiError(status === 403 ? "attendance_forbidden" : status === 409 ? "stale_attendance_version" : "acknowledgement_failed",
      status === 403 ? "Esta jornada no corresponde a tu cuenta." : status === 409 ? "La jornada cambió; actualiza el historial antes de responder." : "No fue posible guardar tu confirmación.", status);
  }
  return Response.json(data, { headers: { "Cache-Control": "no-store, private" } });
}

import { z } from "zod";

import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { createClient } from "@/lib/supabase/server";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";

export const runtime = "nodejs";

const requestIdSchema = z.string().uuid();
const disputeSchema = z.object({
  adjustmentId: z.string().uuid(),
  requestId: requestIdSchema,
  statement: z.string().trim().min(1).max(2000),
}).strict();

function json(body: object, status: number) {
  return Response.json(body, { status, headers: {
    "Cache-Control": "no-store, max-age=0",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  } });
}

function apiError(code: string, message: string, status: number) {
  return json({ error: { code, message } }, status);
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return apiError("unauthenticated", "Inicia sesión para consultar la disputa.", 401);
  const params = new URL(request.url).searchParams;
  const adjustmentId = z.string().uuid().safeParse(params.get("adjustmentId"));
  if (!adjustmentId.success || [...params.keys()].some((key) => key !== "adjustmentId")) {
    return apiError("invalid_dispute_query", "La solicitud de corrección no es válida.", 400);
  }
  const { data, error } = await supabase.rpc("get_attendance_dispute", { p_adjustment_id: adjustmentId.data });
  if (error?.code === "42501") return apiError("dispute_forbidden", "No tienes permiso para consultar esta disputa.", 403);
  if (error) return apiError("dispute_lookup_failed", "No fue posible consultar la disputa.", 503);
  if (!data) return apiError("dispute_unavailable", "La disputa no está disponible.", 404);
  return json({ item: data }, 200);
}

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return apiError("unauthenticated", "Inicia sesión para presentar una disputa.", 401);
  if (!isAllowedRequestOrigin(request)) return apiError("origin_forbidden", "No fue posible validar el origen de la solicitud.", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return apiError("invalid_dispute_request", "La solicitud no es válida.", 400);
  }
  const body = await readBoundedJson(request, 16_384);
  if (!body.ok) return apiError("invalid_dispute_request", "La solicitud no es válida.", 400);
  const parsed = disputeSchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_dispute_request", "La declaración debe incluir una solicitud válida y tener hasta 2,000 caracteres.", 400);
  const { data, error } = await supabase.rpc("submit_attendance_dispute", {
    p_adjustment_id: parsed.data.adjustmentId,
    p_statement: parsed.data.statement,
    p_request_id: parsed.data.requestId,
  });
  if (error?.code === "42501") return apiError("dispute_unavailable", "La solicitud de corrección no está disponible para esta identidad.", 404);
  if (error?.code === "23505") return apiError("dispute_already_exists", "Esta solicitud ya tiene una disputa abierta.", 409);
  if (error?.code === "22023") return apiError("invalid_dispute_request", "La declaración no es válida.", 400);
  if (error?.code === "P0001" && error.message.includes("dispute_statement_rate_limited")) {
    return apiError("dispute_rate_limited", "Se alcanzó el límite temporal de declaraciones. Inténtalo más tarde.", 429);
  }
  if (error) return apiError("dispute_create_failed", "No fue posible registrar la disputa.", 503);
  return json({ disputeId: data }, 201);
}

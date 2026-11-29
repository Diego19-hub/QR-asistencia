import { z } from "zod";

import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const bodySchema = z.object({
  requestId: z.string().uuid(),
  statement: z.string().trim().min(1).max(2000),
}).strict();

function apiError(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: {
    "Cache-Control": "no-store, max-age=0",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  } });
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return apiError("unauthenticated", "Inicia sesión para añadir una aclaración.", 401);
  if (!isAllowedRequestOrigin(request)) return apiError("origin_forbidden", "No fue posible validar el origen de la solicitud.", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return apiError("invalid_dispute_statement", "La solicitud no es válida.", 400);
  }
  const { id } = await context.params;
  const disputeId = z.string().uuid().safeParse(id);
  if (!disputeId.success) return apiError("invalid_dispute_id", "La disputa indicada no es válida.", 400);
  const body = await readBoundedJson(request, 16_384);
  if (!body.ok) return apiError("invalid_dispute_statement", "La solicitud no es válida.", 400);
  const parsed = bodySchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_dispute_statement", "La aclaración debe tener entre 1 y 2,000 caracteres.", 400);
  const { data, error } = await supabase.rpc("add_attendance_dispute_statement", {
    p_dispute_id: disputeId.data,
    p_statement: parsed.data.statement,
    p_request_id: parsed.data.requestId,
  });
  if (error?.code === "42501") return apiError("dispute_unavailable", "La disputa no está disponible para esta identidad.", 404);
  if (error?.code === "22023") return apiError("invalid_dispute_statement", "La aclaración no es válida.", 400);
  if (error?.code === "P0001" && error.message.includes("dispute_statement_rate_limited")) {
    return apiError("dispute_rate_limited", "Se alcanzó el límite temporal de declaraciones. Inténtalo más tarde.", 429);
  }
  if (error) return apiError("dispute_statement_failed", "No fue posible añadir la aclaración.", 503);
  return Response.json({ statementId: data }, { status: 201, headers: {
    "Cache-Control": "no-store, max-age=0",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
  } });
}

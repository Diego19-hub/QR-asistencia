import { z } from "zod";

import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const schema = z.object({
  proposalVersion: z.number().int().positive(),
  proposalHash: z.string().regex(/^[0-9a-f]{64}$/),
  decision: z.enum(["accepted", "rejected"]),
  reason: z.string().trim().min(5).max(1000).nullable().optional(),
  idempotencyKey: z.string().uuid(),
}).strict();

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isAllowedRequestOrigin(request)) return failure("origin_forbidden", "No fue posible validar el origen.", 403);
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure("unauthenticated", "Inicia sesión para responder a la propuesta.", 401);
  const { id } = await params;
  const parsedId = z.string().uuid().safeParse(id);
  const body = await readBoundedJson(request, 8192);
  if (!parsedId.success || !body.ok) return failure("invalid_agreement_response", "La respuesta no es válida.", 400);
  const parsed = schema.safeParse(body.value);
  if (!parsed.success || (parsed.data?.decision === "accepted" && parsed.data.reason != null)
    || (parsed.data?.decision === "rejected" && !parsed.data.reason)) {
    return failure("invalid_agreement_response", "La aceptación no admite motivo y el rechazo requiere explicar su razón.", 400);
  }
  const { data, error } = await supabase.rpc("respond_to_attendance_correction", {
    p_adjustment_id: parsedId.data,
    p_proposal_version: parsed.data.proposalVersion,
    p_proposal_hash: parsed.data.proposalHash,
    p_decision: parsed.data.decision,
    p_reason: parsed.data.reason ?? null,
    p_idempotency_key: parsed.data.idempotencyKey,
  });
  if (error?.code === "42501") return failure("agreement_forbidden", "Solo la persona empleada afectada y una persona propietaria autorizada pueden responder; las disputas requieren resolución independiente.", 403);
  if (error?.code === "40001") return failure("agreement_stale", "La propuesta cambió o dejó de ser la versión vigente. Revisa la versión actual antes de responder.", 409);
  if (error?.code === "23505") return failure("agreement_already_answered", "Esta parte ya respondió a esa versión.", 409);
  if (error?.code === "22023") return failure("invalid_agreement_response", "La respuesta o el motivo no cumplen el formato requerido.", 400);
  if (error || !data || typeof data !== "object") return failure("agreement_response_failed", "No fue posible registrar la respuesta.", 503);
  return Response.json(data, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

function failure(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

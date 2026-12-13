import { z } from "zod";

import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";
import { resolveOwnHistoryScope } from "@/lib/employee/own-history-scope";
import { createClient } from "@/lib/supabase/server";
import { isCalendarDate } from "@/lib/attendance/history-period";

export const runtime = "nodejs";

function failure(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer" } });
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure("unauthenticated", "Inicia sesión para consultar tus solicitudes.", 401);
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => !["companyId", "page"].includes(key))) return failure("invalid_adjustment_query", "La consulta no es válida.", 400);
  const companyId = params.get("companyId");
  if (companyId && !z.string().uuid().safeParse(companyId).success) return failure("invalid_adjustment_query", "La empresa seleccionada no es válida.", 400);
  const page = Number(params.get("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 101) return failure("invalid_adjustment_query", "La página solicitada no es válida.", 400);
  const { data, error } = await supabase.rpc("list_my_attendance_adjustments", {
    p_company_id: companyId,
    p_limit: 20,
    p_offset: (page - 1) * 20,
  });
  if (error?.code === "42501") return failure("employee_required", "El portal requiere una membresía de empleado activa vinculada a tu identidad.", 403);
  if (error?.code === "22023") return failure("invalid_adjustment_query", "La consulta no es válida.", 400);
  if (error) return failure("adjustment_list_failed", "No fue posible consultar tus solicitudes.", 503);
  const result = data as { items?: Array<Record<string, unknown>>; total?: number } | null;
  const items = result?.items ?? [];
  const branchIds = [...new Set(items.map((item) => {
    const evidence = item.evidence as { original_values?: { session?: { branch_id?: unknown } } } | undefined;
    return evidence?.original_values?.session?.branch_id;
  }).filter((value): value is string => typeof value === "string"))];
  const branchNames = new Map<string, string>();
  if (branchIds.length) {
    const { data: branches } = await supabase.from("branches").select("id,name").in("id", branchIds);
    for (const branch of branches ?? []) branchNames.set(branch.id, branch.name);
  }
  const enrichedItems = items.map((item) => {
    const evidence = item.evidence as { original_values?: { session?: { branch_id?: unknown } } } | undefined;
    const branchId = evidence?.original_values?.session?.branch_id;
    return { ...item, branchName: typeof branchId === "string" ? branchNames.get(branchId) ?? null : null };
  });
  return Response.json({ ...result, items: enrichedItems, page, pages: Math.ceil(Number(result?.total ?? 0) / 20) }, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

const sessionRequestSchema = z.object({
  sourceKind: z.literal("recorded_session").optional(),
  requestId: z.string().uuid(),
  sessionId: z.string().uuid(),
  reason: z.string().trim().min(5).max(2000),
  proposedEvents: z.array(z.object({
    event_type: z.enum(["clock_in", "break_start", "break_end", "clock_out"]),
    occurred_at: z.string().datetime({ offset: true }),
  }).strict()).min(1).max(512),
}).strict();

const unrecordedRequestSchema = z.object({
  sourceKind: z.literal("no_original_session"),
  requestId: z.string().uuid(),
  workDate: z.string().refine(isCalendarDate),
  reason: z.string().trim().min(5).max(2000),
  evidenceSummary: z.string().trim().max(2000).nullable().optional(),
  proposedEvents: z.array(z.object({
    event_type: z.enum(["clock_in", "break_start", "break_end", "clock_out"]),
    occurred_at: z.string().datetime({ offset: true }),
  }).strict()).min(2).max(20),
}).strict();

const requestSchema = z.union([sessionRequestSchema, unrecordedRequestSchema]);

export async function POST(request: Request) {
  const supabase = await createClient();
  if (!isAllowedRequestOrigin(request)) return failure("origin_forbidden", "No fue posible validar el origen.", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") {
    return failure("invalid_adjustment_request", "La solicitud no es válida.", 400);
  }
  const body = await readBoundedJson(request, 32_768);
  if (!body.ok) return failure("invalid_adjustment_request", "La solicitud supera el tamaño permitido o no es JSON válido.", 400);
  const parsed = requestSchema.safeParse(body.value);
  if (!parsed.success) return failure("invalid_adjustment_request", "Revisa el motivo y los movimientos propuestos; cada fecha debe incluir su zona horaria.", 400);

  if (parsed.data.sourceKind === "no_original_session") {
    const scope = await resolveOwnHistoryScope();
    if (!scope.ok) return scope.response;
    const { data, error } = await scope.supabase.rpc("create_unrecorded_attendance_correction", {
      p_company_id: scope.companyId,
      p_employee_id: scope.employeeId,
      p_branch_id: null,
      p_work_date: parsed.data.workDate,
      p_reason: parsed.data.reason,
      p_proposed_events: parsed.data.proposedEvents,
      p_evidence_summary: parsed.data.evidenceSummary ?? null,
      p_request_id: parsed.data.requestId,
    });
    if (error?.code === "42501") return failure("adjustment_unavailable", "El empleado o la jornada no están disponibles para esta cuenta.", 403);
    if (error?.message === "correction_proposal_no_effective_changes") return failure("adjustment_no_effective_change", "La propuesta no cambia los movimientos de la jornada vigente.", 409);
    if (["23505", "23P01", "23514", "40001"].includes(error?.code ?? "")) return failure("adjustment_conflict", "La jornada tiene registros, una solicitud pendiente o un conflicto que debe revisarse.", 409);
    if (error?.code === "22023") return failure("invalid_adjustment_request", "La secuencia, fecha u horario de los movimientos propuestos no es válida.", 400);
    if (error || !data || typeof data !== "object") return failure("adjustment_create_failed", "No fue posible registrar la solicitud.", 503);
    const item = data as Record<string, unknown>;
    return Response.json({ item, correctionApplied: false, originalEvidence: "none" }, {
      status: item.duplicate === true ? 200 : 201,
      headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" },
    });
  }

  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure("unauthenticated", "Inicia sesión para enviar una solicitud.", 401);

  const { data, error } = await supabase.rpc("submit_my_attendance_adjustment", {
    p_session_id: parsed.data.sessionId,
    p_request_id: parsed.data.requestId,
    p_reason: parsed.data.reason,
    p_proposed_events: parsed.data.proposedEvents,
  });
  if (error?.code === "42501") return failure("adjustment_unavailable", "La jornada no está disponible para esta cuenta.", 403);
  if (error?.message === "correction_proposal_no_effective_changes") return failure("adjustment_no_effective_change", "La propuesta no cambia los movimientos de la jornada vigente.", 409);
  if (error?.code === "23505") return failure("adjustment_already_pending", "Ya existe una solicitud pendiente para esta jornada.", 409);
  if (error?.code === "22023") return failure("invalid_adjustment_request", "El motivo o los movimientos no cumplen las reglas de solicitud.", 400);
  if (error || !data || typeof data !== "object") return failure("adjustment_create_failed", "No fue posible registrar la solicitud.", 503);
  const item = data as Record<string, unknown>;
  return Response.json({ item, correctionApplied: false }, {
    status: item.duplicate === true ? 200 : 201,
    headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" },
  });
}

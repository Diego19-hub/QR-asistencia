import { z } from "zod";
import { isCalendarDate } from "@/lib/attendance/history-period";
import { resolveSupervisorAdjustmentScope } from "@/lib/attendance/supervisor-adjustment-scope";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

export const runtime = "nodejs";
const uuid = z.string().uuid();
const event = z.object({ event_type: z.enum(["clock_in", "break_start", "break_end", "clock_out"]), occurred_at: z.string().datetime({ offset: true }) }).strict();
const createSchema = z.union([
  z.object({ sourceKind: z.literal("recorded_session"), requestId: uuid, sessionId: uuid, reason: z.string().trim().min(5).max(2000), proposedEvents: z.array(event).min(2).max(20) }).strict(),
  z.object({ sourceKind: z.literal("no_original_session"), requestId: uuid, employeeId: uuid, branchId: uuid, workDate: z.string().refine(isCalendarDate), reason: z.string().trim().min(5).max(2000), proposedEvents: z.array(event).min(2).max(20), evidenceSummary: z.string().trim().max(2000).nullable().optional() }).strict(),
]);
function responseError(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}
function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") return `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(",")}}`;
  return JSON.stringify(value);
}

export async function GET(request: Request) {
  const resolved = await resolveSupervisorAdjustmentScope();
  if (!resolved.ok) return resolved.response;
  const { supabase, companyId, branches } = resolved;
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => !["branchId", "employeeId", "search", "page", "pageSize"].includes(key))) return responseError("invalid_query", "La consulta no es válida.", 400);
  const branchId = params.get("branchId");
  const employeeId = params.get("employeeId");
  const search = (params.get("search") ?? "").trim().replace(/[^\p{L}\p{N} .'-]/gu, "").slice(0, 80);
  const page = Number(params.get("page") ?? 1);
  const pageSize = Number(params.get("pageSize") ?? 30);
  if ((branchId && !uuid.safeParse(branchId).success) || (employeeId && !uuid.safeParse(employeeId).success)
    || !Number.isInteger(page) || page < 1 || page > 101 || !Number.isInteger(pageSize) || pageSize < 1 || pageSize > 50) {
    return responseError("invalid_filter", "Revisa los filtros de sucursal y empleado.", 400);
  }
  if (branchId && !branches.some((branch) => branch.id === branchId)) return responseError("branch_forbidden", "La sucursal no está dentro de tu alcance autorizado.", 403);
  const branchIds = branchId ? [branchId] : branches.map((branch) => branch.id);
  let statusItems: unknown[] = [];
  let total = 0;
  if (branchIds.length) {
    const { data, error } = await supabase.rpc("list_supervisor_attendance_adjustments", {
      p_company_id: companyId, p_branch_ids: branchIds, p_employee_id: employeeId || null, p_limit: pageSize, p_offset: (page - 1) * pageSize,
    });
    if (error) return responseError(error.code === "42501" ? "adjustment_scope_forbidden" : "adjustment_list_failed", "No fue posible consultar los estados de corrección autorizados.", error.code === "42501" ? 403 : 503);
    const result = data as { items?: unknown; total?: unknown } | null;
    statusItems = Array.isArray(result?.items) ? result.items : [];
    total = Number.isInteger(result?.total) ? Number(result?.total) : 0;
  }
  const base = { branches, items: statusItems, pagination: { page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)) } };
  if (!branchId) return Response.json(base, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });

  let employeeQuery = supabase.from("employees").select("id,employee_number,first_name,last_name,branch_id", { count: "exact" })
    .eq("company_id", companyId).eq("branch_id", branchId).eq("active", true).order("employee_number").range((page - 1) * pageSize, page * pageSize - 1);
  if (search) employeeQuery = employeeQuery.or(`employee_number.ilike.%${search}%,first_name.ilike.%${search}%,last_name.ilike.%${search}%`);
  const { data: employees, error: employeeError, count: employeeCount } = await employeeQuery;
  if (employeeError) return responseError("employee_list_failed", "No fue posible consultar los empleados de la sucursal.", 503);
  const result: Record<string, unknown> = { ...base, employees: employees ?? [], employeePagination: { page, pageSize, total: employeeCount ?? 0, pages: Math.max(1, Math.ceil((employeeCount ?? 0) / pageSize)) }, sessions: [] };
  if (!employeeId) return Response.json(result, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
  const employee = employees?.find((item) => item.id === employeeId);
  if (!employee) return responseError("employee_forbidden", "El empleado no está activo o no pertenece a la sucursal autorizada.", 404);

  const { data: totals, error: totalsError } = await supabase.from("attendance_session_totals")
    .select("session_id,local_work_date,timezone,status,started_at,ended_at,scheduled_minutes,presence_minutes,all_break_minutes,non_work_break_minutes,effective_work_minutes,schedule_delta_minutes,has_incomplete_breaks,pending_review,applied_resolution_id,effective_events,effective_breaks,origin_kind")
    .eq("company_id", companyId).eq("branch_id", branchId).eq("employee_id", employeeId).order("local_work_date", { ascending: false }).limit(100);
  if (totalsError) return responseError("session_list_failed", "No fue posible consultar las jornadas autorizadas.", 503);
  const sessionIds = (totals ?? []).map((item) => item.session_id);
  const [events, breaks] = sessionIds.length ? await Promise.all([
    supabase.from("attendance_events").select("session_id,event_type,occurred_at,sequence_no").eq("company_id", companyId).in("session_id", sessionIds).order("sequence_no").limit(2000),
    supabase.from("attendance_breaks").select("session_id,started_at,ended_at,counts_as_work,is_incomplete").eq("company_id", companyId).in("session_id", sessionIds).order("started_at").limit(1000),
  ]) : [{ data: [], error: null }, { data: [], error: null }];
  if (events.error || breaks.error) return responseError("session_evidence_unavailable", "No fue posible cargar la evidencia de las jornadas autorizadas.", 503);
  result.sessions = (totals ?? []).map((session) => ({
    ...session,
    events: (events.data ?? []).filter((item) => item.session_id === session.session_id),
    breaks: (breaks.data ?? []).filter((item) => item.session_id === session.session_id),
  }));
  return Response.json(result, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return responseError("origin_forbidden", "Origen no autorizado.", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return responseError("invalid_request", "La solicitud no es válida.", 400);
  const body = await readBoundedJson(request, 32_768);
  if (!body.ok) return responseError("invalid_request", "La solicitud supera el tamaño permitido o no es JSON válido.", 400);
  const parsed = createSchema.safeParse(body.value);
  if (!parsed.success) return responseError("invalid_request", "Incluye una jornada o fecha, motivo y secuencia de movimientos válidos.", 400);
  const requestData = parsed.data;
  const resolved = await resolveSupervisorAdjustmentScope();
  if (!resolved.ok) return resolved.response;
  const { supabase, userId, companyId, branches } = resolved;

  if (requestData.sourceKind === "no_original_session") {
    if (!branches.some((branch) => branch.id === requestData.branchId)) return responseError("branch_forbidden", "La sucursal no está dentro de tu alcance autorizado.", 403);
    const { data, error } = await supabase.rpc("create_unrecorded_attendance_correction", {
      p_company_id: companyId, p_employee_id: requestData.employeeId, p_branch_id: requestData.branchId, p_work_date: requestData.workDate,
      p_reason: requestData.reason, p_proposed_events: requestData.proposedEvents, p_evidence_summary: requestData.evidenceSummary ?? null, p_request_id: requestData.requestId,
    });
    if (error?.code === "42501") return responseError("adjustment_scope_forbidden", "El empleado, fecha o sucursal están fuera de tu alcance autorizado.", 403);
    if (error?.message === "correction_proposal_no_effective_changes") return responseError("adjustment_no_effective_change", "La propuesta no cambia los movimientos de la jornada vigente.", 409);
    if (["23505", "23P01", "23514", "40001"].includes(error?.code ?? "")) return responseError("adjustment_conflict", "La jornada tiene evidencia, una solicitud pendiente o un conflicto que debe revisarse.", 409);
    if (error?.code === "22023") return responseError("invalid_adjustment", "La secuencia, fecha u horario propuestos no son válidos.", 400);
    if (error || !data || typeof data !== "object") return responseError("adjustment_create_failed", "No fue posible registrar la propuesta.", 503);
    const item = data as Record<string, unknown>;
    return Response.json({ item, correctionApplied: false, originalEvidence: "none" }, { status: item.duplicate === true ? 200 : 201, headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
  }

  const { data: session, error: sessionError } = await supabase.from("attendance_sessions").select("id,branch_id")
    .eq("company_id", companyId).eq("id", requestData.sessionId).maybeSingle();
  if (sessionError) return responseError("session_lookup_failed", "No fue posible validar la jornada.", 503);
  if (!session || !branches.some((branch) => branch.id === session.branch_id)) return responseError("session_forbidden", "La jornada no está dentro de tu alcance autorizado.", 404);
  const existing = await supabase.from("attendance_adjustments").select("id,session_id,reason,proposed_events,status,proposal_version,proposal_hash,proposer_party")
    .eq("company_id", companyId).eq("requested_by", userId).eq("client_request_id", requestData.requestId).maybeSingle();
  if (existing.error) return responseError("adjustment_lookup_failed", "No fue posible validar una solicitud anterior.", 503);
  const same = existing.data && existing.data.session_id === requestData.sessionId && existing.data.reason === requestData.reason
    && stableJson(existing.data.proposed_events) === stableJson(requestData.proposedEvents);
  if (existing.data && !same) return responseError("request_id_reused", "El identificador ya se utilizó con otra propuesta.", 409);
  if (same) return Response.json({ item: existing.data, duplicate: true, correctionApplied: false }, { headers: { "Cache-Control": "no-store, private" } });

  const { data, error } = await supabase.from("attendance_adjustments").insert({
    company_id: companyId, session_id: requestData.sessionId, requested_by: userId, reason: requestData.reason,
    proposed_events: requestData.proposedEvents, client_request_id: requestData.requestId,
  }).select("id,session_id,status,impact_classification,impact_reasons,impact_rules_version,evidence_captured_at,created_at,proposal_version,proposal_hash,proposer_party").single();
  if (error?.code === "42501") return responseError("adjustment_scope_forbidden", "La jornada está fuera de tu alcance o el permiso se revocó.", 403);
  if (error?.message === "correction_proposal_no_effective_changes") return responseError("adjustment_no_effective_change", "La propuesta no cambia los movimientos de la jornada vigente.", 409);
  if (["23505", "40001", "23514"].includes(error?.code ?? "")) return responseError("adjustment_conflict", "La jornada ya tiene una solicitud o un conflicto que debe revisarse.", 409);
  if (error?.code === "22023") return responseError("invalid_adjustment", "El motivo o los movimientos no cumplen las reglas de corrección.", 400);
  if (error || !data) return responseError("adjustment_create_failed", "No fue posible registrar la propuesta.", 503);
  return Response.json({ item: data, correctionApplied: false }, { status: 201, headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

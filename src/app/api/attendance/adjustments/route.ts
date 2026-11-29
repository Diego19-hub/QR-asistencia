import { z } from "zod";

import { apiError, checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { isCalendarDate } from "@/lib/attendance/history-period";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

export const runtime = "nodejs";

const uuid = z.string().uuid();
const statuses = ["pending", "approved", "rejected", "voided"] as const;
const impacts = ["favorable", "neutral", "perjudicial", "indeterminada"] as const;
const createSchema = z.object({
  sessionId: uuid,
  reason: z.string().trim().min(5).max(2000),
  proposedEvents: z.array(z.unknown()).max(512),
}).strict();

function fail(code: string, message: string, status: number) {
  return apiError(code, message, status);
}

export async function GET(request: Request) {
  const scoped = await resolveAdminScope(request);
  if (!scoped.ok) return scopeError(scoped);
  const { scope } = scoped;
  const permission = await checkAdminCompanyPermission(scope, "attendance.read");
  const permissionFailure = permissionCheckError(permission, "No tienes permiso para consultar solicitudes de corrección.");
  if (permissionFailure) return permissionFailure;

  const params = new URL(request.url).searchParams;
  const allowed = new Set(["companyId", "branchId", "employeeId", "from", "to", "impact", "status", "page", "pageSize", "adjustmentId"]);
  if ([...params.keys()].some((key) => !allowed.has(key))) return fail("invalid_adjustment_query", "Los filtros no son válidos.", 400);
  const branchId = params.get("branchId") || null;
  const employeeId = params.get("employeeId") || null;
  const from = params.get("from") || null;
  const to = params.get("to") || null;
  const status = params.get("status") || "all";
  const impact = params.get("impact") || "all";
  const adjustmentId = params.get("adjustmentId") || null;
  const page = Number(params.get("page") ?? 1);
  const pageSize = Math.min(50, Number(params.get("pageSize") ?? 20));
  if ((branchId && !uuid.safeParse(branchId).success) || (employeeId && !uuid.safeParse(employeeId).success)
    || (adjustmentId && !uuid.safeParse(adjustmentId).success)
    || (from && !isCalendarDate(from)) || (to && !isCalendarDate(to)) || (from && to && from > to)
    || !Number.isInteger(page) || page < 1 || page > 1000 || !Number.isInteger(pageSize) || pageSize < 1
    || (status !== "all" && !statuses.includes(status as typeof statuses[number]))
    || (impact !== "all" && !impacts.includes(impact as typeof impacts[number]))) {
    return fail("invalid_adjustment_filter", "Revisa los filtros de solicitudes.", 400);
  }

  let sessionIds: string[] | null = null;
  if (branchId || employeeId || from || to) {
    let sessionsQuery = scope.supabase.from("attendance_sessions").select("id")
      .eq("company_id", scope.company.companyId).order("local_work_date", { ascending: false }).limit(5001);
    if (branchId) sessionsQuery = sessionsQuery.eq("branch_id", branchId);
    if (employeeId) sessionsQuery = sessionsQuery.eq("employee_id", employeeId);
    if (from) sessionsQuery = sessionsQuery.gte("local_work_date", from);
    if (to) sessionsQuery = sessionsQuery.lte("local_work_date", to);
    const { data: sessions, error } = await sessionsQuery;
    if (error) return fail("adjustment_filter_failed", "No fue posible aplicar los filtros de historial.", 503);
    if ((sessions ?? []).length > 5000) return Response.json({ status: "resource_limit", items: [], error: { code: "adjustment_filter_resource_limit", message: "Reduce el intervalo para consultar estas solicitudes." } }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
    sessionIds = (sessions ?? []).map((row) => row.id);
    if (!sessionIds.length) return Response.json({ items: [], page, pageSize, total: 0, pages: 0 }, { headers: { "Cache-Control": "no-store, private" } });
  }

  let rowsQuery = scope.supabase.from("attendance_adjustments")
    .select("id,company_id,session_id,employee_id,reviewed_at,review_note,status,impact_classification,impact_reasons,impact_rules_version,created_at", { count: "exact" })
    .eq("company_id", scope.company.companyId).order("created_at", { ascending: false }).order("id", { ascending: false });
  if (status !== "all") rowsQuery = rowsQuery.eq("status", status);
  if (impact !== "all") rowsQuery = rowsQuery.eq("impact_classification", impact);
  if (adjustmentId) rowsQuery = rowsQuery.eq("id", adjustmentId);
  if (sessionIds) rowsQuery = rowsQuery.in("session_id", sessionIds);
  const start = (page - 1) * pageSize;
  const { data: rows, error: rowsError, count } = await rowsQuery.range(start, start + pageSize - 1);
  if (rowsError) return fail("adjustment_list_failed", "No fue posible cargar las solicitudes autorizadas.", 503);
  const currentRows = rows ?? [];
  const ids = [...new Set(currentRows.map((row) => row.session_id))];
  const employeeIds = [...new Set(currentRows.map((row) => row.employee_id))];
  const [sessionsResult, employeesResult, details] = await Promise.all([
    ids.length ? scope.supabase.from("attendance_sessions").select("id,branch_id,local_work_date,timezone").eq("company_id", scope.company.companyId).in("id", ids) : Promise.resolve({ data: [], error: null }),
    employeeIds.length ? scope.supabase.from("employees").select("id,employee_number,first_name,last_name").eq("company_id", scope.company.companyId).in("id", employeeIds) : Promise.resolve({ data: [], error: null }),
    Promise.all(currentRows.map(async (row) => {
      const { data } = await scope.supabase.rpc("get_attendance_dispute", { p_adjustment_id: row.id });
      return [row.id, data] as const;
    })),
  ]);
  if (sessionsResult.error || employeesResult.error) return fail("adjustment_details_failed", "No fue posible cargar evidencia autorizada.", 503);
  const sessionById = new Map((sessionsResult.data ?? []).map((row) => [row.id, row]));
  const employeeById = new Map((employeesResult.data ?? []).map((row) => [row.id, row]));
  const safeDetails = new Map(details);
  const items = currentRows.flatMap((row) => {
    const session = sessionById.get(row.session_id);
    const employee = employeeById.get(row.employee_id);
    if (!session || !employee) return [];
    return [{
      id: row.id,
      session_id: row.session_id,
      status: row.status,
      impact_classification: row.impact_classification,
      impact_reasons: row.impact_reasons,
      impact_rules_version: row.impact_rules_version,
      created_at: row.created_at,
      reviewed_at: row.reviewed_at,
      review_note: row.review_note,
      employee: { id: employee.id, number: employee.employee_number, name: `${employee.first_name} ${employee.last_name}` },
      session,
      detail: safeDetails.get(row.id) ?? null,
    }];
  });
  const total = count ?? items.length;
  return Response.json({ items, page, pageSize, total, pages: Math.ceil(total / pageSize) }, { headers: { "Cache-Control": "no-store, private" } });
}

export async function POST(request: Request) {
  const scoped = await resolveAdminScope(request);
  if (!scoped.ok) return scopeError(scoped);
  const { scope } = scoped;
  const permission = await checkAdminCompanyPermission(scope, "attendance.adjust");
  const permissionFailure = permissionCheckError(permission, "No tienes permiso para solicitar ajustes de asistencia.");
  if (permissionFailure) return permissionFailure;
  if (!isAllowedRequestOrigin(request)) return fail("origin_forbidden", "No fue posible validar el origen.", 403);
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json") return fail("invalid_adjustment_request", "La solicitud no es válida.", 400);
  const body = await readBoundedJson(request, 32_768);
  if (!body.ok) return fail("invalid_adjustment_request", "La solicitud supera el tamaño permitido o no es JSON válido.", 400);
  const parsed = createSchema.safeParse(body.value);
  if (!parsed.success) return fail("invalid_adjustment_request", "Incluye jornada, motivo y propuesta válidos.", 400);
  const { data, error } = await scope.supabase.from("attendance_adjustments").insert({
    company_id: scope.company.companyId,
    session_id: parsed.data.sessionId,
    requested_by: scope.user.id,
    reason: parsed.data.reason,
    proposed_events: parsed.data.proposedEvents,
  }).select("id,status,impact_classification,impact_reasons,impact_rules_version,evidence_captured_at,created_at").single();
  if (error?.code === "42501") return fail("adjustment_scope_forbidden", "La jornada está fuera de tu alcance autorizado.", 403);
  if (error?.code === "22023") return fail("invalid_adjustment_request", "El motivo o la propuesta no cumplen las reglas de corrección.", 400);
  if (error || !data) return fail("adjustment_create_failed", "No fue posible registrar la solicitud.", 503);
  return Response.json({ item: data, correctionApplied: false }, { status: 201, headers: { "Cache-Control": "no-store, private" } });
}

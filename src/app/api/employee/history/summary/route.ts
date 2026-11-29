import { z } from "zod";

import { dateInTimeZone } from "@/lib/datetime";
import { isAttendanceHistoryPeriod, isCalendarDate, type AttendanceHistoryPeriod } from "@/lib/attendance/history-period";
import { resolveOwnHistoryScope } from "@/lib/employee/own-history-scope";

const groupings = ["day", "week", "month", "year"] as const;
const statuses = ["all", "open", "closed", "incomplete", "unscheduled", "incidents"] as const;
const dateSchema = z.string().refine(isCalendarDate);

export async function GET(request: Request) {
  const scope = await resolveOwnHistoryScope();
  if (!scope.ok) return scope.response;
  const params = new URL(request.url).searchParams;
  const periodParam = params.get("period") ?? "historical";
  const period = periodParam as AttendanceHistoryPeriod;
  const groupBy = params.get("groupBy") ?? "month";
  const status = params.get("status") ?? "all";
  if (!isAttendanceHistoryPeriod(periodParam)) return error("invalid_attendance_period", "El periodo no es válido.", 400);
  if (!groupings.includes(groupBy as typeof groupings[number])) return error("invalid_attendance_grouping", "La agrupación temporal no es válida.", 400);
  if (!statuses.includes(status as typeof statuses[number])) return error("invalid_attendance_status", "El estado no es válido.", 400);
  const to = params.get("to") || dateInTimeZone(new Date(), scope.timezone);
  const requestedFrom = params.get("from") || null;
  if (!dateSchema.safeParse(to).success || (requestedFrom && !dateSchema.safeParse(requestedFrom).success)) return error("invalid_attendance_range", "El periodo contiene fechas no válidas.", 400);
  let from = requestedFrom;
  if (!from) {
    const { data, error: firstDateError } = await scope.supabase.rpc("attendance_history_first_date", {
      p_company_id: scope.companyId, p_branch_id: null, p_employee_id: scope.employeeId, p_employee_status: "active",
    });
    if (firstDateError) return error("attendance_summary_scope_failed", "No fue posible determinar la cobertura histórica.", 503);
    from = typeof data === "string" && data <= to ? data : to;
  }
  if (from > to) return error("invalid_attendance_range", "El inicio debe ser anterior al final.", 400);
  const { data, error: summaryError } = await scope.supabase.rpc("my_attendance_history_summary", {
    p_company_id: scope.companyId, p_from: from, p_to: to, p_group_by: groupBy, p_status: status,
  });
  if (summaryError) {
    if (summaryError.code === "57014" || summaryError.code === "54000") return Response.json({ status: "resource_limit", error: { code: "attendance_summary_resource_limit", message: "La consulta excede el límite de recursos; no se muestran cifras parciales." } }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
    return error("attendance_summary_failed", "No fue posible calcular tu resumen histórico.", 503);
  }
  const summary = data as { status?: string } | null;
  if (summary?.status === "resource_limit") return Response.json({ ...summary, error: { code: "attendance_summary_resource_limit", message: "El historial supera el límite de consulta; no se muestran cifras parciales." } }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
  return Response.json({ ...summary, filters: { period, from, to, groupBy, status, authorizedOvertimeIncluded: true } }, { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } });
}

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private" } });
}

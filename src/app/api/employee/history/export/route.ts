import { NextResponse } from "next/server";
import { isAttendanceHistoryPeriod, isCalendarDate } from "@/lib/attendance/history-period";
import { resolveOwnHistoryScope } from "@/lib/employee/own-history-scope";
import { createReportPdf, createReportWorkbook } from "@/lib/reports/export-files";
import { reportFromSnapshot, type AttendanceExportSnapshot } from "@/lib/reports/snapshot";
import { dateInTimeZone } from "@/lib/datetime";

export const runtime = "nodejs";
const fail = (code: string, message: string, status: number) => NextResponse.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private" } });

export async function GET(request: Request) {
  const scope = await resolveOwnHistoryScope();
  if (!scope.ok) return scope.response;
  const params = new URL(request.url).searchParams;
  const format = params.get("format");
  const period = params.get("period") ?? "historical";
  const status = params.get("status") ?? "all";
  if (format !== "pdf" && format !== "xlsx") return fail("invalid_format", "Elige PDF o Excel.", 400);
  if (!isAttendanceHistoryPeriod(period) || !["all", "open", "closed", "incomplete", "unscheduled", "incidents"].includes(status)) return fail("invalid_filters", "Los filtros no son válidos.", 400);
  const to = params.get("to") || dateInTimeZone(new Date(), scope.timezone);
  const requestedFrom = params.get("from") || null;
  if (!isCalendarDate(to) || (requestedFrom !== null && !isCalendarDate(requestedFrom))) return fail("invalid_range", "El periodo no contiene fechas válidas.", 400);
  if (requestedFrom && requestedFrom > to) return fail("invalid_range", "La fecha inicial debe preceder a la final.", 400);
  const { data, error } = await scope.supabase.rpc("attendance_export_snapshot", {
    p_company_id: scope.companyId, p_from: requestedFrom, p_to: to, p_branch_id: null,
    p_employee_id: null, p_employee_status: "active", p_status: status, p_own: true,
  });
  if (error) return fail(error.code === "42501" ? "export_forbidden" : "export_snapshot_failed", "No fue posible crear una instantánea de tu historial.", error.code === "42501" ? 403 : 503);
  const snapshot = data as AttendanceExportSnapshot;
  if (snapshot.status !== "complete") return fail("export_resource_limit", snapshot.message ?? "El alcance supera los límites; reduce el periodo. No se generó un archivo parcial.", 413);
  const from = snapshot.coverage?.from ?? requestedFrom ?? to;
  const rows = reportFromSnapshot(snapshot);
  const generatedAt = new Date(snapshot.generated_at ?? Date.now());
  const reportFilters = [`Periodo (${period}): ${from} a ${to}`, "Empleado: mi historial autorizado", `Estado: ${status}`, "Una instantánea PostgreSQL para jornadas, movimientos y métricas"];
  const companyName = "Mi historial laboral";
  const file = format === "pdf"
    ? await createReportPdf(companyName, generatedAt, reportFilters, rows, snapshot)
    : await createReportWorkbook(companyName, generatedAt, reportFilters, rows, snapshot);
  const contentType = format === "pdf" ? "application/pdf" : "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
  return new Response(new Uint8Array(file), { headers: { "Content-Type": contentType, "Content-Disposition": `attachment; filename="mi-historial.${format}"`, "Cache-Control": "no-store, private", Vary: "Cookie" } });
}

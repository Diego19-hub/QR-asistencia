import { resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { classifyCompanyPermissionCheck } from "@/lib/access/user-management";
import { createReportPdf, createReportWorkbook } from "@/lib/reports/export-files";
import { acquireDistributedExportLease } from "@/lib/reports/export-lease";
import { reportFromSnapshot, type AttendanceExportSnapshot } from "@/lib/reports/snapshot";

export const runtime = "nodejs";

function safeFilePart(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "empresa"; }
function apiError(code: string, message: string, status: number, headers: HeadersInit = {}) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function handleExport(request: Request) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  if (format !== "xlsx" && format !== "pdf") return apiError("invalid_format", "Elige Excel o PDF.", 400);

  const admin = await resolveAdminScope(request);
  if (!admin.ok) return scopeError(admin);
  const overtimePermissionResult = await admin.scope.supabase.rpc("current_user_has_company_permission", {
    p_company_id: admin.scope.company.companyId,
    p_permission: "overtime.manage",
  });
  const overtimePermission = classifyCompanyPermissionCheck(overtimePermissionResult.data, overtimePermissionResult.error);
  if (!overtimePermission.allowed && overtimePermission.reason === "unavailable") return apiError("overtime_permission_unavailable", "No fue posible validar el permiso para consultar horas extra autorizadas.", 503);
  const authorizedOvertimeIncluded = overtimePermission.allowed;

  // Claim the cross-instance, cross-company slot before quota accounting or any
  // report query. A concurrency rejection therefore does not consume quota.
  const claim = await acquireDistributedExportLease(admin.scope.supabase, admin.scope.company.companyId).catch(() => null);
  if (!claim) return apiError("export_concurrency_unavailable", "No fue posible validar la disponibilidad de exportación.", 503);
  if (!claim.acquired) {
    if ("error" in claim) {
      if (claim.error?.code === "42501") return apiError("export_forbidden", "No tienes permiso para exportar reportes de esta empresa.", 403);
      return apiError("export_concurrency_unavailable", "No fue posible validar la disponibilidad de exportación.", 503);
    }
    return apiError("export_concurrency_limited", "Ya se está generando otro reporte. Intenta nuevamente cuando termine.", 429, { "Retry-After": String(claim.retryAfterSeconds) });
  }

  const lease = claim.lease;
  let responseOwnsLease = false;
  try {
    const { data: quota, error: quotaError } = await admin.scope.supabase.rpc("consume_report_export_quota", {
      p_company_id: admin.scope.company.companyId,
    });
    if (quotaError) {
      if (quotaError.code === "42501") return apiError("export_forbidden", "No tienes permiso para exportar reportes de esta empresa.", 403);
      return apiError("export_quota_unavailable", "No fue posible validar el límite de exportaciones.", 503);
    }
    const quotaRow = Array.isArray(quota) ? quota[0] : quota;
    if (!quotaRow) return apiError("export_quota_unavailable", "No fue posible validar el límite de exportaciones.", 503);
    if (!quotaRow.allowed) return apiError("export_rate_limited", "Se alcanzó el límite de 10 exportaciones en 5 minutos. Intenta nuevamente más tarde.", 429, { "Retry-After": String(quotaRow.retry_after_seconds) });

    const from = url.searchParams.get("from") ?? "";
    const to = url.searchParams.get("to") ?? "";
    const branchId = url.searchParams.get("branchId") || null;
    const employeeId = url.searchParams.get("employeeId") || null;
    const employeeStatus = url.searchParams.get("employeeStatus") ?? "all";
    const status = url.searchParams.get("status") ?? "all";
    const period = url.searchParams.get("period") ?? "custom";
    if ((from && (!calendarDate(from) || from > to)) || (period !== "historical" && !from) || !calendarDate(to)
      || !["daily", "weekly", "monthly", "yearly", "historical", "custom"].includes(period)
      || !["all", "active", "inactive"].includes(employeeStatus)
      || !["all", "open", "closed", "incomplete", "unscheduled", "incidents"].includes(status)
      || (branchId !== null && !/^[0-9a-f-]{36}$/i.test(branchId)) || (employeeId !== null && !/^[0-9a-f-]{36}$/i.test(employeeId))) {
      return apiError("invalid_report_filters", "Los filtros del reporte no son válidos.", 400);
    }
    const { data: rawSnapshot, error: snapshotError } = await admin.scope.supabase.rpc("attendance_export_snapshot", {
      p_company_id: admin.scope.company.companyId, p_from: from || null, p_to: to, p_branch_id: branchId,
      p_employee_id: employeeId, p_employee_status: employeeStatus, p_status: status, p_own: false,
    });
    if (snapshotError) {
      if (snapshotError.code === "42501") return apiError("export_forbidden", "No tienes permiso para exportar este alcance.", 403);
      return apiError("export_snapshot_failed", "No fue posible crear la instantánea autorizada del reporte.", 503);
    }
    const snapshot = rawSnapshot as AttendanceExportSnapshot;
    if (snapshot.status !== "complete") return apiError("report_too_large", snapshot.message ?? "El alcance supera los límites; reduce periodo o filtros. No se generó un archivo parcial.", 413);
    const exportSnapshot = authorizedOvertimeIncluded ? snapshot : withoutAuthorizedOvertime(snapshot);
    const coverageFrom = exportSnapshot.coverage?.from ?? (from || to);
    const rows = reportFromSnapshot(exportSnapshot, authorizedOvertimeIncluded);
    const generatedAt = new Date(exportSnapshot.generated_at ?? Date.now());
    const filters = [`Periodo (${period}): ${coverageFrom} a ${to}`, branchId ? `Sucursal: ${branchId}` : "Todas las sucursales", employeeId ? `Empleado: ${employeeId}` : `Todos los empleados (${employeeStatus})`, `Estado: ${status}`, "Cálculos y movimientos capturados en una instantánea PostgreSQL"];
    const file = format === "xlsx"
      ? await createReportWorkbook(admin.scope.company.companyName, generatedAt, filters, rows, exportSnapshot, authorizedOvertimeIncluded)
      : await createReportPdf(admin.scope.company.companyName, generatedAt, filters, rows, exportSnapshot, authorizedOvertimeIncluded);

    // If the lease expired or renewal failed while generating, do not serve a
    // file whose generation no longer owns the global slot.
    if (!await lease.renew()) return apiError("export_lease_lost", "La generación perdió su permiso. Intenta nuevamente.", 503);

    const contentType = format === "xlsx"
      ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
      : "application/pdf";
    const response = new Response(lease.createResponseBody(file), { headers: {
      "Content-Type": contentType,
      "Content-Disposition": `attachment; filename="reporte-${safeFilePart(admin.scope.company.companyName)}.${format}"`,
      "Cache-Control": "no-store, private",
    } });
    responseOwnsLease = true;
    return response;
  } catch {
    return apiError("export_generation_failed", "No fue posible generar el reporte. Intenta nuevamente.", 500);
  } finally {
    if (!responseOwnsLease) await lease.release();
  }
}

function withoutAuthorizedOvertime(snapshot: AttendanceExportSnapshot): AttendanceExportSnapshot {
  const summary = snapshot.summary ?? {};
  const metrics = (summary.metrics ?? {}) as Record<string, unknown>;
  const unavailable = (summary.unavailable_indicators ?? {}) as Record<string, unknown>;
  const scrubSeries = (value: unknown) => {
    if (!value || typeof value !== "object") return value;
    const series = value as { items?: Array<Record<string, unknown>> };
    return { ...series, items: series.items?.map((item) => ({ ...item, authorized_overtime_minutes: null })) };
  };
  return {
    ...snapshot,
    approved_overtime: [],
    summary: {
      ...summary,
      metrics: { ...metrics, authorized_overtime_minutes: null },
      unavailable_indicators: { ...unavailable, authorized_overtime_minutes: "Requiere el permiso overtime.manage." },
      series: scrubSeries(summary.series),
      labor_series: scrubSeries(summary.labor_series),
    },
  };
}

export async function GET(request: Request) {
  const startedAt = performance.now();
  const requestId = globalThis.crypto.randomUUID();
  const requestedFormat = new URL(request.url).searchParams.get("format");
  let status = 500;

  try {
    const response = await handleExport(request);
    status = response.status;
    return response;
  } catch {
    return apiError("export_generation_failed", "No fue posible generar el reporte. Intenta nuevamente.", 500);
  } finally {
    // Deliberately omit URLs, query filters, tenant/user IDs, cookies, and report data.
    console.info(JSON.stringify({
      event: "report_export_request",
      requestId,
      format: requestedFormat === "xlsx" || requestedFormat === "pdf" ? requestedFormat : "invalid",
      status,
      handlerDurationMs: Math.round(performance.now() - startedAt),
      rssBytes: process.memoryUsage().rss,
    }));
  }
}

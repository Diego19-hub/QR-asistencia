import { resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { classifyCompanyPermissionCheck } from "@/lib/access/user-management";
import { createReportPdf, createReportWorkbook } from "@/lib/reports/export-files";
import { acquireDistributedExportLease } from "@/lib/reports/export-lease";
import { reportFromSnapshot, type AttendanceExportSnapshot } from "@/lib/reports/snapshot";
import { loadOwnerDirectAcknowledgementStatuses } from "@/lib/attendance/owner-direct-acknowledgement";
import { loadReportLaborWeeks, weekStartForDate } from "@/lib/reports/labor-weeks";
import { loadEmployeeAttendanceDossier, type EmployeeAttendanceDossier } from "@/lib/reports/employee-dossier";

export const runtime = "nodejs";

function safeFilePart(value: string) { return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-zA-Z0-9_-]+/g, "-").replace(/^-|-$/g, "").slice(0, 48) || "empresa"; }
function apiError(code: string, message: string, status: number, headers: HeadersInit = {}) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store", ...headers } });
}
function logExportFailure(stage: string, error: unknown, requestId: string, requestedFormat: string | null, durationMs?: number) {
  const candidate = error && typeof error === "object" ? error as { name?: unknown; code?: unknown } : {};
  const errorName = typeof candidate.name === "string" && /^[A-Za-z][A-Za-z0-9]{0,39}$/.test(candidate.name) ? candidate.name : "UnknownError";
  const errorCode = typeof candidate.code === "string" && /^[A-Za-z0-9_-]{1,20}$/.test(candidate.code) ? candidate.code : undefined;
  const format = requestedFormat === "xlsx" || requestedFormat === "pdf" || requestedFormat === "json" ? requestedFormat : "invalid";
  console.error(JSON.stringify({ event: "report_export_failure", requestId, format, stage, errorName,
    ...(errorCode ? { errorCode } : {}), ...(durationMs !== undefined ? { durationMs } : {}) }));
}
function calendarDate(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
}

async function handleExport(request: Request, requestId: string) {
  const url = new URL(request.url);
  const format = url.searchParams.get("format");
  if (format !== "xlsx" && format !== "pdf" && format !== "json") return apiError("invalid_format", "Elige Excel, PDF o expediente estructurado.", 400);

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
  let stage = "quota";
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
    const includeDossier = format === "json" || url.searchParams.get("dossier") === "true";
    if ((from && (!calendarDate(from) || from > to)) || (period !== "historical" && !from) || !calendarDate(to)
      || !["daily", "weekly", "monthly", "yearly", "historical", "custom"].includes(period)
      || !["all", "active", "inactive"].includes(employeeStatus)
      || !["all", "open", "closed", "incomplete", "unscheduled", "incidents"].includes(status)
      || (branchId !== null && !/^[0-9a-f-]{36}$/i.test(branchId)) || (employeeId !== null && !/^[0-9a-f-]{36}$/i.test(employeeId))
      || (includeDossier && !employeeId)) {
      return apiError("invalid_report_filters", "Los filtros del reporte no son válidos.", 400);
    }
    stage = "snapshot";
    const snapshotStartedAt = performance.now();
    const { data: rawSnapshot, error: snapshotError } = await admin.scope.supabase.rpc("attendance_export_snapshot", {
      p_company_id: admin.scope.company.companyId, p_from: from || null, p_to: to, p_branch_id: branchId,
      p_employee_id: employeeId, p_employee_status: employeeStatus, p_status: status, p_own: false,
    });
    if (snapshotError) {
      // RPC errors take an early return, so the outer catch cannot identify this
      // stage. Log only the sanitized PostgREST/SQL code and duration; never the
      // error message, filters, tenant identifiers, or snapshot contents.
      logExportFailure("snapshot_rpc", snapshotError, requestId, format,
        Math.round(performance.now() - snapshotStartedAt));
      if (snapshotError.code === "42501") return apiError("export_forbidden", "No tienes permiso para exportar este alcance.", 403);
      return apiError("export_snapshot_failed", "No fue posible crear la instantánea autorizada del reporte.", 503);
    }
    const snapshot = rawSnapshot as AttendanceExportSnapshot;
    if (snapshot.status !== "complete") return apiError("report_too_large", snapshot.message ?? "El alcance supera los límites; reduce periodo o filtros. No se generó un archivo parcial.", 413);
    const exportSnapshot = authorizedOvertimeIncluded ? snapshot : withoutAuthorizedOvertime(snapshot);
    const coverageFrom = exportSnapshot.coverage?.from ?? (from || to);
    stage = "report_rows";
    const rows = format === "json" ? [] : reportFromSnapshot(exportSnapshot, authorizedOvertimeIncluded);
    stage = "attendance_permission";
    const attendancePermissionResult = await admin.scope.supabase.rpc("current_user_has_company_permission", {
      p_company_id: admin.scope.company.companyId, p_permission: "attendance.read",
    });
    const attendancePermission = classifyCompanyPermissionCheck(attendancePermissionResult.data, attendancePermissionResult.error);
    if (!attendancePermission.allowed && attendancePermission.reason === "unavailable") return apiError("attendance_permission_unavailable", "No fue posible validar el acceso a los detalles laborales.", 503);
    const attendanceStatusAvailable = attendancePermission.allowed;
    if (includeDossier && !attendanceStatusAvailable) return apiError("dossier_forbidden", "No tienes permiso para consultar el expediente laboral detallado.", 403);
    const employeeNames = new Map((exportSnapshot.sessions ?? []).map(({ employee }) => [employee.id, employee.name]));
    let laborWeeks: Awaited<ReturnType<typeof loadReportLaborWeeks>>["rows"] = [];
    if (attendanceStatusAvailable) {
      const directSessionIds = rows.filter((row) => row.originKind === "owner_direct").map((row) => row.sessionId);
      const sourcePairs = format === "json"
        ? (exportSnapshot.sessions ?? []).map(({ session, employee }) => ({ employeeId: employee.id, workDate: String(session.local_work_date ?? "") }))
        : rows.map((row) => ({ employeeId: row.employeeId, workDate: row.workDate }));
      const employeeWeekPairs = [...new Map(sourcePairs.map(({ employeeId, workDate }) => ({ employeeId, weekStart: weekStartForDate(workDate) }))
        .map((pair) => [`${pair.employeeId}:${pair.weekStart}`, pair])).values()];
      stage = "report_supplemental_data";
      if (format === "json") {
        const laborResult = await loadReportLaborWeeks(admin.scope.supabase, admin.scope.company.companyId,
          employeeNames, employeeWeekPairs, authorizedOvertimeIncluded);
        if (laborResult.error) return apiError("labor_week_report_unavailable", "No fue posible consultar la clasificación laboral semanal vigente.", 503);
        laborWeeks = laborResult.rows;
      } else {
        const [acknowledgementResult, laborResult] = await Promise.all([
          loadOwnerDirectAcknowledgementStatuses(admin.scope.supabase, admin.scope.company.companyId, directSessionIds),
          loadReportLaborWeeks(admin.scope.supabase, admin.scope.company.companyId, employeeNames,
            employeeWeekPairs, authorizedOvertimeIncluded),
        ]);
        if (acknowledgementResult.error || directSessionIds.some((id) => !acknowledgementResult.statuses.has(id))) return apiError("attendance_acknowledgements_unavailable", "No fue posible verificar la conformidad vigente de los registros directos.", 503);
        for (const row of rows) {
          if (row.originKind !== "owner_direct") continue;
          row.employeeAcknowledgementStatus = acknowledgementResult.statuses.get(row.sessionId) ?? null;
          row.employeeAcknowledgementAvailable = true;
        }
        if (laborResult.error) return apiError("labor_week_report_unavailable", "No fue posible consultar la clasificación laboral semanal vigente.", 503);
        laborWeeks = laborResult.rows;
      }
    } else {
      for (const row of rows) if (row.originKind === "owner_direct") row.employeeAcknowledgementAvailable = false;
    }
    const generatedAt = new Date(exportSnapshot.generated_at ?? Date.now());
    const filters = [`Periodo (${period}): ${coverageFrom} a ${to}`, branchId ? `Sucursal: ${branchId}` : "Todas las sucursales", employeeId ? `Empleado: ${employeeId}` : `Todos los empleados (${employeeStatus})`, `Estado: ${status}`, "Cálculos y movimientos capturados en una instantánea PostgreSQL"];
    let dossier: EmployeeAttendanceDossier | undefined;
    if (includeDossier) {
      stage = "dossier_permissions";
      const [auditPermissionResult, companyReadResult, correctionReviewResult] = await Promise.all([
        admin.scope.supabase.rpc("current_user_has_company_permission", { p_company_id: admin.scope.company.companyId, p_permission: "company.manage" }),
        admin.scope.supabase.rpc("current_user_has_company_permission", { p_company_id: admin.scope.company.companyId, p_permission: "company.read" }),
        admin.scope.supabase.rpc("current_user_has_company_permission", { p_company_id: admin.scope.company.companyId, p_permission: "attendance.review_adjustments" }),
      ]);
      const auditPermission = classifyCompanyPermissionCheck(auditPermissionResult.data, auditPermissionResult.error);
      const companyReadPermission = classifyCompanyPermissionCheck(companyReadResult.data, companyReadResult.error);
      const correctionReviewPermission = classifyCompanyPermissionCheck(correctionReviewResult.data, correctionReviewResult.error);
      if (!auditPermission.allowed && auditPermission.reason === "unavailable") return apiError("audit_permission_unavailable", "No fue posible validar el acceso a la bitácora de captura.", 503);
      if ((!companyReadPermission.allowed && companyReadPermission.reason === "unavailable")
        || (!correctionReviewPermission.allowed && correctionReviewPermission.reason === "unavailable")) return apiError("correction_history_permission_unavailable", "No fue posible validar el acceso al historial de correcciones.", 503);
      if (!companyReadPermission.allowed && !correctionReviewPermission.allowed) return apiError("correction_history_forbidden", "No tienes permiso para consultar el historial completo de correcciones de este empleado.", 403);
      stage = "dossier_sources";
      dossier = await loadEmployeeAttendanceDossier({
        supabase: admin.scope.supabase,
        company: { id: admin.scope.company.companyId, name: admin.scope.company.companyName },
        employeeId: employeeId!, period: { from: coverageFrom, to }, snapshot: exportSnapshot,
        laborIndicators: { rows: laborWeeks, available: attendanceStatusAvailable, authorizedOvertimeAvailable: authorizedOvertimeIncluded },
        canReadAuditLog: auditPermission.allowed,
        canReadAuthorizedOvertime: authorizedOvertimeIncluded,
      });
    }
    stage = "dossier_serialization";
    const dossierBody = dossier ? JSON.stringify(dossier) : null;
    if (dossierBody && Buffer.byteLength(dossierBody, "utf8") > 20 * 1024 * 1024) return apiError("dossier_too_large", "El expediente supera el límite de descarga; reduce el periodo.", 413);
    if (format === "json" && dossier) {
      if (!await lease.renew()) return apiError("export_lease_lost", "La generación perdió su permiso. Intenta nuevamente.", 503);
      const response = new Response(dossierBody, { headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Disposition": `attachment; filename="expediente-${safeFilePart(dossier.employee.name)}-${coverageFrom}-${to}.json"`,
        "Cache-Control": "no-store, private",
      } });
      responseOwnsLease = true;
      return response;
    }
    stage = format === "xlsx" ? "xlsx_generation" : "pdf_generation";
    const file = format === "xlsx"
      ? await createReportWorkbook(admin.scope.company.companyName, generatedAt, filters, rows, exportSnapshot, authorizedOvertimeIncluded, laborWeeks, attendanceStatusAvailable, dossier)
      : await createReportPdf(admin.scope.company.companyName, generatedAt, filters, rows, exportSnapshot, authorizedOvertimeIncluded, laborWeeks, attendanceStatusAvailable, dossier);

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
  } catch (error) {
    logExportFailure(stage, error, requestId, format);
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
    const response = await handleExport(request, requestId);
    status = response.status;
    return response;
  } catch (error) {
    logExportFailure("export_setup", error, requestId, requestedFormat);
    return apiError("export_generation_failed", "No fue posible generar el reporte. Intenta nuevamente.", 500);
  } finally {
    // Deliberately omit URLs, query filters, tenant/user IDs, cookies, and report data.
    console.info(JSON.stringify({
      event: "report_export_request",
      requestId,
      format: requestedFormat === "xlsx" || requestedFormat === "pdf" || requestedFormat === "json" ? requestedFormat : "invalid",
      status,
      handlerDurationMs: Math.round(performance.now() - startedAt),
      rssBytes: process.memoryUsage().rss,
    }));
  }
}

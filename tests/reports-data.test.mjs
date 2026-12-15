import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { fetchAllCursorPages } from "../src/lib/reports/pagination.ts";
import { buildReportExportParams, canExportReport, getExportFailureMessage, getReportView, reportFiltersMatch } from "../src/lib/reports/request-state.ts";
import { loadReportLaborWeeks, reportLaborWeek, weekStartForDate } from "../src/lib/reports/labor-weeks.ts";
import { laborClassificationStatusLabel, laborWeeksUnavailableLabel, possibleLaborIssueLabel, reportErrorMessage, workdayClassificationLabel } from "../src/lib/reports/presentation.ts";

const dataSource = await readFile(new URL("../src/lib/reports/data.ts", import.meta.url), "utf8");
const pagination = await readFile(new URL("../src/lib/reports/pagination.ts", import.meta.url), "utf8");
const dashboard = await readFile(new URL("../src/components/reports/reports-dashboard.tsx", import.meta.url), "utf8");
const overtimeDashboard = await readFile(new URL("../src/components/attendance/overtime-management.tsx", import.meta.url), "utf8");
const exportRoute = await readFile(new URL("../src/app/api/reports/export/route.ts", import.meta.url), "utf8");
const laborRetryRoute = await readFile(new URL("../src/app/api/reports/labor-weeks/route.ts", import.meta.url), "utf8");
const snapshotMigration = await readFile(new URL("../supabase/migrations/20261128200000_attendance_export_snapshot.sql", import.meta.url), "utf8");
const correctionSnapshotMigration = await readFile(new URL("../supabase/migrations/20261206001000_attendance_correction_agreement_projection.sql", import.meta.url), "utf8");
const unrecordedSnapshotMigration = await readFile(new URL("../supabase/migrations/20261206170139_attendance_correction_unrecorded_days.sql", import.meta.url), "utf8");
const snapshotMapper = await readFile(new URL("../src/lib/reports/snapshot.ts", import.meta.url), "utf8");
const laborWeeksSource = await readFile(new URL("../src/lib/reports/labor-weeks.ts", import.meta.url), "utf8");
const attendanceManagement = await readFile(new URL("../src/components/attendance/attendance-management.tsx", import.meta.url), "utf8");
const employeePortal = await readFile(new URL("../src/components/employee/employee-portal.tsx", import.meta.url), "utf8");
const employeeAdjustments = await readFile(new URL("../src/components/employee/employee-adjustments.tsx", import.meta.url), "utf8");
const visibleRefresh = await readFile(new URL("../src/lib/attendance/use-visible-refresh.ts", import.meta.url), "utf8");

const reportFilters = { from: "2026-10-01", to: "2026-10-31", branchId: "", employeeId: "", status: "all" };

test("failed or stale report requests never expose rows from a previous query", () => {
  const oldData = { rows: [{ sessionId: "old" }], truncated: false };
  const staleState = { key: "old-filters", status: "success", data: oldData };
  assert.deepEqual(getReportView(staleState, "new-filters"), { data: null, error: "", loading: true });

  const failedState = { key: "new-filters", status: "error", message: "Query failed" };
  assert.deepEqual(getReportView(failedState, "new-filters"), { data: null, error: "Query failed", loading: false });
  assert.equal(canExportReport(failedState, "new-filters", true), false);
});

test("exports require a successful current result, matching visible filters, and a complete report", () => {
  const success = { key: "query-key", status: "success", data: { truncated: false } };
  assert.equal(reportFiltersMatch(reportFilters, { ...reportFilters }), true);
  assert.equal(reportFiltersMatch(reportFilters, { ...reportFilters, employeeId: "employee-2" }), false);
  assert.equal(canExportReport(success, "query-key", true), true);
  assert.equal(canExportReport(success, "different-query", true), false);
  assert.equal(canExportReport(success, "query-key", false), false);
  assert.equal(canExportReport({ ...success, data: { truncated: true } }, "query-key", true), false);
  assert.match(dashboard, /disabled=\{exporting \|\| !exportEnabled\}/);
});

test("disabled JSON dossier export explains its employee selection requirement accessibly", () => {
  assert.match(dashboard, /id="dossier-json-help"[\s\S]*?selecciona un empleado[\s\S]*?pulsa «Consultar»/i);
  assert.match(dashboard, /aria-describedby=\{!applied\.employeeId \? "dossier-json-help" : undefined\}/);
  assert.match(dashboard, /disabled=\{exporting \|\| !exportEnabled \|\| !applied\.employeeId\}/);
});

test("weekly classification codes are translated only at presentation time", () => {
  assert.equal(laborClassificationStatusLabel("incomplete_week"), "Semana incompleta");
  assert.equal(laborClassificationStatusLabel("unrecognized_code"), "Estado de cálculo no identificado");
  assert.equal(workdayClassificationLabel("nocturna"), "Nocturna");
  assert.equal(workdayClassificationLabel("unrecognized_code"), "Clasificación no disponible");
  assert.match(possibleLaborIssueLabel("article_66_daily_four_hour_limit"), /límite diario/);
  assert.equal(laborWeeksUnavailableLabel("query"), "La clasificación laboral semanal no está disponible temporalmente. Los datos ordinarios del reporte sí están disponibles.");
  assert.match(reportErrorMessage("labor_week_report_unavailable", "fallback"), /clasificación laboral semanal/i);
  assert.match(overtimeDashboard, /laborClassificationStatusLabel\(item\.legalClassificationStatus\)/);
  assert.match(overtimeDashboard, /possibleLaborIssueLabel\(flag\)/);
  assert.doesNotMatch(overtimeDashboard, /legalClassificationStatus\.replaceAll\("_", " "\)/);
});

test("weekly classification failure preserves ordinary report and dossier export remains fail-closed", () => {
  assert.match(dataSource, /if \(laborResult\.error\) \{\s*laborWeeksAvailable = false;/);
  assert.doesNotMatch(dataSource, /if \(laborResult\.error\) return fail\(503, "labor_week_report_unavailable"/);
  assert.match(exportRoute, /if \(includeDossier\) return apiError\("labor_week_report_unavailable"/);
  assert.match(exportRoute, /laborWeeksAvailable = false;/);
  assert.match(dashboard, /fetch\(`\/api\/reports\/labor-weeks\?/);
  assert.match(dashboard, /setRequestState\(\(current\) => current\?\.key === requestKey/);
  assert.match(dashboard, /Reintentar clasificación semanal/);
  assert.match(laborRetryRoute, /resolveAdminScope\(request\)/);
  assert.match(laborRetryRoute, /p_permission: permission/);
  assert.match(laborRetryRoute, /eq\("company_id", scope\.company\.companyId\)/);
  assert.doesNotMatch(laborRetryRoute, /params\.get\("companyId"\)/);
});

test("ordinary employee exports preserve every filter and exclude the electronic dossier by default", () => {
  const filters = new URLSearchParams({ companyId: "company", from: "2026-12-01", to: "2026-12-14", branchId: "branch", employeeId: "employee", status: "closed", page: "3", pageSize: "50" });
  for (const format of ["pdf", "xlsx"]) {
    const params = buildReportExportParams(filters, format);
    assert.equal(params.get("format"), format);
    assert.equal(params.get("all"), "true");
    assert.equal(params.has("page"), false);
    assert.equal(params.has("pageSize"), false);
    for (const key of ["companyId", "from", "to", "branchId", "employeeId", "status"]) assert.equal(params.get(key), filters.get(key));
    assert.equal(params.has("dossier"), false);
  }
  assert.equal(buildReportExportParams(filters, "pdf", true).get("dossier"), "true");
  assert.equal(buildReportExportParams(new URLSearchParams({ format: "pdf" }), "xlsx", true).has("dossier"), false);
  assert.equal(buildReportExportParams(new URLSearchParams({ employeeId: "" }), "pdf", true).has("dossier"), false);
  const json = buildReportExportParams(filters, "json");
  assert.equal(json.get("employeeId"), "employee");
  assert.equal(json.has("dossier"), false); // JSON is an expediente by contract.
});

test("PDF and Excel expose an explicit opt-in for the full electronic dossier", () => {
  assert.match(dashboard, /const \[includeDossierInFile, setIncludeDossierInFile\] = useState\(false\)/);
  assert.match(dashboard, /Incluir expediente electrónico en PDF y Excel/);
  assert.match(dashboard, /buildReportExportParams\(params, format,[\s\S]*?includeDossierInFile\)/);
  assert.match(dashboard, /setIncludeDossierInFile\(false\)/);
});

test("JSON dossier avoids ordinary row mapping and acknowledgement reads while retaining authorized weekly indicators", () => {
  assert.match(exportRoute, /const rows = format === "json" \? \[\] : reportFromSnapshot\(exportSnapshot, authorizedOvertimeIncluded\)/);
  assert.match(exportRoute, /const sourcePairs = format === "json"[\s\S]*?session\.local_work_date/);
  assert.match(exportRoute, /if \(format === "json"\) \{[\s\S]*?loadReportLaborWeeks[\s\S]*?\} else \{[\s\S]*?loadOwnerDirectAcknowledgementStatuses/);
  assert.match(exportRoute, /if \(includeDossier && !attendanceStatusAvailable\)/);
  assert.match(exportRoute, /format === "json" \|\| url\.searchParams\.get\("dossier"\) === "true"/);
});

test("cursor pagination returns every employee beyond 1,000 rows and verifies the final count", async () => {
  const rows = Array.from({ length: 1_207 }, (_, index) => ({ id: String(index + 1).padStart(4, "0"), employee_number: `emp-${index + 1}` }));
  const requests = [];
  const result = await fetchAllCursorPages(async (request) => {
    requests.push(request);
    if (request.countOnly) return { data: null, count: rows.length, error: null };
    const matches = request.afterId ? rows.filter((row) => row.id > request.afterId) : rows;
    return { data: matches.slice(0, request.pageSize), count: request.afterId ? null : rows.length, error: null };
  }, 500);

  assert.equal(result.error, null);
  assert.equal(result.data.length, 1_207);
  assert.equal(new Set(result.data.map((row) => row.id)).size, 1_207);
  assert.equal(requests.filter((request) => !request.countOnly).length, 3);
  assert.equal(requests.at(-1).countOnly, true);
  assert.doesNotMatch(dataSource, /\.limit\(1000\)/);
  assert.match(dataSource, /from\("employees"\)[\s\S]*?fetchAllCursorPages|fetchAllCursorPages\([\s\S]*?from\("employees"\)/);
});

test("detail pagination fails closed on truncated pages, duplicate IDs, or changed counts", async () => {
  const truncated = await fetchAllCursorPages(async ({ afterId, countOnly }) => {
    if (countOnly) return { data: null, count: 1_100, error: null };
    if (afterId) return { data: [], count: null, error: null };
    return { data: Array.from({ length: 500 }, (_, index) => ({ id: String(index + 1).padStart(4, "0") })), count: 1_100, error: null };
  }, 500);
  assert.ok(truncated.error instanceof Error);
  assert.equal(truncated.data.length, 0);

  const changedCount = await fetchAllCursorPages(async ({ countOnly }) => {
    if (countOnly) return { data: null, count: 3, error: null };
    return { data: [{ id: "0001" }, { id: "0002" }], count: 2, error: null };
  }, 500);
  assert.ok(changedCount.error instanceof Error);
  assert.equal(changedCount.data.length, 0);

  const duplicateIds = await fetchAllCursorPages(async ({ countOnly }) => countOnly
    ? { data: null, count: 2, error: null }
    : { data: [{ id: "0001" }, { id: "0001" }], count: 2, error: null }, 500);
  assert.ok(duplicateIds.error instanceof Error);
  assert.equal(duplicateIds.data.length, 0);

  assert.match(dataSource, /fetchBatched\(scope, "attendance_breaks"/);
  assert.match(dataSource, /fetchBatched\(scope, "attendance_events"/);
  assert.match(dataSource, /fetchBatched\(scope, "overtime_authorizations"/);
  assert.match(dataSource, /\.order\("id", \{ ascending: true \}\)\.range\(0, pageSize - 1\)/);
  assert.match(pagination, /La paginación terminó antes del conteo esperado/);
});

test("the table explains that sorting applies only to the current page", () => {
  assert.match(dashboard, /El ordenamiento se aplica únicamente a la página actual\./);
  assert.match(dashboard, /const rows = \[\.\.\.\(data\?\.rows \?\? \[\]\)\]/);
});

test("export errors handle JSON and empty or malformed server responses", () => {
  assert.equal(getExportFailureMessage('{"error":{"message":"PDF unavailable"}}', 500), "PDF unavailable");
  assert.equal(getExportFailureMessage("", 500), "No fue posible generar el archivo (HTTP 500).");
  assert.equal(getExportFailureMessage("not-json", 503), "No fue posible generar el archivo (HTTP 503).");
});

test("oversized exports fail closed before allocating partial files", () => {
  assert.match(exportRoute, /snapshot\.status !== "complete"/);
  assert.match(exportRoute, /apiError\("report_too_large"[\s\S]*?, 413/);
  assert.ok(exportRoute.indexOf("snapshot.status !== \"complete\"") < exportRoute.indexOf("await createReportWorkbook"));
  assert.ok(exportRoute.indexOf("snapshot.status !== \"complete\"") < exportRoute.indexOf("await createReportPdf"));
});

test("authorized snapshot failures retain a sanitized RPC code and stage for diagnosis", () => {
  const snapshotCall = exportRoute.indexOf('rpc("attendance_export_snapshot"');
  const failureBranch = exportRoute.indexOf('if (snapshotError)', snapshotCall);
  const returnedMessage = exportRoute.indexOf("No fue posible crear la instantánea autorizada del reporte.", failureBranch);
  assert.ok(snapshotCall >= 0 && failureBranch > snapshotCall && returnedMessage > failureBranch);
  const diagnosticBranch = exportRoute.slice(failureBranch, returnedMessage);
  assert.match(diagnosticBranch, /logExportFailure\("snapshot_rpc", snapshotError, requestId, format,[\s\S]*?Math\.round\(performance\.now\(\) - snapshotStartedAt\), snapshotError\.code\)/);
  assert.doesNotMatch(diagnosticBranch, /snapshotError\.(message|details|hint)|snapshotError\.stack/);
  assert.match(exportRoute, /function safeDiagnosticCode\(value: unknown\)/);
  assert.match(exportRoute, /logExportFailure[\s\S]*?safeDiagnosticCode\(knownErrorCode \?\? candidate\.code\)/);
  assert.doesNotMatch(exportRoute, /console\.(error|info)\([\s\S]{0,500}(?:snapshotError\.message|snapshotError\.details|snapshotError\.hint)/);
});

test("authorized snapshot schema retains invoker permissions and wraps the applied correction projection", () => {
  assert.match(snapshotMigration, /create or replace function public\.attendance_export_snapshot\([\s\S]*?\) returns jsonb\s+language plpgsql stable security invoker set search_path = ''/);
  assert.match(snapshotMigration, /private\.has_company_permission\(p_company_id,'reports\.read'\)/);
  assert.match(snapshotMigration, /private\.has_company_permission\(p_company_id,'attendance\.read'\)/);
  assert.match(snapshotMigration, /employee outside export scope/);
  assert.match(snapshotMigration, /branch outside export scope/);
  assert.match(snapshotMigration, /revoke all on function public\.attendance_export_snapshot\(uuid,date,date,uuid,uuid,text,text,boolean\) from public,anon,service_role/);
  assert.match(snapshotMigration, /grant execute on function public\.attendance_export_snapshot\(uuid,date,date,uuid,uuid,text,text,boolean\) to authenticated/);
  assert.match(correctionSnapshotMigration, /rename to attendance_export_snapshot_qr0654_base/);
  assert.match(unrecordedSnapshotMigration, /result:=public\.attendance_export_snapshot_qr0654_base\(p_company_id,p_from,p_to,p_branch_id,p_employee_id,p_employee_status,p_status,p_own\)/);
  assert.match(unrecordedSnapshotMigration, /security invoker set search_path = ''/);
  assert.match(unrecordedSnapshotMigration, /grant execute on function public\.attendance_export_snapshot\(uuid,date,date,uuid,uuid,text,text,boolean\) to authenticated/);
  assert.match(exportRoute, /p_permission:\s*"attendance\.read"/);
});

test("report acknowledgements and labor weeks are fetched concurrently after the same authorized totals", () => {
  const reportSupplement = dataSource.slice(dataSource.indexOf("if (attendanceStatusAvailable) {", dataSource.indexOf("const directSessionIds")), dataSource.indexOf("const [breakResult"));
  assert.match(reportSupplement, /const \[acknowledgementResult, laborResult\] = await Promise\.all\(/);
  assert.match(reportSupplement, /loadOwnerDirectAcknowledgementStatuses\(scope\.supabase, scope\.company\.companyId, directSessionIds\)/);
  assert.match(reportSupplement, /loadReportLaborWeeks\(scope\.supabase, scope\.company\.companyId/);
  assert.match(exportRoute, /const \[acknowledgementResult, laborResult\] = await Promise\.all\(/);
  assert.match(exportRoute, /stage = "labor_week_query"/);
});

test("report access distinguishes unavailable authorized overtime from zero and avoids querying restricted rows", () => {
  assert.match(dataSource, /p_permission:\s*"overtime\.manage"/);
  assert.match(dataSource, /authorizedOvertimeIncluded\s*\?\s*fetchBatched\(scope, "overtime_authorizations"/);
  assert.match(dataSource, /approvedOvertimeMinutes:\s*authorizedOvertimeIncluded\s*\?/);
  assert.match(exportRoute, /function withoutAuthorizedOvertime/);
  assert.match(exportRoute, /approved_overtime:\s*\[\]/);
  assert.match(dashboard, /summary\?\.approvedOvertimeMinutes === null \? "No disponible"/);
  assert.match(dashboard, /approved:\s*summary\?\.approvedOvertimeMinutes/);
  assert.match(snapshotMapper, /authorizedOvertimeIncluded \? \(overtime\.get\(sessionId\)/);
});

test("weekly report mapping preserves legal unknowns, authorized zero, and week boundaries", () => {
  const week = reportLaborWeek({ employee_id: "e1", week_start: "2026-12-07", week_end: "2026-12-13", timezone: null,
    effective_work_minutes: 0, scheduled_minutes: null, schedule_excess_minutes: null, daily_overtime_minutes: null,
    weekly_overtime_minutes: null, legal_overtime_minutes: null, authorized_overtime_minutes: 0,
    daily_workday_classifications: [], possible_noncompliance_flags: null, classification_status: "insufficient_schedule_evidence" }, "Persona");
  assert.equal(week.effectiveWorkMinutes, 0);
  assert.equal(week.authorizedOvertimeMinutes, 0);
  for (const key of ["scheduledMinutes", "scheduleExcessMinutes", "dailyOvertimeMinutes", "weeklyOvertimeMinutes", "legalOvertimeMinutes"]) assert.equal(week[key], null);
  assert.equal(weekStartForDate("2026-12-13"), "2026-12-07");
  assert.equal(weekStartForDate("2026-12-14"), "2026-12-14");
  assert.match(laborWeeksSource, /attendance_labor_week_totals/);
  assert.match(laborWeeksSource, /authorizedOvertimeIncluded \? ",authorized_overtime_minutes" : ""/);
  assert.match(laborWeeksSource, /Weekly labor report is missing a selected employee week/);
  assert.match(dataSource, /employeeAcknowledgementStatus/);
  assert.match(dataSource, /originKind: total\.origin_kind[\s\S]*?"owner_direct"/);
  assert.doesNotMatch(dataSource, /employeeAcknowledgementStatus[^\n]*\?\?\s*0/);
  assert.match(exportRoute, /loadReportLaborWeeks/);
  assert.match(dashboard, /Clasificación laboral semanal/);
  assert.match(dashboard, /Pendiente de la persona empleada/);
});

test("weekly export queries overlap with a bounded fan-out and preserve company, employee, and week scope", async () => {
  const pairs = [
    { employeeId: "employee-1", weekStart: "2026-12-07" },
    { employeeId: "employee-2", weekStart: "2026-12-07" },
    { employeeId: "employee-1", weekStart: "2026-12-14" },
    { employeeId: "employee-2", weekStart: "2026-12-21" },
    { employeeId: "employee-3", weekStart: "2026-12-28" },
  ];
  const names = new Map([["employee-1", "Persona 1"], ["employee-2", "Persona 2"], ["employee-3", "Persona 3"]]);
  const queryCalls = [];
  let active = 0;
  let maxActive = 0;
  const client = {
    from(table) {
      const filters = {};
      const query = {
        select(columns) { queryCalls.push({ table, columns }); return this; },
        eq(key, value) { filters[key] = value; return this; },
        in(key, values) { filters[key] = values; return this; },
        order() { return this; },
        then(resolve, reject) {
          active += 1;
          maxActive = Math.max(maxActive, active);
          return new Promise((done) => setTimeout(() => {
            active -= 1;
            done({ data: (filters.employee_id ?? []).map((employeeId) => ({ employee_id: employeeId, week_start: filters.week_start,
              week_end: "2026-12-13", timezone: "America/Mexico_City", effective_work_minutes: 480,
              scheduled_minutes: 480, schedule_excess_minutes: 0, daily_overtime_minutes: 0, weekly_overtime_minutes: 0,
              legal_overtime_minutes: 0, daily_workday_classifications: ["diurna"], possible_noncompliance_flags: [], classification_status: "complete" })), error: null });
          }, 15)).then(resolve, reject);
        },
      };
      return query;
    },
  };

  const result = await loadReportLaborWeeks(client, "company-authorized", names, pairs, false);
  assert.equal(result.error, null);
  assert.equal(result.rows.length, pairs.length);
  assert.equal(new Set(result.rows.map((row) => `${row.employeeId}:${row.weekStart}`)).size, pairs.length);
  assert.deepEqual(result.rows.map((row) => `${row.employeeId}:${row.weekStart}`), pairs.map((pair) => `${pair.employeeId}:${pair.weekStart}`));
  assert.ok(maxActive > 1, "independent weeks are fetched concurrently");
  assert.ok(maxActive <= 4, "parallel database requests stay within the fixed bound");
  assert.equal(queryCalls.length, 4, "one query per unique week, not one query per employee-week pair");
  assert.equal(result.metrics.queryCount, 4, "weekly classifier exposes query count for structured diagnostics");
  assert.ok(result.metrics.databaseDurationMs >= result.metrics.maxQueryDurationMs);
  assert.ok(result.metrics.maxQueryDurationMs >= 10);
  assert.ok(result.metrics.wallDurationMs >= result.metrics.maxQueryDurationMs);
  assert.equal(result.metrics.peakQueryConcurrency, maxActive);
  assert.equal(result.metrics.errorCode, null);
  assert.ok(queryCalls.every(({ table, columns }) => table === "attendance_labor_week_totals" && !columns.includes("authorized_overtime_minutes")));
});

test("weekly classification returns a sanitized database error code and measured query duration", async () => {
  const client = {
    from() {
      const query = {
        select() { return this; },
        eq() { return this; },
        in() { return this; },
        order() { return this; },
        then(resolve) { setTimeout(() => resolve({ data: null, error: { code: "57014", message: "synthetic private query detail" } }), 12); },
      };
      return query;
    },
  };
  const result = await loadReportLaborWeeks(client, "company-synthetic", new Map([["employee-synthetic", "Private Name"]]),
    [{ employeeId: "employee-synthetic", weekStart: "2026-12-07" }]);
  assert.ok(result.error instanceof Error);
  assert.equal(result.metrics.queryCount, 1);
  assert.equal(result.metrics.errorCode, "57014");
  assert.ok(result.metrics.databaseDurationMs >= 10);
  assert.ok(result.metrics.wallDurationMs >= result.metrics.maxQueryDurationMs);
  assert.equal(JSON.stringify(result.metrics).includes("synthetic private query detail"), false);
  assert.equal(JSON.stringify(result.metrics).includes("Private Name"), false);
});

test("Owner and Employee refresh current attendance projections while visible and on focus", () => {
  assert.match(visibleRefresh, /setInterval\(refreshWhenVisible, ATTENDANCE_REFRESH_INTERVAL_MS\)/);
  assert.match(visibleRefresh, /addEventListener\("visibilitychange"/);
  assert.match(attendanceManagement, /useVisibleRefresh\(refreshAppliedProjection\)/);
  assert.match(attendanceManagement, /onApplied=\{refreshAppliedProjection\}/);
  assert.match(employeePortal, /useVisibleRefresh\(\(\) => \{\s*void load\(page, undefined, true\);\s*if \(tab === "horas-extra"\) setOvertimeRefreshKey\(\(value\) => value \+ 1\);\s*\}/);
  assert.match(employeePortal, /onApplied=\{\(\) => \{ void load\(page, undefined, true\); \}\}/);
  assert.match(employeeAdjustments, /if \(result\.applied === true\) onApplied\?\.\(\)/);
});

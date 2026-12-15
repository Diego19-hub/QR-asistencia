import type { SupabaseClient } from "@supabase/supabase-js";

export type ReportLaborWeek = {
  employeeId: string;
  employeeName: string;
  weekStart: string;
  weekEnd: string;
  timezone: string | null;
  effectiveWorkMinutes: number | null;
  scheduledMinutes: number | null;
  scheduleExcessMinutes: number | null;
  dailyOvertimeMinutes: number | null;
  weeklyOvertimeMinutes: number | null;
  legalOvertimeMinutes: number | null;
  authorizedOvertimeMinutes: number | null;
  dailyWorkdayClassifications: string[];
  possibleNoncomplianceFlags: string[] | null;
  classificationStatus: string;
};

export function weekStartForDate(value: string) {
  const date = new Date(`${value}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7));
  return date.toISOString().slice(0, 10);
}

type RawLaborWeek = Record<string, unknown> & { employee_id: string; week_start: string; week_end: string };
const QUERY_CONCURRENCY = 4;
type LaborWeekQueryMetrics = { queryCount: number; wallDurationMs: number; databaseDurationMs: number; maxQueryDurationMs: number; peakQueryConcurrency: number; errorCode: string | null };

function safeErrorCode(error: unknown) {
  const code = error && typeof error === "object" && "code" in error ? (error as { code?: unknown }).code : null;
  if (typeof code !== "string") return null;
  if (/^(?:[A-Z0-9]{5}|PGRST[0-9]{3})$/.test(code)) return code;
  return code.length <= 48 && /^[a-z][a-z0-9]*(?:_[a-z0-9]+){1,5}$/.test(code) ? code : null;
}

export function reportLaborWeek(row: RawLaborWeek, employeeName: string): ReportLaborWeek {
  return {
    employeeId: row.employee_id,
    employeeName,
    weekStart: row.week_start,
    weekEnd: row.week_end,
    timezone: stringOrNull(row.timezone),
    effectiveWorkMinutes: numberOrNull(row.effective_work_minutes),
    scheduledMinutes: numberOrNull(row.scheduled_minutes),
    scheduleExcessMinutes: numberOrNull(row.schedule_excess_minutes),
    dailyOvertimeMinutes: numberOrNull(row.daily_overtime_minutes),
    weeklyOvertimeMinutes: numberOrNull(row.weekly_overtime_minutes),
    legalOvertimeMinutes: numberOrNull(row.legal_overtime_minutes),
    authorizedOvertimeMinutes: numberOrNull(row.authorized_overtime_minutes),
    dailyWorkdayClassifications: Array.isArray(row.daily_workday_classifications)
      ? row.daily_workday_classifications.filter((value): value is string => typeof value === "string") : [],
    possibleNoncomplianceFlags: Array.isArray(row.possible_noncompliance_flags)
      ? row.possible_noncompliance_flags.filter((value): value is string => typeof value === "string") : null,
    classificationStatus: typeof row.classification_status === "string" ? row.classification_status : "classification_unavailable",
  };
}

export async function loadReportLaborWeeks(
  supabase: SupabaseClient,
  companyId: string,
  employeeNames: ReadonlyMap<string, string>,
  employeeWeekPairs: readonly { employeeId: string; weekStart: string }[],
  authorizedOvertimeIncluded = true,
) {
  const employeesByWeek = new Map<string, Set<string>>();
  const requestedPairs = new Set<string>();
  for (const pair of employeeWeekPairs) {
    if (!employeeNames.has(pair.employeeId)) continue;
    requestedPairs.add(`${pair.employeeId}:${pair.weekStart}`);
    const employees = employeesByWeek.get(pair.weekStart) ?? new Set<string>();
    employees.add(pair.employeeId);
    employeesByWeek.set(pair.weekStart, employees);
  }
  const rows: RawLaborWeek[] = [];
  const metrics: LaborWeekQueryMetrics = { queryCount: 0, wallDurationMs: 0, databaseDurationMs: 0, maxQueryDurationMs: 0, peakQueryConcurrency: 0, errorCode: null };
  const columns = "employee_id,week_start,week_end,timezone,effective_work_minutes,scheduled_minutes,schedule_excess_minutes,daily_overtime_minutes,weekly_overtime_minutes,legal_overtime_minutes,daily_workday_classifications,possible_noncompliance_flags,classification_status"
    + (authorizedOvertimeIncluded ? ",authorized_overtime_minutes" : "");
  const queries = [...employeesByWeek].flatMap(([weekStart, employeeSet]) => {
    const employeeIds = [...employeeSet];
    const chunks: { weekStart: string; employeeIds: string[] }[] = [];
    for (let offset = 0; offset < employeeIds.length; offset += 200) {
      chunks.push({ weekStart, employeeIds: employeeIds.slice(offset, offset + 200) });
    }
    return chunks;
  });
  let nextQuery = 0;
  let queryError: Error | null = null;
  let activeQueries = 0;
  const loadStartedAt = performance.now();
  const workers = Array.from({ length: Math.min(QUERY_CONCURRENCY, queries.length) }, async () => {
    while (nextQuery < queries.length && !queryError) {
      const query = queries[nextQuery++];
      const { weekStart, employeeIds } = query;
      const queryStartedAt = performance.now();
      activeQueries += 1;
      metrics.peakQueryConcurrency = Math.max(metrics.peakQueryConcurrency, activeQueries);
      let data: unknown[] | null;
      let error: unknown;
      try {
        const result = await supabase.from("attendance_labor_week_totals")
          .select(columns)
          .eq("company_id", companyId).in("employee_id", employeeIds)
          .eq("week_start", weekStart)
          .order("employee_id", { ascending: true });
        data = result.data as unknown[] | null;
        error = result.error;
      } catch (caught) {
        error = caught;
        data = null;
      } finally {
        activeQueries -= 1;
        const queryDurationMs = Math.round(performance.now() - queryStartedAt);
        metrics.queryCount += 1;
        metrics.databaseDurationMs += queryDurationMs;
        metrics.maxQueryDurationMs = Math.max(metrics.maxQueryDurationMs, queryDurationMs);
      }
      if (error) {
        queryError = error instanceof Error ? error : new Error("Weekly labor query failed.");
        metrics.errorCode = safeErrorCode(error);
        return;
      }
      const page = (data ?? []) as unknown as RawLaborWeek[];
      if (page.length > employeeIds.length || page.some((row) => row.week_start !== weekStart || !employeeIds.includes(row.employee_id))) {
        queryError = new Error("Weekly labor report returned duplicate or out-of-scope rows.");
        metrics.errorCode = "labor_rows_out_of_scope";
        return;
      }
      rows.push(...page);
      if (rows.length > 5_001) {
        queryError = new Error("Weekly labor report exceeds its bounded result size.");
        metrics.errorCode = "labor_report_too_large";
        return;
      }
    }
  });
  await Promise.all(workers);
  metrics.wallDurationMs = Math.round(performance.now() - loadStartedAt);
  if (queryError) return { rows: [], error: queryError, metrics };
  const pairOrder = new Map([...requestedPairs].map((pair, index) => [pair, index]));
  rows.sort((left, right) => (pairOrder.get(`${left.employee_id}:${left.week_start}`) ?? 0)
    - (pairOrder.get(`${right.employee_id}:${right.week_start}`) ?? 0));
  const mapped = rows.flatMap((row) => {
    const employeeName = employeeNames.get(row.employee_id);
    if (!employeeName) return [];
    const mappedRow = reportLaborWeek(row, employeeName);
    return [mappedRow];
  });
  const returnedPairs = new Set(mapped.map((row) => `${row.employeeId}:${row.weekStart}`));
  if (returnedPairs.size !== mapped.length || [...requestedPairs].some((pair) => !returnedPairs.has(pair))) {
    return { rows: [], error: new Error("Weekly labor report is missing a selected employee week."), metrics: { ...metrics, errorCode: "labor_week_missing" } };
  }
  return { rows: mapped, error: null, metrics };
}

function numberOrNull(value: unknown) {
  if (value === null || value === undefined || typeof value === "string" && value.trim() === "") return null;
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function stringOrNull(value: unknown) { return typeof value === "string" && value.length ? value : null; }

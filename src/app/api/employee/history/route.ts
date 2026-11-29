import { z } from "zod";

import { decodeAttendanceHistoryCursor, encodeAttendanceHistoryCursor } from "@/lib/attendance/history-cursor";
import { isAttendanceHistoryPeriod, isCalendarDate, type AttendanceHistoryPeriod } from "@/lib/attendance/history-period";
import { dateInTimeZone } from "@/lib/datetime";
import { resolveOwnHistoryScope } from "@/lib/employee/own-history-scope";

const dateSchema = z.string().refine(isCalendarDate);
const pageSizeDefault = 50;
const pageSizeMax = 100;
const detailBatchSize = 500;
const maxDetailRows = 5000;
const statuses = ["all", "open", "closed", "incomplete", "unscheduled", "incidents"] as const;

export async function GET(request: Request) {
  const scope = await resolveOwnHistoryScope();
  if (!scope.ok) return scope.response;
  const params = new URL(request.url).searchParams;
  const periodParam = params.get("period") ?? "historical";
  if (!isAttendanceHistoryPeriod(periodParam)) return error("invalid_attendance_period", "El periodo no es válido.", 400);
  const period = periodParam as AttendanceHistoryPeriod;
  const status = params.get("status") ?? "all";
  if (!statuses.includes(status as typeof statuses[number])) return error("invalid_attendance_status", "El estado no es válido.", 400);
  const parsedSize = params.has("pageSize") ? Number(params.get("pageSize")) : pageSizeDefault;
  if (!Number.isInteger(parsedSize) || parsedSize < 1) return error("invalid_page_size", "El tamaño de página no es válido.", 400);
  const pageSize = Math.min(parsedSize, pageSizeMax);
  const to = params.get("to") || dateInTimeZone(new Date(), scope.timezone);
  const requestedFrom = params.get("from") || null;
  if (!dateSchema.safeParse(to).success || (requestedFrom && !dateSchema.safeParse(requestedFrom).success)) return error("invalid_attendance_range", "El periodo contiene fechas no válidas.", 400);
  let from = requestedFrom;
  if (!from) {
    const { data, error: firstDateError } = await scope.supabase.rpc("attendance_history_first_date", {
      p_company_id: scope.companyId, p_branch_id: null, p_employee_id: scope.employeeId, p_employee_status: "active",
    });
    if (firstDateError) return error("attendance_history_scope_failed", "No fue posible determinar la cobertura histórica.", 503);
    from = typeof data === "string" && data <= to ? data : to;
  }
  if (from > to) return error("invalid_attendance_range", "El inicio debe ser anterior al final.", 400);
  const context = { companyId: scope.companyId, from, to, branchId: null, employeeId: scope.employeeId, employeeStatus: "active" as const, period, status, pageSize };
  const cursorToken = params.get("cursor");
  const cursor = cursorToken ? decodeAttendanceHistoryCursor(cursorToken, context) : null;
  if (cursorToken && !cursor) return error("invalid_attendance_cursor", "El cursor no corresponde a tu consulta actual.", 400);
  if (cursor && (cursor.localWorkDate < from || cursor.localWorkDate > to)) return error("invalid_attendance_cursor", "El cursor queda fuera del periodo autorizado.", 400);

  let query = scope.supabase.from("attendance_sessions")
    .select("id,company_id,employee_id,branch_id,local_work_date,timezone,status,started_at,ended_at,scheduled_start_at,scheduled_end_at")
    .eq("company_id", scope.companyId).eq("employee_id", scope.employeeId)
    .gte("local_work_date", from).lte("local_work_date", to)
    .order("local_work_date", { ascending: false }).order("id", { ascending: false }).limit(pageSize + 1);
  if (cursor) query = query.or(`local_work_date.lt.${cursor.localWorkDate},and(local_work_date.eq.${cursor.localWorkDate},id.lt.${cursor.id})`);
  if (status === "open" || status === "closed") query = query.eq("status", status);
  const { data: fetched, error: sessionsError } = await query;
  if (sessionsError) return error("attendance_sessions_failed", "No fue posible consultar tus jornadas.", 503);
  const raw = fetched ?? [];
  const hasMore = raw.length > pageSize;
  const sessions = raw.slice(0, pageSize);
  const last = sessions.at(-1);
  const nextCursor = hasMore && last ? encodeAttendanceHistoryCursor({ localWorkDate: last.local_work_date, id: last.id }, context) : null;
  const ids = sessions.map((session) => session.id);
  const [{ rows: totals, error: totalsError, limited: totalsLimited }, { rows: events, error: eventsError, limited: eventsLimited }, { rows: breaks, error: breaksError, limited: breaksLimited }, { rows: overtime, error: overtimeError, limited: overtimeLimited }] = await Promise.all([
    ids.length ? readRows((start, end) => scope.supabase.from("attendance_session_totals").select("session_id,company_id,employee_id,local_work_date,timezone,presence_minutes,all_break_minutes,non_work_break_minutes,effective_work_minutes,scheduled_minutes,lateness_minutes,early_departure_minutes,detected_overtime_minutes,has_incomplete_breaks").eq("company_id", scope.companyId).eq("employee_id", scope.employeeId).in("session_id", ids).range(start, end)) : Promise.resolve({ rows: [], error: null, limited: false }),
    ids.length ? readRows((start, end) => scope.supabase.from("attendance_events").select("id,session_id,event_type,sequence_no,occurred_at").eq("company_id", scope.companyId).in("session_id", ids).order("sequence_no", { ascending: true }).order("occurred_at", { ascending: true }).range(start, end)) : Promise.resolve({ rows: [], error: null, limited: false }),
    ids.length ? readRows((start, end) => scope.supabase.from("attendance_breaks").select("id,session_id,counts_as_work,started_at,ended_at,is_incomplete").eq("company_id", scope.companyId).in("session_id", ids).order("started_at", { ascending: true }).range(start, end)) : Promise.resolve({ rows: [], error: null, limited: false }),
    ids.length ? readRows((start, end) => scope.supabase.from("overtime_authorizations").select("id,session_id,minutes,status,reason,requested_at,decided_at").eq("company_id", scope.companyId).in("session_id", ids).order("requested_at", { ascending: false }).range(start, end)) : Promise.resolve({ rows: [], error: null, limited: false }),
  ]);
  if (totalsError || eventsError || breaksError || overtimeError) return error("attendance_details_failed", "No fue posible cargar los movimientos originales y cálculos.", 503);
  if (totalsLimited || eventsLimited || breaksLimited || overtimeLimited) return error("attendance_detail_resource_limit", "El detalle de esta página supera el límite de movimientos; reduce el tamaño de página para consultar sin datos parciales.", 503);
  const totalsBySession = new Map((totals ?? []).map((item) => [item.session_id, item]));
  const eventsBySession = groupBySession(events ?? []);
  const breaksBySession = groupBySession(breaks ?? []);
  const overtimeBySession = groupBySession(overtime ?? []);
  const items = sessions.map((session) => ({
    ...session,
    totals: totalsBySession.get(session.id) ?? null,
    events: eventsBySession.get(session.id) ?? [],
    breaks: breaksBySession.get(session.id) ?? [],
    overtime: overtimeBySession.get(session.id) ?? [],
  })).filter((session) => matchesStatus(session, status));
  return Response.json({ from, to, period, items, pagination: { pageSize, hasMore, nextCursor }, filters: { status }, snapshot: "Las páginas son consultas independientes; inserciones concurrentes pueden cambiar las páginas siguientes." }, { headers: { "Cache-Control": "no-store, private", Vary: "Cookie" } });
}

function groupBySession<T extends { session_id: string }>(rows: T[]) {
  const grouped = new Map<string, T[]>();
  for (const row of rows) grouped.set(row.session_id, [...(grouped.get(row.session_id) ?? []), row]);
  return grouped;
}

async function readRows<T>(read: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: unknown | null }>) {
  const rows: T[] = [];
  for (let start = 0; start < maxDetailRows; start += detailBatchSize) {
    const { data, error: queryError } = await read(start, start + detailBatchSize - 1);
    if (queryError) return { rows, error: queryError, limited: false };
    const page = data ?? [];
    rows.push(...page);
    if (page.length < detailBatchSize) return { rows, error: null, limited: false };
  }
  const { data: overflow, error: overflowError } = await read(maxDetailRows, maxDetailRows);
  return { rows, error: overflowError, limited: Boolean(overflow?.length) };
}

function matchesStatus(session: { status: string; totals: { has_incomplete_breaks: boolean; scheduled_minutes: number | null; lateness_minutes: number | null; early_departure_minutes: number | null } | null }, status: string) {
  if (status === "incomplete") return session.status === "open" || session.totals?.has_incomplete_breaks === true;
  if (status === "unscheduled") return session.status === "closed" && session.totals?.scheduled_minutes === null;
  if (status === "incidents") return session.status === "open" || session.totals?.has_incomplete_breaks === true || session.totals?.scheduled_minutes === null || (session.totals?.lateness_minutes ?? 0) > 0 || (session.totals?.early_departure_minutes ?? 0) > 0;
  return true;
}

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, private" } });
}

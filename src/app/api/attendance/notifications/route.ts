import { z } from "zod";

import { createClient } from "@/lib/supabase/server";
import { dedupeAttendanceNotifications, getAttendanceNotificationHref, presentAttendanceNotification } from "@/lib/attendance/notification-presentation";

export const runtime = "nodejs";
const pageSchema = z.coerce.number().int().min(1).max(10000).default(1);
const sizeSchema = z.coerce.number().int().min(1).max(50).default(20);

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return error("unauthenticated", "Inicia sesión para consultar notificaciones.", 401);
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => !["filter", "page", "pageSize"].includes(key))) return error("invalid_query", "Los filtros no son válidos.", 400);
  const filter = params.get("filter") ?? "all";
  const page = pageSchema.safeParse(params.get("page") ?? undefined);
  const pageSize = sizeSchema.safeParse(params.get("pageSize") ?? undefined);
  if (!page.success || !pageSize.success || !["all", "unread"].includes(filter)) return error("invalid_query", "Los filtros no son válidos.", 400);

  const start = (page.data - 1) * pageSize.data;
  let query = supabase.from("attendance_notifications")
    .select("id,company_id,branch_id,employee_id,adjustment_id,session_id,source_table,source_id,event_type,required_permission,created_at,read_at", { count: "exact" })
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(start, start + pageSize.data - 1);
  if (filter === "unread") query = query.is("read_at", null);
  const [result, unreadResult, memberships] = await Promise.all([
    query,
    supabase.from("attendance_notifications").select("id", { count: "exact", head: true }).is("read_at", null),
    supabase.from("company_memberships").select("company_id,role").eq("user_id", auth.user.id).eq("active", true),
  ]);
  if (result.error || unreadResult.error || memberships.error) return error("notifications_unavailable", "No fue posible cargar notificaciones autorizadas.", 503);
  const rows = dedupeAttendanceNotifications(result.data ?? []);
  const adjustmentIds = [...new Set(rows.flatMap((item) => typeof item.adjustment_id === "string" ? [item.adjustment_id] : []))];
  const overtimeIds = [...new Set(rows.filter((item) => item.source_table === "overtime_pre_authorizations").map((item) => item.source_id))];
  const directSessionIds = [...new Set(rows.flatMap((item) => item.source_table === "attendance_owner_direct_entries" || item.source_table === "attendance_owner_direct_acknowledgements"
    ? typeof item.session_id === "string" ? [item.session_id] : [] : []))];
  const [directSessions, [responses, resolutions, supersededEvents], overtimeRecords] = await Promise.all([
    directSessionIds.length
      ? supabase.from("attendance_sessions").select("id,local_work_date").in("id", directSessionIds)
      : Promise.resolve({ data: [], error: null }),
    adjustmentIds.length ? Promise.all([
      supabase.from("attendance_correction_responses").select("adjustment_id,party,decision,proposal_version")
        .in("adjustment_id", adjustmentIds),
      supabase.from("attendance_correction_resolutions").select("adjustment_id").in("adjustment_id", adjustmentIds),
      supabase.from("attendance_notifications").select("adjustment_id").in("adjustment_id", adjustmentIds).eq("event_type", "proposal_superseded"),
    ]) : Promise.resolve([
      { data: [], error: null }, { data: [], error: null }, { data: [], error: null },
    ] as const),
    overtimeIds.length ? supabase.from("overtime_pre_authorizations").select("id,branch_id,local_work_date,authorized_minutes,status")
      .in("id", overtimeIds) : Promise.resolve({ data: [], error: null }),
  ]);
  if (directSessions.error || (directSessions.data ?? []).length !== directSessionIds.length || overtimeRecords.error
    || (overtimeRecords.data ?? []).length !== overtimeIds.length) return error("notifications_unavailable", "No fue posible cargar el destino autorizado de una notificación.", 503);
  const workDateBySession = new Map((directSessions.data ?? []).map((session) => [session.id, session.local_work_date]));
  const overtimeById = new Map((overtimeRecords.data ?? []).map((item) => [item.id, item]));
  if (responses.error || resolutions.error || supersededEvents.error) return error("notifications_unavailable", "No fue posible cargar el estado autorizado de las propuestas.", 503);
  const supersededIds = new Set((supersededEvents.data ?? []).map((event) => event.adjustment_id));
  const roleByCompany = new Map((memberships.data ?? []).map((membership) => [membership.company_id, membership.role]));
  const managementCompanyIds = [...new Set(rows.filter((item) => {
    const role = roleByCompany.get(item.company_id);
    return role === "owner" || role === "admin" || role === "supervisor";
  }).map((item) => item.company_id))];
  if (managementCompanyIds.length && adjustmentIds.length) {
    const adjustments = await supabase.from("attendance_adjustments").select("id,company_id,session_id,proposal_version")
      .in("id", adjustmentIds).in("company_id", managementCompanyIds);
    if (adjustments.error) return error("notifications_unavailable", "No fue posible actualizar el estado de las propuestas autorizadas.", 503);
    const sessions = [...new Set((adjustments.data ?? []).map((item) => item.session_id))];
    const companies = [...new Set((adjustments.data ?? []).map((item) => item.company_id))];
    if (sessions.length) {
      const versions = await supabase.from("attendance_adjustments").select("company_id,session_id,proposal_version")
        .in("company_id", companies).in("session_id", sessions);
      if (versions.error) return error("notifications_unavailable", "No fue posible actualizar el estado de las propuestas autorizadas.", 503);
      const latestVersion = new Map<string, number>();
      for (const version of versions.data ?? []) {
        const key = `${version.company_id}:${version.session_id}`;
        latestVersion.set(key, Math.max(latestVersion.get(key) ?? 0, version.proposal_version));
      }
      for (const item of adjustments.data ?? []) {
        if ((latestVersion.get(`${item.company_id}:${item.session_id}`) ?? item.proposal_version) > item.proposal_version) supersededIds.add(item.id);
      }
    }
  }
  const responseByAdjustment = new Map<string, Array<{ party: "owner" | "employee"; decision: "accepted" | "rejected" }>>();
  for (const response of responses.data ?? []) {
    if (response.party !== "owner" && response.party !== "employee") continue;
    if (response.decision !== "accepted" && response.decision !== "rejected") continue;
    const current = responseByAdjustment.get(response.adjustment_id) ?? [];
    current.push({ party: response.party, decision: response.decision });
    responseByAdjustment.set(response.adjustment_id, current);
  }
  const appliedIds = new Set((resolutions.data ?? []).map((resolution) => resolution.adjustment_id));
  const items = rows.map(({ required_permission, source_id, ...item }) => {
    const role = roleByCompany.get(item.company_id);
    const event = item.event_type as Parameters<typeof presentAttendanceNotification>[0]["event"];
    const adjustmentId = typeof item.adjustment_id === "string" ? item.adjustment_id : null;
    const presentation = presentAttendanceNotification({ event,
      role: role === "owner" || role === "admin" || role === "supervisor" || role === "employee" ? role : "unknown",
      responses: adjustmentId ? responseByAdjustment.get(adjustmentId) ?? [] : [],
      applied: adjustmentId ? appliedIds.has(adjustmentId) : false,
      superseded: item.event_type === "proposal_superseded" || (adjustmentId ? supersededIds.has(adjustmentId) : false),
    });
    const overtime = item.source_table === "overtime_pre_authorizations" ? overtimeById.get(source_id) : null;
    return { ...item, ...presentation,
    detail: overtime ? `${overtime.local_work_date} · ${Math.floor(overtime.authorized_minutes / 60)} h ${String(overtime.authorized_minutes % 60).padStart(2, "0")} min autorizados` : null,
    href: getAttendanceNotificationHref({ employee: required_permission === "employee.self", companyId: item.company_id,
      adjustmentId: item.adjustment_id, sessionId: item.session_id, employeeId: item.employee_id,
      localWorkDate: overtime?.local_work_date ?? (typeof item.session_id === "string" ? workDateBySession.get(item.session_id) : undefined),
      branchId: overtime?.branch_id ?? item.branch_id, overtime: Boolean(overtime) }),
  }; });
  return Response.json({ items, page: page.data, pageSize: pageSize.data, total: result.count ?? 0,
    unreadCount: unreadResult.count ?? 0, pages: Math.ceil((result.count ?? 0) / pageSize.data) },
  { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

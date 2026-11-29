import { z } from "zod";

import { createClient } from "@/lib/supabase/server";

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
    .select("id,company_id,adjustment_id,event_type,required_permission,created_at,read_at", { count: "exact" })
    .order("created_at", { ascending: false }).order("id", { ascending: false })
    .range(start, start + pageSize.data - 1);
  if (filter === "unread") query = query.is("read_at", null);
  const [result, unreadResult] = await Promise.all([
    query,
    supabase.from("attendance_notifications").select("id", { count: "exact", head: true }).is("read_at", null),
  ]);
  if (result.error || unreadResult.error) return error("notifications_unavailable", "No fue posible cargar notificaciones autorizadas.", 503);
  const items = (result.data ?? []).map(({ required_permission, ...item }) => ({ ...item,
    href: required_permission === "employee.self"
      ? `/mi-qr?tab=correcciones&adjustmentId=${encodeURIComponent(item.adjustment_id)}#employee-adjustments-title`
      : `/admin/asistencias?companyId=${encodeURIComponent(item.company_id)}&notificationAdjustment=${encodeURIComponent(item.adjustment_id)}#attendance-corrections-title`,
  }));
  return Response.json({ items, page: page.data, pageSize: pageSize.data, total: result.count ?? 0,
    unreadCount: unreadResult.count ?? 0, pages: Math.ceil((result.count ?? 0) / pageSize.data) },
  { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function POST(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return error("unauthenticated", "Inicia sesión para actualizar notificaciones.", 401);
  if (!isAllowedRequestOrigin(request)) return error("origin_forbidden", "No fue posible validar el origen.", 403);
  const { data, error: updateError } = await supabase.from("attendance_notifications")
    .update({ read_at: new Date().toISOString() }).is("read_at", null).select("id");
  if (updateError) return error("notifications_update_failed", "No fue posible marcar tus notificaciones como leídas.", 503);
  return Response.json({ marked: data?.length ?? 0 }, { headers: { "Cache-Control": "no-store, private" } });
}

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

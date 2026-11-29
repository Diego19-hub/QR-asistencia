import { z } from "zod";

import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return error("unauthenticated", "Inicia sesión para actualizar la notificación.", 401);
  if (!isAllowedRequestOrigin(request)) return error("origin_forbidden", "No fue posible validar el origen.", 403);
  const { id } = await context.params;
  const notificationId = z.string().uuid().safeParse(id);
  if (!notificationId.success) return error("invalid_notification_id", "La notificación no es válida.", 400);
  const { data, error: updateError } = await supabase.from("attendance_notifications")
    .update({ read_at: new Date().toISOString() }).eq("id", notificationId.data).is("read_at", null)
    .select("id,read_at").maybeSingle();
  if (updateError) return error("notification_update_failed", "No fue posible marcar la notificación como leída.", 503);
  if (!data) {
    const { data: visible, error: lookupError } = await supabase.from("attendance_notifications").select("id,read_at")
      .eq("id", notificationId.data).maybeSingle();
    if (lookupError || !visible) return error("notification_unavailable", "La notificación ya no está disponible para tu cuenta.", 404);
    return Response.json({ item: visible }, { headers: { "Cache-Control": "no-store, private" } });
  }
  return Response.json({ item: data }, { headers: { "Cache-Control": "no-store, private" } });
}

function error(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store" } });
}

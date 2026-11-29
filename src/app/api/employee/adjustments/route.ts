import { z } from "zod";

import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

function failure(code: string, message: string, status: number) {
  return Response.json({ error: { code, message } }, { status, headers: { "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer" } });
}

export async function GET(request: Request) {
  const supabase = await createClient();
  const { data: auth, error: authError } = await supabase.auth.getUser();
  if (authError || !auth.user) return failure("unauthenticated", "Inicia sesión para consultar tus solicitudes.", 401);
  const params = new URL(request.url).searchParams;
  if ([...params.keys()].some((key) => !["companyId", "page"].includes(key))) return failure("invalid_adjustment_query", "La consulta no es válida.", 400);
  const companyId = params.get("companyId");
  if (companyId && !z.string().uuid().safeParse(companyId).success) return failure("invalid_adjustment_query", "La empresa seleccionada no es válida.", 400);
  const page = Number(params.get("page") ?? 1);
  if (!Number.isInteger(page) || page < 1 || page > 101) return failure("invalid_adjustment_query", "La página solicitada no es válida.", 400);
  const { data, error } = await supabase.rpc("list_my_attendance_adjustments", {
    p_company_id: companyId,
    p_limit: 20,
    p_offset: (page - 1) * 20,
  });
  if (error?.code === "42501") return failure("employee_required", "El portal requiere una membresía de empleado activa vinculada a tu identidad.", 403);
  if (error?.code === "22023") return failure("invalid_adjustment_query", "La consulta no es válida.", 400);
  if (error) return failure("adjustment_list_failed", "No fue posible consultar tus solicitudes.", 503);
  return Response.json({ ...(data as Record<string, unknown>), page, pages: Math.ceil(Number((data as { total?: number } | null)?.total ?? 0) / 20) }, { headers: { "Cache-Control": "no-store, private", "Referrer-Policy": "no-referrer" } });
}

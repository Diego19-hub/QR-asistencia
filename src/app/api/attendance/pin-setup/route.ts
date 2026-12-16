import { createHash, randomBytes } from "node:crypto";
import { cookies } from "next/headers";
import { z } from "zod";

import { apiError, checkAdminCompanyPermission, permissionCheckError, resolveAdminScope, scopeError } from "@/lib/admin/scope";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readBoundedJson } from "@/lib/http/read-bounded-json";

export const runtime = "nodejs";

const uuid = z.string().uuid();
const qrToken = z.string().min(40).max(60).regex(/^[A-Za-z0-9_-]+$/);
const requestSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("authorize"), branchId: uuid, qrToken,
    mode: z.enum(["initial", "change", "reset"]), resetReason: z.string().trim().min(8).max(300).optional(),
  }).strict().refine((body) => body.mode === "reset" ? Boolean(body.resetReason) : body.resetReason === undefined),
  z.object({
    action: z.literal("complete"), branchId: uuid, qrToken,
    authorizationToken: z.string().length(43).regex(/^[A-Za-z0-9_-]+$/),
    currentPin: z.string().max(128).optional(),
    newPin: z.string().regex(/^[0-9]{6,12}$/), requestId: uuid,
  }).strict(),
]);

function privateResponse(body: Record<string, unknown>, status = 200) {
  return Response.json(body, { status, headers: { "Cache-Control": "no-store, private", "Pragma": "no-cache", "Referrer-Policy": "no-referrer" } });
}

function pinError(code: unknown) {
  if (code === "pin_locked") return privateResponse({ error: { code: "pin_locked", message: "El PIN está bloqueado temporalmente. Espera 15 minutos o solicita un restablecimiento a la persona propietaria." } }, 429);
  if (code === "pin_invalid") return privateResponse({ error: { code: "pin_invalid", message: "El PIN vigente no es correcto." } }, 422);
  return null;
}

function rpcError(error: { code?: string }, action: "authorize" | "complete") {
  const status = error.code === "42501" ? 403 : error.code === "P0002" ? 404
    : error.code === "22023" ? 422 : error.code === "23514" || error.code === "23505" ? 409 : 503;
  const message = status === 403 ? "La autorización del propietario, QR o dispositivo ya no es válida."
    : status === 404 ? "No se pudo validar la credencial del empleado en esta sucursal."
      : status === 409 ? "La configuración del PIN cambió o la autorización ya se utilizó."
        : status === 422 ? "Revisa los datos de configuración del PIN."
          : action === "authorize" ? "No fue posible autorizar la configuración del PIN." : "No fue posible guardar el PIN.";
  return privateResponse({ error: { code: "pin_setup_failed", message } }, status);
}

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return apiError("invalid_origin", "No se pudo validar el origen de la solicitud.", 403);
  const resolved = await resolveAdminScope(request);
  if (!resolved.ok) return scopeError(resolved);
  const { scope } = resolved;
  const permission = await checkAdminCompanyPermission(scope, "employees.manage");
  const denied = permissionCheckError(permission, "Solo la persona propietaria puede autorizar la configuración presencial del PIN.");
  if (denied) return denied;

  const body = await readBoundedJson(request, 8_192);
  if (!body.ok) return apiError("invalid_body", "La solicitud no contiene datos válidos.", 400);
  const parsed = requestSchema.safeParse(body.value);
  if (!parsed.success) return apiError("invalid_pin_setup_request", "Revisa los datos de configuración del PIN.", 422);

  const branchId = parsed.data.branchId;
  const deviceToken = (await cookies()).get(`qr_device_${scope.company.companyId}_${branchId}`)?.value;
  if (!deviceToken) return privateResponse({ error: { code: "scanner_device_required", message: "Autoriza el navegador del propietario para esta sucursal antes de configurar el PIN." } }, 403);

  if (parsed.data.action === "authorize") {
    const authorizationToken = randomBytes(32).toString("base64url");
    const authorizationHash = createHash("sha256").update(authorizationToken, "utf8").digest("hex");
    const { data, error } = await scope.supabase.rpc("authorize_employee_pin_setup", {
      p_company_id: scope.company.companyId,
      p_employee_qr_token: parsed.data.qrToken,
      p_device_token: deviceToken,
      p_setup_mode: parsed.data.mode,
      p_reset_reason: parsed.data.resetReason ?? null,
      p_authorization_hash_hex: authorizationHash,
    });
    if (error) return rpcError(error, "authorize");
    return privateResponse({ authorization: data, authorizationToken });
  }

  const { data, error } = await scope.supabase.rpc("complete_employee_pin_setup", {
    p_company_id: scope.company.companyId,
    p_employee_qr_token: parsed.data.qrToken,
    p_device_token: deviceToken,
    p_authorization_token: parsed.data.authorizationToken,
    p_current_pin: parsed.data.currentPin ?? null,
    p_new_pin: parsed.data.newPin,
    p_request_id: parsed.data.requestId,
  });
  if (error) return rpcError(error, "complete");
  const pinFailure = data && typeof data === "object" && "pinError" in data
    ? pinError((data as Record<string, unknown>).pinError) : null;
  return pinFailure ?? privateResponse({ credential: data });
}

import { z } from "zod";
import { cookies } from "next/headers";
import {
  AUTONOMOUS_TERMINAL_COOKIE,
  createAnonymousSupabaseClient,
  getAutonomousTerminalContext,
  hasAllowedBrowserOrigin,
  noStoreJson,
  terminalContextError,
} from "@/lib/scanner/autonomous-terminal";

export const runtime = "nodejs";

const bodySchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("preview"), qrToken: z.string().min(40).max(60).regex(/^[A-Za-z0-9_-]+$/), pin: z.string().regex(/^(?:\d{6,12})?$/).default("") }).strict(),
  z.object({ action: z.literal("confirm"), qrToken: z.string().min(40).max(60).regex(/^[A-Za-z0-9_-]+$/), pin: z.string().regex(/^(?:\d{6,12})?$/).default(""), event: z.enum(["clock_in", "break_start", "break_end", "clock_out"]), idempotencyKey: z.string().uuid(), breakRuleId: z.string().uuid().nullable().optional() }).strict(),
]);

const rpcMessages: Record<string, { status: number; message: string }> = {
  "42501": { status: 403, message: "La terminal está revocada o el QR no está autorizado para esta sucursal." },
  P0002: { status: 404, message: "No se reconoció el QR del empleado o no está activo." },
  P0001: { status: 429, message: "El PIN está bloqueado temporalmente. Intenta más tarde." },
  "22023": { status: 422, message: "El PIN, descanso o movimiento no es válido." },
  "23514": { status: 409, message: "No se pudo validar el PIN o el movimiento no corresponde al estado de la jornada." },
  "23505": { status: 409, message: "El movimiento ya fue procesado." },
};

function pinFailure(code: unknown) {
  if (code === "pin_locked") return { status: 429, message: "El PIN está bloqueado temporalmente. Intenta más tarde.", code: "P0001" };
  if (code === "pin_not_configured") return { status: 409, message: "El empleado no tiene un PIN configurado; solicita ayuda a la persona propietaria.", code: "23514" };
  if (code === "pin_invalid") return { status: 422, message: "El PIN no es válido.", code: "22023" };
  return null;
}

export async function POST(request: Request) {
  if (!hasAllowedBrowserOrigin(request)) return noStoreJson({ error: { code: "invalid_origin", message: "Origen no autorizado." } }, 403);
  let raw: unknown;
  try { raw = await request.json(); } catch { return noStoreJson({ error: { code: "invalid_json", message: "La solicitud no es JSON válido." } }, 400); }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) return noStoreJson({ error: { code: "invalid_attendance_request", message: "Los datos del escaneo están incompletos o tienen un formato inválido." } }, 422);

  const credential = (await cookies()).get(AUTONOMOUS_TERMINAL_COOKIE)?.value;
  if (!credential) return noStoreJson({ error: { code: "terminal_pairing_required", message: "Vincula esta terminal para registrar asistencia." } }, 401);

  const contextResult = await getAutonomousTerminalContext(credential);
  const contextError = terminalContextError(contextResult.error, "No fue posible comprobar la autorización de la terminal.");
  if (contextError) return noStoreJson({ error: contextError }, contextError.status);
  if (!contextResult.data || typeof contextResult.data !== "object") {
    return noStoreJson({ error: { code: "terminal_revoked", message: "La terminal fue revocada o su sucursal dejó de estar activa." } }, 403);
  }
  const terminal = contextResult.data as { requireEmployeePin?: unknown };
  const requirePin = terminal.requireEmployeePin === true;
  if (requirePin && !/^\d{6,12}$/.test(parsed.data.pin)) {
    return noStoreJson({ error: { code: "pin_required", message: "Introduce el PIN del empleado para continuar." } }, 422);
  }
  const pin = requirePin ? parsed.data.pin : null;
  const supabase = createAnonymousSupabaseClient();
  const result = parsed.data.action === "preview"
    ? await supabase.rpc("scan_autonomous_attendance_terminal", {
      p_terminal_credential: credential,
      p_employee_qr_token: parsed.data.qrToken,
      p_pin: pin,
    })
    : await supabase.rpc("confirm_autonomous_attendance_terminal", {
      p_terminal_credential: credential,
      p_employee_qr_token: parsed.data.qrToken,
      p_pin: pin,
      p_event: parsed.data.event,
      p_idempotency_key: parsed.data.idempotencyKey,
      p_break_rule_id: parsed.data.breakRuleId ?? null,
    });

  if (result.error) {
    const mapped = rpcMessages[result.error.code ?? ""];
    return noStoreJson({ error: { code: result.error.code ?? "attendance_unavailable", message: mapped?.message ?? "No fue posible procesar el movimiento." } }, mapped?.status ?? 503);
  }
  const data = result.data && typeof result.data === "object" ? result.data as Record<string, unknown> : null;
  if (data && Object.hasOwn(data, "pinError")) {
    const mapped = pinFailure(data.pinError);
    return mapped
      ? noStoreJson({ error: { code: mapped.code, message: mapped.message } }, mapped.status)
      : noStoreJson({ error: { code: "attendance_unavailable", message: "No fue posible validar el movimiento." } }, 503);
  }
  return noStoreJson({ result: result.data });
}

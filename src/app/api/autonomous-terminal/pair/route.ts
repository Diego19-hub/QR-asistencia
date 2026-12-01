import { z } from "zod";
import { cookies } from "next/headers";
import {
  AUTONOMOUS_TERMINAL_COOKIE,
  getAutonomousTerminalContext,
  hasAllowedBrowserOrigin,
  noStoreJson,
  terminalContextError,
  terminalCookieOptions,
  type AutonomousTerminalContext,
} from "@/lib/scanner/autonomous-terminal";

export const runtime = "nodejs";

const pairSchema = z.object({ credential: z.string().length(43).regex(/^[A-Za-z0-9_-]+$/) }).strict();

export async function POST(request: Request) {
  if (!hasAllowedBrowserOrigin(request)) return noStoreJson({ error: { code: "invalid_origin", message: "Origen no autorizado." } }, 403);
  let raw: unknown;
  try { raw = await request.json(); } catch { return noStoreJson({ error: { code: "invalid_json", message: "La solicitud no es JSON válido." } }, 400); }
  const parsed = pairSchema.safeParse(raw);
  if (!parsed.success) return noStoreJson({ error: { code: "invalid_terminal_credential", message: "El QR de vinculación no es válido." } }, 422);

  const { data, error } = await getAutonomousTerminalContext(parsed.data.credential);
  const mapped = terminalContextError(error, "No fue posible validar la terminal.");
  if (mapped) return noStoreJson({ error: mapped }, mapped.status);
  if (!data) return noStoreJson({ error: { code: "terminal_revoked", message: "La terminal está revocada o no autorizada." } }, 403);

  const store = await cookies();
  store.set(AUTONOMOUS_TERMINAL_COOKIE, parsed.data.credential, terminalCookieOptions(request));
  return noStoreJson({ terminal: data as AutonomousTerminalContext }, 200);
}

export async function DELETE(request: Request) {
  if (!hasAllowedBrowserOrigin(request)) return noStoreJson({ error: { code: "invalid_origin", message: "Origen no autorizado." } }, 403);
  const store = await cookies();
  store.set(AUTONOMOUS_TERMINAL_COOKIE, "", { ...terminalCookieOptions(request), maxAge: 0 });
  return noStoreJson({ ok: true });
}

import { cookies } from "next/headers";
import {
  AUTONOMOUS_TERMINAL_COOKIE,
  getAutonomousTerminalContext,
  noStoreJson,
  terminalContextError,
  terminalCookieOptions,
  type AutonomousTerminalContext,
} from "@/lib/scanner/autonomous-terminal";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const store = await cookies();
  const credential = store.get(AUTONOMOUS_TERMINAL_COOKIE)?.value;
  if (!credential) return noStoreJson({ error: { code: "terminal_pairing_required", message: "Vincula esta terminal para comenzar." } }, 401);

  const { data, error } = await getAutonomousTerminalContext(credential);
  const mapped = terminalContextError(error, "No fue posible comprobar la autorización de la terminal.");
  if (mapped) {
    if (mapped.status === 403) store.set(AUTONOMOUS_TERMINAL_COOKIE, "", { ...terminalCookieOptions(request), maxAge: 0 });
    return noStoreJson({ error: mapped }, mapped.status);
  }
  if (!data) {
    store.set(AUTONOMOUS_TERMINAL_COOKIE, "", { ...terminalCookieOptions(request), maxAge: 0 });
    return noStoreJson({ error: { code: "terminal_revoked", message: "La terminal fue revocada o su sucursal dejó de estar activa." } }, 403);
  }
  return noStoreJson({ terminal: data as AutonomousTerminalContext });
}

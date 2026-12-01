import { createClient } from "@supabase/supabase-js";
import { getSupabaseConfig } from "@/lib/supabase/env";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";

export const AUTONOMOUS_TERMINAL_COOKIE = "qr_autonomous_terminal";
export const AUTONOMOUS_TERMINAL_COOKIE_PATH = "/api/autonomous-terminal";

export type AutonomousTerminalContext = {
  label: string;
  branchName: string;
  timezone: string;
  requireEmployeePin: boolean;
};

export function createAnonymousSupabaseClient() {
  const { url, publishableKey } = getSupabaseConfig();
  return createClient(url, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  });
}

export function terminalCookieOptions(request: Request) {
  const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim();
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production" || forwardedProto === "https",
    sameSite: "strict" as const,
    path: AUTONOMOUS_TERMINAL_COOKIE_PATH,
    maxAge: 60 * 60 * 24 * 365,
  };
}

export function terminalContextError(error: { code?: string } | null, fallback: string) {
  if (!error) return null;
  if (error.code === "42501") return { code: "terminal_revoked", message: "La terminal está revocada o no autorizada.", status: 403 };
  if (["PGRST202", "PGRST203", "42883"].includes(error.code ?? "")) {
    return { code: "terminal_schema_not_ready", message: "La base requiere una actualización para habilitar esta terminal.", status: 503 };
  }
  return { code: "terminal_unavailable", message: fallback, status: 503 };
}

export async function getAutonomousTerminalContext(credential: string) {
  return createAnonymousSupabaseClient().rpc("get_autonomous_attendance_terminal_context", {
    p_terminal_credential: credential,
  });
}

export function noStoreJson(body: unknown, status = 200, headers?: HeadersInit) {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("Cache-Control", "no-store, private");
  return Response.json(body, { status, headers: responseHeaders });
}

export function hasAllowedBrowserOrigin(request: Request) {
  return request.headers.has("origin") && isAllowedRequestOrigin(request);
}

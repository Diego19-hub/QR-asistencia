import { createHash } from "node:crypto";

import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const NO_STORE = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };

export async function POST(request: Request) {
  if (request.headers.get("content-type")?.split(";", 1)[0]?.trim().toLowerCase() !== "application/json"
    || Number(request.headers.get("content-length") ?? "0") > 2048) {
    return Response.json({ error: "La invitación no está disponible." }, { status: 400, headers: NO_STORE });
  }
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "La invitación no está disponible." }, { status: 400, headers: NO_STORE });
  }
  const token = body && typeof body === "object" && "token" in body ? body.token : null;
  if (typeof token !== "string" || !TOKEN_PATTERN.test(token)) {
    return Response.json({ error: "La invitación no está disponible." }, { status: 400, headers: NO_STORE });
  }

  const tokenHash = createHash("sha256").update(token).digest("hex");
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("preview_company_user_share_invitation", { p_token_hash: tokenHash });
  const preview = Array.isArray(data) ? data[0] as { company_name?: string; invitation_role?: string; expires_at?: string } | undefined : undefined;
  if (error || !preview?.company_name || !preview.invitation_role || !preview.expires_at) {
    return Response.json({ error: "La invitación no está disponible." }, { status: 404, headers: NO_STORE });
  }
  return Response.json({ companyName: preview.company_name, invitationRole: preview.invitation_role, expiresAt: preview.expires_at }, { headers: { "Cache-Control": "no-store, max-age=0", "Referrer-Policy": "no-referrer", "X-Content-Type-Options": "nosniff" } });
}

import { createHash } from "node:crypto";

import { allowHelpQuestion } from "@/lib/help/manual-assistant";
import { resolveHelpDiagnosticContext } from "@/lib/help/request-context";
import { getCompanySetupProgress } from "@/lib/help/setup-progress";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const headers = { "Cache-Control": "no-store, private" };
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Origen no autorizado." }, { status: 403, headers });
  const context = await resolveHelpDiagnosticContext();
  if (context.access.role !== "owner") {
    return Response.json({ error: "La configuración inicial está disponible para la persona propietaria de la empresa." }, { status: context.authenticated ? 403 : 401, headers });
  }
  const address = request.headers.get("cf-connecting-ip")?.trim() || request.headers.get("x-real-ip")?.trim() || "anonymous";
  const rateKey = createHash("sha256").update(address).digest("hex");
  if (!allowHelpQuestion(rateKey)) return Response.json({ error: "Se alcanzó el límite temporal de comprobaciones. Intenta nuevamente más tarde." }, { status: 429, headers: { ...headers, "Retry-After": "900" } });
  try {
    const progress = await getCompanySetupProgress(context);
    return Response.json({ progress, scopeToken: context.scopeToken }, { headers });
  } catch {
    return Response.json({ error: "El progreso de configuración no está disponible." }, { status: 503, headers });
  }
}

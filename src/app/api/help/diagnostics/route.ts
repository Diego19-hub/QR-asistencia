import { z } from "zod";
import { createHash } from "node:crypto";

import { availableHelpDiagnostics, helpDiagnosticIds, runHelpDiagnostic } from "@/lib/help/diagnostics";
import { allowHelpQuestion } from "@/lib/help/manual-assistant";
import { resolveHelpDiagnosticContext } from "@/lib/help/request-context";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readLimitedBody } from "@/lib/http/read-limited-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const requestSchema = z.object({
  diagnostic: z.enum(helpDiagnosticIds),
  employeeId: z.string().uuid().optional(),
}).strict().refine((input) => input.diagnostic === "qr_credential" || input.employeeId === undefined, {
  message: "employeeId solo aplica al diagnóstico de credencial QR.",
});

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Origen no autorizado." }, { status: 403, headers: { "Cache-Control": "no-store, private" } });
  try {
    const raw = await readLimitedBody(request, 1000);
    const parsed = requestSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return Response.json({ error: "El diagnóstico solicitado no es válido." }, { status: 400, headers: { "Cache-Control": "no-store, private" } });
    const context = await resolveHelpDiagnosticContext();
    if (!availableHelpDiagnostics(context.access).some((item) => item.id === parsed.data.diagnostic)) {
      return Response.json({ error: "No tienes acceso a este diagnóstico." }, { status: context.authenticated ? 403 : 401, headers: { "Cache-Control": "no-store, private" } });
    }
    const address = request.headers.get("cf-connecting-ip")?.trim() || request.headers.get("x-real-ip")?.trim() || "anonymous";
    const rateKey = createHash("sha256").update(address).digest("hex");
    if (!allowHelpQuestion(rateKey)) return Response.json({ error: "Se alcanzó el límite temporal de comprobaciones. Intenta nuevamente más tarde." }, { status: 429, headers: { "Cache-Control": "no-store, private", "Retry-After": "900" } });
    const diagnostic = await runHelpDiagnostic(context, parsed.data.diagnostic, parsed.data.employeeId);
    return Response.json({ diagnostic, scopeToken: context.scopeToken }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return Response.json({ error: "El diagnóstico no está disponible en este momento." }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
  }
}

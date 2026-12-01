import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { createHash } from "node:crypto";

import {
  allowHelpQuestion,
  answerHelpQuestion,
  contextualHelpQuestion,
  helpAnswerRequestSchema,
  selectHelpDiagnostic,
} from "@/lib/help/manual-assistant";
import { resolveHelpDiagnosticContext } from "@/lib/help/request-context";
import { availableHelpDiagnostics, runHelpDiagnostic } from "@/lib/help/diagnostics";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";
import { readLimitedBody } from "@/lib/http/read-limited-body";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const pageLabels: Record<string, string> = {
  "/login": "Inicio de sesión", "/seleccionar-empresa": "Selección de empresa", "/admin": "Panel administrativo",
  "/admin/configuracion": "Configuración", "/admin/empleados": "Empleados", "/admin/horarios": "Horarios",
  "/scanner": "Escáner", "/terminal": "Terminal autónoma", "/admin/supervisores": "Dispositivos",
  "/mi-qr": "Portal del empleado", "/admin/asistencias": "Asistencias", "/admin/reportes": "Reportes", "/admin/horas-extra": "Horas extra",
};

export async function POST(request: Request) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Origen no autorizado." }, { status: 403 });
  try {
    const raw = await readLimitedBody(request, 5000);
    const parsed = helpAnswerRequestSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) return Response.json({ error: "Escribe una pregunta de hasta 300 caracteres." }, { status: 400 });
    const clientAddress = request.headers.get("cf-connecting-ip")?.trim()
      || request.headers.get("x-real-ip")?.trim()
      || "anonymous";
    const rateKey = createHash("sha256").update(clientAddress).digest("hex");
    if (!allowHelpQuestion(rateKey)) {
      return Response.json({ error: "Has enviado varias preguntas. Espera unos minutos antes de volver a intentarlo." }, { status: 429, headers: { "Cache-Control": "no-store, private", "Retry-After": "900" } });
    }

    const [manual, context] = await Promise.all([
      readFile(join(process.cwd(), "docs", "MANUAL-USUARIO.md"), "utf8"),
      resolveHelpDiagnosticContext(),
    ]);
    const pageAllowed = parsed.data.page && (context.access.allowedRoutes.includes(parsed.data.page) || ["/login", "/seleccionar-empresa", "/terminal"].includes(parsed.data.page));
    const pageLabel = parsed.data.page ? pageLabels[parsed.data.page] : undefined;
    const query = contextualHelpQuestion(parsed.data.question, parsed.data.history ?? [], pageAllowed ? pageLabel : undefined);
    const result = await answerHelpQuestion(manual, query, context.access);
    const selection = selectHelpDiagnostic(query, context.access);
    if (selection && "clarification" in selection) {
      return Response.json({
        answer: selection.clarification, found: true, references: [], suggestions: result.suggestions,
        source: "manual", providerStatus: "privacy_blocked", clarification: selection.clarification,
        scopeToken: context.scopeToken,
      }, { headers: { "Cache-Control": "no-store, private" } });
    }
    if (selection && "id" in selection) {
      if (!availableHelpDiagnostics(context.access).some((item) => item.id === selection.id)) {
        return Response.json({ ...result, scopeToken: context.scopeToken }, { headers: { "Cache-Control": "no-store, private" } });
      }
      const diagnostic = await runHelpDiagnostic(context, selection.id);
      const answer = [
        `${diagnostic.title}: ${diagnostic.summary}`,
        diagnostic.cause ? `Causa comprobada: ${diagnostic.cause}` : null,
        ...diagnostic.steps.map((step, index) => `${index + 1}. ${step}`),
        diagnostic.clarification ?? null,
      ].filter(Boolean).join("\n\n");
      return Response.json({
        answer, found: diagnostic.status !== "unavailable", references: [], suggestions: result.suggestions,
        source: "manual", providerStatus: "privacy_blocked", diagnostic, scopeToken: context.scopeToken,
      }, { headers: { "Cache-Control": "no-store, private" } });
    }
    return Response.json({ ...result, scopeToken: context.scopeToken }, { headers: { "Cache-Control": "no-store, private" } });
  } catch (reason) {
    if (reason instanceof RangeError) return Response.json({ error: "La pregunta supera el tamaño permitido." }, { status: 413 });
    if (reason instanceof SyntaxError) return Response.json({ error: "Escribe una pregunta válida." }, { status: 400 });
    return Response.json({ error: "La ayuda no está disponible en este momento." }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
  }
}

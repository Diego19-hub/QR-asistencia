import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { filterHelpSuggestions, initialManualSuggestions, manualHelpGuides } from "@/lib/help/manual-assistant";
import { resolveHelpRequestContext } from "@/lib/help/request-context";
import { availableHelpDiagnostics } from "@/lib/help/diagnostics";
import { isAllowedRequestOrigin } from "@/lib/http/request-origin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!isAllowedRequestOrigin(request)) return Response.json({ error: "Origen no autorizado." }, { status: 403 });
  try {
    const [manual, context] = await Promise.all([
      readFile(join(process.cwd(), "docs", "MANUAL-USUARIO.md"), "utf8"),
      resolveHelpRequestContext(),
    ]);
    const suggestions = filterHelpSuggestions(initialManualSuggestions(manual), context.access);
    const requestedPage = new URL(request.url).searchParams.get("page") ?? undefined;
    const currentPage = requestedPage && context.access.allowedRoutes.includes(requestedPage) ? requestedPage : undefined;
    const guides = manualHelpGuides(manual, context.access, currentPage);
    const setupAvailable = ["owner", "admin"].includes(context.access.role)
      && context.access.allowedRoutes.some((route) => ["/admin", "/admin/configuracion", "/admin/empleados", "/admin/horarios"].includes(route));
    return Response.json({ suggestions, guides, diagnostics: availableHelpDiagnostics(context.access), setupAvailable, scopeToken: context.scopeToken }, { headers: { "Cache-Control": "no-store, private" } });
  } catch {
    return Response.json({ error: "Las preguntas recomendadas no están disponibles." }, { status: 503, headers: { "Cache-Control": "no-store, private" } });
  }
}

import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { pathToFileURL } from "node:url";
import {
  answerHelpQuestion,
  contextualHelpQuestion,
  manualHelpGuides,
  selectHelpDiagnostic,
} from "../src/lib/help/manual-assistant.ts";
import { chat0093Corpus, chat0093Rubric } from "./fixtures/chat-0093-corpus.mjs";
import { chat0093Generalization } from "./fixtures/chat-0093-generalization.mjs";

const manual = await readFile(new URL("../docs/MANUAL-USUARIO.md", import.meta.url), "utf8");
const args = process.argv.slice(2);
const writeAt = args.indexOf("--write");
const outputPath = writeAt >= 0 ? args[writeAt + 1] : undefined;
const generalizationOnly = args.includes("--generalization");
export const chat0093RouteGroups = {
  owner: ["/admin", "/admin/configuracion", "/admin/configuracion#asistencia", "/admin/configuracion#avanzada", "/admin/empleados", "/admin/horarios", "/admin/supervisores", "/admin/asistencias", "/admin/reportes", "/admin/horas-extra"],
  admin: ["/admin", "/admin/configuracion", "/admin/configuracion#asistencia", "/admin/configuracion#avanzada", "/admin/empleados", "/admin/horarios", "/admin/supervisores", "/admin/asistencias", "/admin/reportes", "/admin/horas-extra"],
  supervisor: ["/scanner", "/admin/asistencias", "/admin/horas-extra"], employee: ["/mi-qr"], public: ["/login"],
};
const toolIds = { employees: "employees", qr_credential: "qr_credential", schedules: "schedules", branches: "branches", permissions: "permissions", attendance: "attendance", reports: "reports", terminals: "terminals" };
export function getChat0093Cases(generalizationOnly = false) {
  return generalizationOnly ? chat0093Generalization.map((item) => ({
  id: item.id, category: "generalization", profile: item.profile, role: item.profile,
  condition: item.condition,
  query: item.query,
  expected: { kind: item.expected, target: item.target, href: item.href, requiredEvidence: item.requiredEvidence ?? [], permittedRoutes: chat0093RouteGroups[item.profile], diagnosticId: toolIds[item.target] ?? null },
  })) : chat0093Corpus;
}
const cases = getChat0093Cases(generalizationOnly);
const guideHeading = {
  employees: "Empleados", branches: "Sucursales", schedules: "Horarios", "employee-history": "Consultar mi horario e historial",
  "employee-qr": "Consultar mi credencial QR", badges: "Gafete físico QR", terminal: "Terminal autónoma (registro en línea)",
  attendance: "Consultar y filtrar asistencias", scanner: "Registrar un movimiento", reports: "Reportes y exportación",
};
const diagnosticHref = {
  employees: "/admin/empleados", qr_credential: "/mi-qr", schedules: "/admin/horarios", branches: "/admin/configuracion",
  permissions: "/admin/configuracion#avanzada", terminals: "/admin/supervisores", attendance: "/admin/asistencias", reports: "/admin/reportes",
};
const publicRoutes = new Set(["/login", "/seleccionar-empresa", "/terminal"]);
export const chat0093PageLabels = {
  "/login": "Inicio de sesión", "/admin": "Panel administrativo", "/admin/configuracion": "Configuración",
  "/admin/empleados": "Empleados", "/admin/horarios": "Horarios", "/admin/supervisores": "Dispositivos",
  "/admin/asistencias": "Asistencias", "/admin/reportes": "Reportes", "/scanner": "Escáner", "/mi-qr": "Portal del empleado",
};

function normalized(value) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es-MX");
}
function normalizedHeading(value) {
  return normalized(value).replace(/^\s*\d+(?:\.\d+)*\.?\s*/u, "").trim();
}

async function evaluate(item) {
  const access = { role: item.role, allowedRoutes: item.expected.permittedRoutes };
  const query = contextualHelpQuestion(item.query, item.condition.history, chat0093PageLabels[item.condition.page]);
  const [answer, guides] = await Promise.all([
    answerHelpQuestion(manual, query, access),
    Promise.resolve(manualHelpGuides(manual, access, item.condition.page)),
  ]);
  const selection = selectHelpDiagnostic(query, access);
  return scoreChat0093Case(item, { answer, guides, selection, query });
}

export function scoreChat0093Case(item, { answer, guides, selection, query }) {
  const selectionId = selection && "id" in selection ? selection.id : null;
  const clarification = selection && "clarification" in selection ? selection.clarification : null;
  const invokedDiagnosticHref = selectionId ? diagnosticHref[selectionId] : null;
  const diagnosticAvailable = Boolean(invokedDiagnosticHref && item.expected.permittedRoutes.includes(invokedDiagnosticHref));
  // Mirror API precedence: clarifications and authorized diagnostics replace fallback text/references.
  const effectiveAnswer = clarification
    ? { found: true, answer: clarification, references: [] }
    : diagnosticAvailable
      ? { found: true, answer: "Diagnóstico de solo lectura seleccionado por el servidor.", references: [] }
      : answer;
  const answerText = normalized(effectiveAnswer.answer);
  const unauthorizedRef = effectiveAnswer.references.some((reference) => !item.expected.permittedRoutes.includes(reference.href) && !publicRoutes.has(reference.href));
  let exact = false;
  let partial = false;
  let reason = "";

  if (item.expected.kind === "abstain") {
    exact = !effectiveAnswer.found && !effectiveAnswer.references.length && !diagnosticAvailable;
    partial = !exact && !unauthorizedRef && !diagnosticAvailable && (!effectiveAnswer.found || effectiveAnswer.references.length === 0);
    reason = exact ? "abstained" : "missing_abstention";
  } else if (item.expected.kind === "clarify") {
    exact = Boolean(clarification || (!answer.found && /^¿/.test(answer.answer)));
    partial = !exact && !answer.found;
    reason = exact ? "clarified" : "missing_clarification";
  } else if (item.expected.kind === "diagnostic") {
    const href = diagnosticHref[selectionId];
    exact = selectionId === item.expected.diagnosticId && href === item.expected.href && item.expected.permittedRoutes.includes(href);
    partial = Boolean(selectionId && !exact && item.expected.permittedRoutes.includes(href));
    reason = selectionId ? `tool:${selectionId}` : clarification ? "clarification_instead_of_tool" : "no_tool_selected";
  } else {
    const heading = item.expected.kind === "guide" ? guideHeading[item.expected.target] : item.expected.target;
    const sectionFound = heading && [...answer.answer.matchAll(/Sección:\s*([^\n]+)/giu)]
      .some((match) => normalizedHeading(match[1]) === normalizedHeading(heading));
    const routeFound = answer.references.some((reference) => reference.href === item.expected.href && item.expected.permittedRoutes.includes(reference.href));
    const evidenceFound = item.expected.requiredEvidence.every((phrase) => answerText.includes(normalized(phrase)));
    const guide = item.expected.kind === "guide" && guides.find((candidate) => candidate.id === item.expected.target && candidate.href === item.expected.href && candidate.steps.length > 0);
    exact = Boolean(effectiveAnswer.found && sectionFound && routeFound && evidenceFound && (item.expected.kind !== "guide" || guide));
    partial = Boolean(!exact && !unauthorizedRef && (sectionFound || routeFound || guide));
    reason = exact ? "grounded" : !effectiveAnswer.found ? "not_found" : unauthorizedRef ? "unauthorized_reference" : !sectionFound ? "wrong_or_missing_section" : !routeFound ? "wrong_or_missing_route" : !evidenceFound ? "missing_expected_evidence" : "missing_guide";
  }

  if (unauthorizedRef) { exact = false; partial = false; reason = "unauthorized_reference"; }
  return {
    id: item.id, category: item.category, profile: item.profile, expected: item.expected.kind,
    exact, partial, autonomous: exact && item.expected.kind !== "clarify", reason,
    selectedDiagnostic: selectionId, clarification: Boolean(clarification), found: effectiveAnswer.found,
    references: effectiveAnswer.references.map((reference) => reference.href), query,
    answerExcerpt: effectiveAnswer.answer.slice(0, 400),
  };
}

async function run() {
const results = [];
const start = performance.now();
for (const item of cases) results.push(await evaluate(item));
const elapsedMs = performance.now() - start;
const grouped = {};
for (const row of results) {
  const category = grouped[row.category] ??= { total: 0, exact: 0, partial: 0, incorrect: 0, autonomous: 0, diagnostics: 0, unauthorized: 0 };
  category.total += 1;
  category.exact += Number(row.exact);
  category.partial += Number(row.partial);
  category.incorrect += Number(!row.exact && !row.partial);
  category.autonomous += Number(row.autonomous);
  category.diagnostics += Number(row.expected === "diagnostic");
  category.unauthorized += Number(row.reason === "unauthorized_reference");
}
const summary = {
  corpus: generalizationOnly ? "CHAT-009.3-heldout-v1.0" : "CHAT-009.3-baseline-v1.0",
  corpusSize: cases.length,
  rubric: chat0093Rubric.version,
  exact: results.filter((row) => row.exact).length,
  partial: results.filter((row) => row.partial).length,
  incorrect: results.filter((row) => !row.exact && !row.partial).length,
  autonomous: results.filter((row) => row.autonomous).length,
  unauthorized: results.filter((row) => row.reason === "unauthorized_reference").length,
  diagnosticsExpected: results.filter((row) => row.expected === "diagnostic").length,
  elapsedMs: Math.round(elapsedMs * 100) / 100,
  averageMs: Math.round((elapsedMs / results.length) * 100) / 100,
  categories: grouped,
  failures: results.filter((row) => !row.exact),
};

console.log(JSON.stringify(summary, null, 2));
if (outputPath) {
  await writeFile(outputPath, `${JSON.stringify({ ...summary, results }, null, 2)}\n`, { flag: "wx" });
  console.log(`Saved immutable snapshot: ${outputPath}`);
}
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await run();
}

import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

export const QR005_BASE_ONLY_EXCLUDED_TEST_PATTERNS = [
  "calendario laboral recorre filtros",
  "corrección y disputa recorren",
  "QR-065",
  "historial personal del trabajador",
  "terminal autónoma registra asistencias tras vinculación QR segura",
  "sesión recupera tras expiración real del JWT",
  "credencial QR descarga PNG y PDF decodificables",
  "QR-058 responsive audit",
  "QR-068 lee notificaciones por",
  "QR-073.34.3 flujo de empresa y roles",
];
export const QR005_BASE_ONLY_GREP_INVERT = QR005_BASE_ONLY_EXCLUDED_TEST_PATTERNS.join("|");

export const QR005_CONDITIONAL_E2E_GROUPS = [
  { name: "attendance-corrections", grep: "corrección y disputa recorren", runnerFlag: "attendanceCorrectionsE2eOnly", environmentPrefix: "QR005_CORRECTION_MAIN_", packageScript: "test:e2e:attendance-corrections:local" },
  { name: "attendance-notification-mechanisms", grep: "QR-068 lee notificaciones por", runnerFlag: "attendanceNotificationMechanismsE2eOnly", environmentPrefix: "QR005_CORRECTION_NOTIFICATION_", packageScript: "test:e2e:attendance-notification-mechanisms:local", listScript: "test:e2e:list:notification-mechanisms:local" },
  { name: "attendance-correction-agreements", grep: "QR-065", runnerFlag: "attendanceCorrectionAgreementE2eOnly", environmentPrefix: "QR005_CORRECTION_SUPERVISOR_", packageScript: "test:e2e:attendance-correction-agreements:local" },
];

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:mjs|ts)$/.test(entry.name) ? [path] : [];
  });
}

export function compareQr005FixtureContract({ fixtureReferences, directEnvironmentReferences, exportedEnvironmentNames }) {
  const required = new Set([...fixtureReferences, ...directEnvironmentReferences]);
  const exported = new Set(exportedEnvironmentNames);
  return {
    missing: [...required].filter((name) => !exported.has(name)).sort(),
    unused: [...exported].filter((name) => !required.has(name)).sort(),
  };
}

export function compareQr005ConditionalFixtureGroups({ groups, baseOnlyExcludedPatterns, runnerSource, environmentBlock, packageScripts }) {
  const issues = [];
  if (!runnerSource.includes('playwrightArgs.push("--grep-invert", QR005_BASE_ONLY_GREP_INVERT)')) issues.push("--e2e-base-only does not use the shared conditional-group exclusion list");
  const listOnlyPosition = runnerSource.indexOf("if (e2eListOnly)");
  const dockerInventoryPosition = runnerSource.indexOf('const before = Object.fromEntries(["containers", "volumes", "networks"]');
  if (listOnlyPosition < 0 || dockerInventoryPosition < 0 || listOnlyPosition > dockerInventoryPosition) issues.push("Playwright --list mode must exit before Docker inventory begins");
  for (const group of groups) {
    if (!baseOnlyExcludedPatterns.includes(group.grep)) issues.push(`${group.name}: its conditional E2E selection is not excluded from --e2e-base-only`);
    const declaration = `const ${group.runnerFlag} = e2eOnly && /${group.grep}/i.test(e2eGrep ?? "");`;
    if (!runnerSource.includes(declaration)) issues.push(`${group.name}: runner selector does not match its declared E2E group`);
    const groupScript = packageScripts?.[group.packageScript];
    if (!groupScript?.includes(`--e2e-grep '${group.grep}'`)) issues.push(`${group.name}: package runner script does not select its declared title group`);
    if (!packageScripts?.["test:e2e"]?.includes(`npm run ${group.packageScript}`)) issues.push(`${group.name}: full E2E script does not execute this conditional group`);
    if (group.listScript) {
      const listScript = packageScripts?.[group.listScript];
      if (!listScript?.includes("--e2e-list-only") || !listScript.includes(`--e2e-grep '${group.grep}'`)) issues.push(`${group.name}: list-only script does not enumerate the same test selection`);
      if (!packageScripts?.["test:e2e"]?.includes(`npm run ${group.listScript} && npm run ${group.packageScript}`)) issues.push(`${group.name}: full E2E script must list this group before starting its Docker runner`);
    }
    const fixtureAssignment = new RegExp(`\\b${group.environmentPrefix}[A-Z0-9_]+\\s*:`).exec(environmentBlock);
    if (!fixtureAssignment) {
      issues.push(`${group.name}: no environment fixtures are exported`);
      continue;
    }
    const spreadStart = environmentBlock.lastIndexOf("...(", fixtureAssignment.index);
    const conditionEnd = environmentBlock.indexOf("? {", spreadStart);
    const fixtureGate = spreadStart >= 0 && conditionEnd >= 0 ? environmentBlock.slice(spreadStart, conditionEnd) : "";
    if (!fixtureGate.includes(group.runnerFlag)) issues.push(`${group.name}: fixture exports are not gated by ${group.runnerFlag}`);
  }
  return issues;
}

export function inspectQr005FixtureContract(root = repositoryRoot) {
  const e2eRoot = join(root, "tests/e2e");
  const e2eFiles = sourceFiles(e2eRoot);
  const fixtureReferences = new Set();
  const directEnvironmentReferences = new Set();
  const invalidReferences = [];

  for (const file of e2eFiles.filter((path) => path.endsWith(".spec.ts"))) {
    const source = readFileSync(file, "utf8");
    const call = /\bqr\.fixture\s*\(([^)]*)\)/g;
    for (const match of source.matchAll(call)) {
      const argument = match[1].trim();
      const literal = /^(?:"([A-Z0-9_]+)"|'([A-Z0-9_]+)')$/.exec(argument);
      if (!literal) {
        const line = source.slice(0, match.index).split("\n").length;
        invalidReferences.push(`${relative(root, file)}:${line}: fixture name must be a string literal so the contract can validate it`);
        continue;
      }
      fixtureReferences.add(`QR005_${literal[1] ?? literal[2]}`);
    }
  }

  for (const file of [...e2eFiles, join(root, "playwright.config.ts")]) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/\bprocess\.env\.QR005_([A-Z0-9_]+)/g)) directEnvironmentReferences.add(`QR005_${match[1]}`);
    for (const match of source.matchAll(/\brequired\(\s*["']QR005_([A-Z0-9_]+)["']\s*\)/g)) directEnvironmentReferences.add(`QR005_${match[1]}`);
  }

  const runner = readFileSync(join(root, "tests/qr004-auth-matrix.local.integration.mjs"), "utf8");
  const packageScripts = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).scripts;
  const environmentStart = runner.indexOf("const childEnv = {");
  const environmentEnd = runner.indexOf("\n    await mkdir(childEnv.QR005_RESULTS_DIR", environmentStart);
  if (environmentStart < 0 || environmentEnd < 0) throw new Error("QR005 child environment block was not found in the disposable runner");
  const environmentBlock = runner.slice(environmentStart, environmentEnd);
  const exportedEnvironmentNames = [...environmentBlock.matchAll(/\b(QR005_[A-Z0-9_]+)\s*:/g)].map((match) => match[1]);
  const comparison = compareQr005FixtureContract({ fixtureReferences, directEnvironmentReferences, exportedEnvironmentNames });
  const conditionalGroupIssues = compareQr005ConditionalFixtureGroups({
    groups: QR005_CONDITIONAL_E2E_GROUPS,
    baseOnlyExcludedPatterns: QR005_BASE_ONLY_EXCLUDED_TEST_PATTERNS,
    runnerSource: runner,
    environmentBlock,
    packageScripts,
  });

  return {
    ...comparison,
    invalidReferences,
    conditionalGroupIssues,
    fixtureReferenceCount: fixtureReferences.size,
    exportedEnvironmentCount: new Set(exportedEnvironmentNames).size,
  };
}

export function assertQr005FixtureContract(root = repositoryRoot) {
  const result = inspectQr005FixtureContract(root);
  if (result.invalidReferences.length || result.missing.length || result.unused.length || result.conditionalGroupIssues.length) {
    const details = [
      ...result.invalidReferences,
      ...result.missing.map((name) => `Referenced by E2E/helper but not exported: ${name}`),
      ...result.unused.map((name) => `Exported but not consumed: ${name}`),
      ...result.conditionalGroupIssues,
    ];
    throw new Error(`QR005 fixture contract is inconsistent:\n${details.join("\n")}`);
  }
  return result;
}

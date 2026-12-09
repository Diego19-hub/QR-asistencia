import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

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
  const environmentStart = runner.indexOf("const childEnv = {");
  const environmentEnd = runner.indexOf("\n    await mkdir(childEnv.QR005_RESULTS_DIR", environmentStart);
  if (environmentStart < 0 || environmentEnd < 0) throw new Error("QR005 child environment block was not found in the disposable runner");
  const environmentBlock = runner.slice(environmentStart, environmentEnd);
  const exportedEnvironmentNames = [...environmentBlock.matchAll(/\b(QR005_[A-Z0-9_]+)\s*:/g)].map((match) => match[1]);
  const comparison = compareQr005FixtureContract({ fixtureReferences, directEnvironmentReferences, exportedEnvironmentNames });

  return {
    ...comparison,
    invalidReferences,
    fixtureReferenceCount: fixtureReferences.size,
    exportedEnvironmentCount: new Set(exportedEnvironmentNames).size,
  };
}

export function assertQr005FixtureContract(root = repositoryRoot) {
  const result = inspectQr005FixtureContract(root);
  if (result.invalidReferences.length || result.missing.length || result.unused.length) {
    const details = [
      ...result.invalidReferences,
      ...result.missing.map((name) => `Referenced by E2E/helper but not exported: ${name}`),
      ...result.unused.map((name) => `Exported but not consumed: ${name}`),
    ];
    throw new Error(`QR005 fixture contract is inconsistent:\n${details.join("\n")}`);
  }
  return result;
}

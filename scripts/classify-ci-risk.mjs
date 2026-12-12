#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { appendFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";

const documentationOnly = (path) =>
  path === "README.md" ||
  path === "TASKS.md" ||
  path.startsWith("docs/") && path.endsWith(".md");

const visualOnly = (path) =>
  path === "src/app/globals.css" ||
  /^src\/.+\.module\.css$/.test(path) ||
  /^public\/.+\.(?:png|jpe?g|webp|avif|woff2?)$/i.test(path);

export function classifyChangedPaths(paths) {
  if (paths.length === 0 || paths.some((path) => !path || path.startsWith("/"))) return "integral";
  if (paths.every(documentationOnly)) return "quick";
  if (paths.every((path) => documentationOnly(path) || visualOnly(path)) && paths.some(visualOnly)) return "focused";
  return "integral";
}

function eventRange(env) {
  if (env.EVENT_NAME === "pull_request") return [env.PR_BASE_SHA, env.PR_HEAD_SHA, "..."];
  if (env.EVENT_NAME === "push") return [env.PUSH_BEFORE_SHA, env.PUSH_AFTER_SHA, ".."];
  return [];
}

async function main() {
  try {
    const [base, head, separator] = eventRange(process.env);
    if (!base || !head || /^0+$/.test(base)) throw new Error("No trustworthy before/after commit range");
    const changed = execFileSync("git", ["diff", "--name-only", "--no-renames", "-z", "--diff-filter=ACDMRTUXB", `${base}${separator}${head}`], { encoding: "utf8" })
      .split("\0")
      .filter(Boolean);
    const tier = classifyChangedPaths(changed);
    const output = process.env.GITHUB_OUTPUT;
    if (output) await appendFile(output, `tier=${tier}\n`, { mode: 0o600 });
    process.stdout.write(`CI validation tier: ${tier} (${changed.length} changed paths)\n`);
  } catch (error) {
    if (process.env.GITHUB_OUTPUT) await appendFile(process.env.GITHUB_OUTPUT, "tier=integral\n", { mode: 0o600 });
    process.stderr.write(`CI risk classification failed closed: ${error instanceof Error ? error.message : "unknown error"}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();

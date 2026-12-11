import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const result = spawnSync("pdftotext", ["-v"], { encoding: "utf8" });
assert.equal(result.error, undefined, "Install Poppler's pdftotext utility (poppler-utils on Ubuntu; poppler on macOS).");
assert.equal(result.status, 0, "pdftotext must run successfully before report export tests.");
const version = `${result.stdout}${result.stderr}`.split(/\r?\n/).find((line) => line.includes("pdftotext")) ?? "pdftotext available";
process.stdout.write(`${version}\n`);

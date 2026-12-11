import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTypeScript from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTypeScript,
  {
    files: ["tests/qr004-auth-matrix.local.integration.mjs", "tests/reports-export-lease.local.integration.mjs", "tests/helpers/pdf-text.mjs"],
    rules: { "no-undef": "error" },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

export default defineConfig([
  ...nextVitals,
  ...nextTs,
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
  // The browser tests each start with the same block of page helpers and use only some of them.
  { files: ["e2e/**/*.mjs"], rules: { "@typescript-eslint/no-unused-vars": "off" } },
]);

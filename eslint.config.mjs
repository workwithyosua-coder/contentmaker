import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // the browser-test scripts and mocks are plain CommonJS run by Node (node tests/e2e/x.cjs)
  {
    files: ["**/*.cjs"],
    languageOptions: { sourceType: "commonjs" },
    rules: { "@typescript-eslint/no-require-imports": "off" },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Remotion bundles and renders (npx remotion still / render write here)
    "video/out/**",
    // browser-test screenshots and logs
    "tests/e2e/output/**",
  ]),
]);

export default eslintConfig;

import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Enforce unidirectional transport boundaries: API routes must call domain services, not Server Actions.
  {
    files: ["app/api/**/*.{ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["@/app/actions/*", "../actions/*", "../../actions/*"],
              message: "API routes must not import Server Actions; extract shared logic into lib/services/.",
            },
            {
              group: ["@/utils/supabase/admin"],
              message: "Use utils/supabase/storage.ts or storage-io.ts instead of calling createAdminClient() directly.",
            },
          ],
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;

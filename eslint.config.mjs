import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const moduleBoundary = {
  group: ["@/modules/*/*"],
  message: "Import a module through its index.ts (@/modules/<name>).",
};
const serviceRole = {
  group: ["**/lib/supabase/admin", "@/lib/supabase/admin"],
  message: "The service-role client bypasses RLS. Only platform, webhooks and jobs may import it.",
};
// The only places allowed to use the service-role client.
const serviceRoleImporters = [
  "src/lib/supabase/admin.ts",
  "src/modules/platform/**",
  "src/app/api/webhooks/**",
  "src/app/api/cron/**",
  // ADR 0020: the public Mercado Pago checkout, one file.
  "src/modules/sites/checkout-server.ts",
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: serviceRoleImporters,
    rules: { "no-restricted-imports": ["error", { patterns: [moduleBoundary, serviceRole] }] },
  },
  {
    files: serviceRoleImporters,
    rules: { "no-restricted-imports": ["error", { patterns: [moduleBoundary] }] },
  },
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;

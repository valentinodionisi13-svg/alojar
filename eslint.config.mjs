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

// ---- Session endings -------------------------------------------------------------------------------------------
// Two different ways to end a session, each reachable from its own area only:
//   local  (this browser): endSessionHere()  <- signOutPanel (app.), signOutGuest (cuenta. and property sites)
//   global (every device): endAllSessions()  <- signOutPlatform (admin.)
// Nothing outside the two helper files may call `.signOut`. The restrictions look at NAMES, not at module paths, so alias
// imports, relative imports and barrels are all covered. The one path-based rule is the global helper file, which no
// other module may import by any path.
//
// What the name rules see (ADR 0027): a name written as an identifier or as a STATIC literal, in an import, a re-export,
// a member access (`ns.name`, `ns["name"]`, ``ns[`name`]``, with `?.` too) or a destructuring pattern (`{ name }`,
// `{ ["name"]: x }`, ``{ [`name`]: x }``).
// What they do NOT see: names built at run time (`Reflect.get`, `"sign" + "Out"`, a variable holding the key), an alias
// of `.auth` indexed dynamically, raw HTTP to the Auth `/logout` endpoint, `export *` through a file that is itself
// allowed to use the name, code outside src/, e2e/ and scripts/, and files named `*.test.ts(x)` (exempt on purpose).
// This is a guard against honest mistakes, not a security boundary: the real control is review plus the tests.
const globalSignOut = {
  group: ["**/sign-out-global", "@/lib/supabase/sign-out-global"],
  message: "Global sign-out ends every session of the account. Only the platform module (admin.) may use it.",
};
const signOutHelpers = ["src/lib/supabase/sign-out.ts", "src/lib/supabase/sign-out-global.ts"];
const tests = "**/*.test.{ts,tsx}";
const signOutMessage = "Do not call signOut directly: use endSessionHere() (src/lib/supabase/sign-out.ts) or, in the platform module only, endAllSessions().";

/** A name used to reach something: `x.name`, `x["name"]`, ``x[`name`]`` and the same as a destructuring key. */
const accessSelectors = (name, message) => [
  { selector: `MemberExpression[property.name='${name}']`, message },
  { selector: `MemberExpression[computed=true] > Literal.property[value='${name}']`, message },
  { selector: `MemberExpression[computed=true] > TemplateLiteral.property[expressions.length=0][quasis.0.value.cooked='${name}']`, message },
  { selector: `ObjectPattern > Property[key.name='${name}']`, message },
  { selector: `ObjectPattern > Property[key.value='${name}']`, message },
  { selector: `ObjectPattern > Property[computed=true] > TemplateLiteral.key[expressions.length=0][quasis.0.value.cooked='${name}']`, message },
];
/** A name brought in from another file: import (identifier or string-literal name) and re-export. */
const bringInSelectors = (name, message) => [
  { selector: `ImportSpecifier[imported.name='${name}']`, message },
  { selector: `ImportSpecifier[imported.value='${name}']`, message },
  { selector: `ExportSpecifier[local.name='${name}']`, message },
  { selector: `ExportSpecifier[local.value='${name}']`, message },
];
const banName = (name, message) => [...bringInSelectors(name, message), ...accessSelectors(name, message)];
const rawSignOut = [
  // Any static spelling of `.signOut` (aliases, destructuring, optional chaining, bracket access with a literal).
  ...accessSelectors("signOut", signOutMessage),
  { selector: "MemberExpression[computed=true][object.property.name='auth']", message: "Do not index `.auth` dynamically: sign-out must go through the helpers." },
  // Dynamic imports are not covered by no-restricted-imports.
  { selector: "ImportExpression[source.value=/sign-out/]", message: "Do not load the sign-out helpers dynamically." },
];
const noLocalHelper = banName("endSessionHere", "endSessionHere() belongs to the auth and guest-accounts modules (through signOutPanel / signOutGuest).");
const noGlobalHelper = banName("endAllSessions", "endAllSessions() ends every session and belongs to the platform module only.");
const noPlatformAction = banName("signOutPlatform", "signOutPlatform is global and belongs to the administrative area (src/app/platform) only.");
const noPanelAction = banName("signOutPanel", "The administrative area signs out with signOutPlatform (global), never with a local sign-out.");
const noGuestAction = banName("signOutGuest", "The administrative area signs out with signOutPlatform (global), never with a local sign-out.");

const signOutFiles = ["src/**/*.{ts,tsx}", "e2e/**/*.ts", "scripts/**/*.{ts,mjs,js}"];
const authModules = ["src/modules/auth/**/*.{ts,tsx}", "src/modules/guest-accounts/**/*.{ts,tsx}"];
const platformModule = ["src/modules/platform/**/*.{ts,tsx}"];
const adminRoutes = ["src/app/platform/**/*.{ts,tsx}"];
const restrictSyntax = (files, selectors) => ({
  files,
  ignores: [...signOutHelpers, tests],
  rules: { "no-restricted-syntax": ["error", ...selectors] },
});

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx}"],
    ignores: serviceRoleImporters,
    rules: { "no-restricted-imports": ["error", { patterns: [moduleBoundary, serviceRole, globalSignOut] }] },
  },
  {
    files: serviceRoleImporters,
    rules: { "no-restricted-imports": ["error", { patterns: [moduleBoundary, globalSignOut] }] },
  },
  // The platform module is the one place that may import the global helper (admin.). Later blocks win over earlier ones.
  {
    files: platformModule,
    rules: { "no-restricted-imports": ["error", { patterns: [moduleBoundary] }] },
  },
  // Name-based restrictions, from the general case to the specific areas (the last matching block wins).
  restrictSyntax(signOutFiles, [...rawSignOut, ...noLocalHelper, ...noGlobalHelper, ...noPlatformAction]),
  restrictSyntax(authModules, [...rawSignOut, ...noGlobalHelper, ...noPlatformAction]),
  restrictSyntax(platformModule, [...rawSignOut, ...noLocalHelper, ...noPanelAction, ...noGuestAction]),
  restrictSyntax(adminRoutes, [...rawSignOut, ...noLocalHelper, ...noGlobalHelper, ...noPanelAction, ...noGuestAction]),
  globalIgnores([".next/**", "out/**", "build/**", "next-env.d.ts"]),
]);

export default eslintConfig;

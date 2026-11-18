import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

// The protection against stray sign-outs is an ESLint rule (eslint.config.mjs). These tests run the REAL project config
// over small snippets, as if each snippet were a file at the given path, and check that it is accepted or rejected.
const eslint = new ESLint({ cwd: process.cwd() });

async function problems(code: string, filePath: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath });
  return result.messages.filter((m) => m.severity === 2 && m.ruleId !== null).map((m) => `${m.ruleId}: ${m.message}`);
}
const APP_FILE = "src/modules/bookings/actions.ts";
const wrap = (body: string) => `import type { SupabaseClient } from "@supabase/supabase-js";\nexport async function f(supabase: SupabaseClient) {\n  ${body}\n}\n`;

describe("direct signOut calls are rejected outside the helpers", () => {
  const rejected: Record<string, string> = {
    "direct call, local scope": `await supabase.auth.signOut({ scope: "local" });`,
    "direct call, default (global) scope": `await supabase.auth.signOut();`,
    "direct call, explicit global scope": `await supabase.auth.signOut({ scope: "global" });`,
    "alias of the auth object": `const a = supabase.auth; await a.signOut();`,
    "alias of the method": `const out = supabase.auth.signOut; await out.call(supabase.auth);`,
    "destructuring from auth": `const { signOut } = supabase.auth; await signOut();`,
    "nested destructuring": `const { auth: { signOut } } = supabase; await signOut();`,
    "destructuring with rename": `const { signOut: leave } = supabase.auth; await leave();`,
    "destructuring with a string key": `const { ["signOut"]: leave } = supabase.auth; await leave();`,
    "optional chaining": `await supabase.auth?.signOut();`,
    "bracket access, literal": `await supabase.auth["signOut"]();`,
    "bracket access, template literal": "await supabase.auth[`signOut`]();",
    "bracket access, variable key": `const k = "signOut"; await supabase.auth[k]();`,
    "any client name": `const c = await makeClient(); await c.auth.signOut({ scope: "local" });`,
  };
  for (const [name, body] of Object.entries(rejected)) {
    it(`rejects: ${name}`, async () => {
      expect((await problems(wrap(body), APP_FILE)).length).toBeGreaterThan(0);
    });
  }

  it("rejects it in e2e and scripts too", async () => {
    expect((await problems(wrap(`await supabase.auth.signOut();`), "e2e/helpers.ts")).length).toBeGreaterThan(0);
    expect((await problems(wrap(`await supabase.auth.signOut();`), "scripts/anything.ts")).length).toBeGreaterThan(0);
  });

  it("rejects it inside the platform module as well (it must use endAllSessions)", async () => {
    expect((await problems(wrap(`await supabase.auth.signOut();`), "src/modules/platform/actions.ts")).length).toBeGreaterThan(0);
  });

  it("accepts the two helper files, which are the only authorized callers", async () => {
    const call = wrap(`await supabase.auth.signOut({ scope: "local" });`);
    expect(await problems(call, "src/lib/supabase/sign-out.ts")).toEqual([]);
    expect(await problems(call, "src/lib/supabase/sign-out-global.ts")).toEqual([]);
  });

  it("does not trip on unrelated code (the UI label key and our own action names)", async () => {
    const code = `import { signOutPanel } from "@/modules/auth";\nexport const label = (t: (k: string) => string) => t("signOut");\nexport const action = signOutPanel;\n`;
    expect(await problems(code, "src/app/dashboard/(panel)/layout.tsx")).toEqual([]);
  });
});

// Each row: the name, how it can be imported (alias, relative, from another module), who may and who may not.
// Every "blocked" and every "allowed" file is checked with the real project configuration.
const ADMIN = "src/app/platform/(panel)/layout.tsx";
const ADMIN_PAGE = "src/app/platform/(panel)/organizaciones/page.tsx";
const DASHBOARD = "src/app/dashboard/(panel)/layout.tsx";
const SITES = "src/app/sites/[domain]/reservar/page.tsx";
const AUTH_MODULE = "src/modules/auth/actions.ts";
const GUEST_MODULE = "src/modules/guest-accounts/actions.ts";
const PLATFORM_MODULE = "src/modules/platform/actions.ts";
const OTHER_MODULE = "src/modules/bookings/actions.ts";
const OTHER_LIB = "src/lib/supabase/other.ts";
const use = (name: string, from: string) => `import { ${name} } from "${from}";\nexport const used = ${name};\n`;

type Row = { name: string; specifiers: string[]; blocked: string[]; allowed: string[] };
const matrix: Row[] = [
  {
    name: "signOutPanel",
    specifiers: ["@/modules/auth", "../../../modules/auth", "../../../modules/auth/actions", "../../../../modules/auth", "../auth"],
    blocked: [ADMIN, ADMIN_PAGE, PLATFORM_MODULE],
    allowed: [DASHBOARD, SITES],
  },
  {
    name: "signOutGuest",
    specifiers: ["@/modules/guest-accounts", "../../../modules/guest-accounts", "../../../modules/guest-accounts/actions", "../guest-accounts"],
    blocked: [ADMIN, ADMIN_PAGE, PLATFORM_MODULE],
    allowed: [DASHBOARD, SITES],
  },
  {
    name: "signOutPlatform",
    specifiers: ["@/modules/platform", "../../../modules/platform", "../../../modules/platform/actions", "../platform"],
    blocked: [DASHBOARD, SITES, AUTH_MODULE, GUEST_MODULE, OTHER_MODULE, OTHER_LIB],
    allowed: [ADMIN, ADMIN_PAGE, PLATFORM_MODULE],
  },
  {
    name: "endAllSessions",
    specifiers: ["@/lib/supabase/sign-out-global", "../../lib/supabase/sign-out-global", "../supabase/sign-out-global", "./sign-out-global"],
    blocked: [DASHBOARD, SITES, ADMIN, ADMIN_PAGE, AUTH_MODULE, GUEST_MODULE, OTHER_MODULE, OTHER_LIB],
    allowed: [PLATFORM_MODULE],
  },
  {
    name: "endSessionHere",
    specifiers: ["@/lib/supabase/sign-out", "../../lib/supabase/sign-out", "../supabase/sign-out", "./sign-out"],
    blocked: [DASHBOARD, SITES, ADMIN, ADMIN_PAGE, PLATFORM_MODULE, OTHER_MODULE, OTHER_LIB],
    allowed: [AUTH_MODULE, GUEST_MODULE],
  },
];

describe("who may use each sign-out piece, by alias and by relative path", () => {
  for (const row of matrix) {
    for (const specifier of row.specifiers) {
      it(`${row.name} from "${specifier}"`, async () => {
        for (const file of row.blocked) {
          expect((await problems(use(row.name, specifier), file)).length, `${file} must be blocked`).toBeGreaterThan(0);
        }
        // "Allowed" only means this restriction does not fire: a specifier that cannot exist for that file is skipped.
        for (const file of row.allowed) {
          const rules = (await problems(use(row.name, specifier), file)).filter((m) => /no-restricted/.test(m));
          expect(rules, `${file} must be allowed`).toEqual([]);
        }
      });
    }
  }

  it("the names are caught when brought in by renamed import, namespace member, re-export, destructuring or dynamic import", async () => {
    const variants: [string, string][] = [
      ["renamed import", `import { signOutPlatform as leave } from "../../../modules/platform";\nexport const a = leave;\n`],
      ["namespace import", `import * as p from "../../../modules/platform";\nexport const a = p.signOutPlatform;\n`],
      ["re-export", `export { signOutPlatform } from "../../../modules/platform";\n`],
      ["destructured dynamic import", `export async function f() {\n  const { signOutPlatform } = await import("../../../modules/platform");\n  return signOutPlatform;\n}\n`],
      ["dynamic import of the global helper", `export async function f() {\n  return import("../../lib/supabase/sign-out-global");\n}\n`],
      ["dynamic import of the local helper", `export async function f() {\n  return import("../../lib/supabase/sign-out");\n}\n`],
    ];
    for (const [label, code] of variants) {
      expect((await problems(code, DASHBOARD)).length, `${label} in the panel`).toBeGreaterThan(0);
    }
    const adminVariants: [string, string][] = [
      ["renamed", `import { signOutPanel as leave } from "../../../modules/auth";\nexport const a = leave;\n`],
      ["namespace", `import * as m from "../../../modules/auth";\nexport const a = m.signOutPanel;\n`],
      ["re-export of the guest action", `export { signOutGuest } from "../../../modules/guest-accounts";\n`],
    ];
    for (const [label, code] of adminVariants) {
      expect((await problems(code, ADMIN)).length, `${label} in admin`).toBeGreaterThan(0);
    }
  });

  it("the helper files themselves and the definitions of the actions are not flagged", async () => {
    expect(await problems(`export async function signOutPlatform() {}\n`, PLATFORM_MODULE)).toEqual([]);
    expect(await problems(`export { signOutPlatform } from "./actions";\n`, "src/modules/platform/index.ts")).toEqual([]);
    expect(await problems(`export { signOutPanel } from "./actions";\n`, "src/modules/auth/index.ts")).toEqual([]);
  });
});

// Static literal keys (ADR 0027): `ns["name"]`, ``ns[`name`]``, `ns?.["name"]`, `{ ["name"]: x }`, `import { "name" as x }`.
// Each case below was an accepted bypass before it was fixed; each must now be rejected where the name is forbidden
// and still accepted where the name is allowed.
describe("static literal keys are treated like identifiers", () => {
  const ns = (name: string, from: string) => `import * as ns from "${from}";\n`;
  type Case = { label: string; code: (name: string, from: string) => string };
  const cases: Case[] = [
    { label: 'member access with a string literal: ns["name"]', code: (n, f) => `${ns(n, f)}export const a = ns["${n}"];\n` },
    { label: "member access with a template literal: ns[`name`]", code: (n, f) => `${ns(n, f)}export const a = ns[\`${n}\`];\n` },
    { label: 'optional member access: ns?.["name"]', code: (n, f) => `${ns(n, f)}export const a = ns?.["${n}"];\n` },
    { label: 'destructuring with a computed literal key: { ["name"]: x }', code: (n, f) => `${ns(n, f)}export const { ["${n}"]: x } = ns;\n` },
    { label: 'destructuring with a string key: { "name": x }', code: (n, f) => `${ns(n, f)}export const { "${n}": x } = ns;\n` },
    { label: "destructuring with a template key: { [`name`]: x }", code: (n, f) => `${ns(n, f)}export const { [\`${n}\`]: x } = ns;\n` },
    { label: 'import with a string-literal name: import { "name" as x }', code: (n, f) => `import { "${n}" as x } from "${f}";\nexport const a = x;\n` },
    { label: 're-export with a string-literal name: export { "name" as x }', code: (n, f) => `export { "${n}" as x } from "${f}";\n` },
    { label: 'literal access on a dynamic import: (await import(f))["name"]', code: (n, f) => `export async function g() {\n  const m = await import("${f}");\n  return m["${n}"];\n}\n` },
  ];
  const names: { name: string; from: string; blocked: string[]; allowed: string[] }[] = [
    { name: "signOutPlatform", from: "../../../modules/platform", blocked: [DASHBOARD, SITES, AUTH_MODULE, GUEST_MODULE, OTHER_MODULE], allowed: [ADMIN, PLATFORM_MODULE] },
    { name: "signOutPanel", from: "../../../modules/auth", blocked: [ADMIN, ADMIN_PAGE, PLATFORM_MODULE], allowed: [DASHBOARD, SITES] },
    { name: "signOutGuest", from: "../../../modules/guest-accounts", blocked: [ADMIN, ADMIN_PAGE, PLATFORM_MODULE], allowed: [DASHBOARD, SITES] },
    { name: "endSessionHere", from: "../../lib/supabase/sign-out", blocked: [DASHBOARD, SITES, ADMIN, PLATFORM_MODULE, OTHER_MODULE], allowed: [AUTH_MODULE, GUEST_MODULE] },
    { name: "endAllSessions", from: "../../lib/supabase/sign-out-global", blocked: [DASHBOARD, SITES, ADMIN, AUTH_MODULE, GUEST_MODULE, OTHER_MODULE], allowed: [PLATFORM_MODULE] },
  ];
  for (const { name, from, blocked, allowed } of names) {
    for (const c of cases) {
      it(`${name}: ${c.label}`, async () => {
        const code = c.code(name, from);
        for (const file of blocked) {
          const rules = (await problems(code, file)).filter((m) => m.startsWith("no-restricted-syntax"));
          expect(rules.length, `${file} must reject it`).toBeGreaterThan(0);
        }
        for (const file of allowed) {
          // Loading either helper file with import() is rejected everywhere on purpose (separate rule, tested above), so
          // that message is not what this case is about.
          const rules = (await problems(code, file))
            .filter((m) => m.startsWith("no-restricted-syntax"))
            .filter((m) => !m.includes("Do not load the sign-out helpers dynamically"));
          expect(rules, `${file} must accept it`).toEqual([]);
        }
      });
    }
  }

  it("`.signOut` itself, written with a literal or template key, also on an alias of `.auth`", async () => {
    const forms = [
      `await supabase.auth["signOut"]();`,
      "await supabase.auth[`signOut`]();",
      `const a = supabase.auth; await a["signOut"]();`,
      "const a = supabase.auth; await a[`signOut`]();",
      `const { ["signOut"]: leave } = supabase.auth; await leave();`,
      "const { [`signOut`]: leave } = supabase.auth; await leave();",
    ];
    for (const body of forms) expect((await problems(wrap(body), APP_FILE)).length, body).toBeGreaterThan(0);
  });

  it("an unrelated literal is not flagged", async () => {
    const code = `export const pick = (o: Record<string, string>) => o["signOutLabel"];\nexport const t2 = (t: (k: string) => string) => t("signOut");\n`;
    expect(await problems(code, DASHBOARD)).toEqual([]);
  });
});

describe("the platform module cannot use the local sign-out actions (alias and relative)", () => {
  const forbidden: [string, string][] = [
    ["signOutPanel", "@/modules/auth"],
    ["signOutPanel", "../auth"],
    ["signOutPanel", "../../modules/auth"],
    ["signOutPanel", "../auth/actions"],
    ["signOutGuest", "@/modules/guest-accounts"],
    ["signOutGuest", "../guest-accounts"],
    ["signOutGuest", "../../modules/guest-accounts"],
    ["signOutGuest", "../guest-accounts/actions"],
  ];
  for (const [name, from] of forbidden) {
    for (const file of ["src/modules/platform/screens.tsx", PLATFORM_MODULE, "src/modules/platform/index.ts"]) {
      it(`${file} imports ${name} from "${from}"`, async () => {
        const rules = (await problems(use(name, from), file)).filter((m) => m.startsWith("no-restricted-syntax"));
        expect(rules.length).toBeGreaterThan(0);
      });
    }
  }

  it("keeps what the platform module IS allowed to use: signOutPlatform and endAllSessions", async () => {
    const own = `import { endAllSessions } from "../../lib/supabase/sign-out-global";\nexport async function signOutPlatform() {\n  return endAllSessions;\n}\n`;
    expect((await problems(own, PLATFORM_MODULE)).filter((m) => /no-restricted/.test(m))).toEqual([]);
    const viaAlias = `import { endAllSessions } from "@/lib/supabase/sign-out-global";\nexport const a = endAllSessions;\n`;
    expect((await problems(viaAlias, PLATFORM_MODULE)).filter((m) => /no-restricted/.test(m))).toEqual([]);
  });

  it("still rejects a direct signOut and the local helper inside the platform module", async () => {
    expect((await problems(wrap(`await supabase.auth.signOut();`), PLATFORM_MODULE)).length).toBeGreaterThan(0);
    expect((await problems(use("endSessionHere", "../../lib/supabase/sign-out"), PLATFORM_MODULE)).length).toBeGreaterThan(0);
  });
});

// These are NOT caught by the lint rules. They are listed here, and in ADR 0027, so nobody takes the rules for a
// security boundary. If one of them becomes caught, this test fails: update the ADR and move the case to a rejection test.
describe("known limits of the sign-out lint rules (documented in ADR 0027): these are NOT rejected", () => {
  const typedAuth = `declare const s: { auth: Record<string, () => Promise<void>> };\n`;
  const limits: Record<string, [string, string]> = {
    "a key built at run time (concatenation)": [typedAuth + `export async function f() {\n  const a = s.auth;\n  await a["sign" + "Out"]();\n}\n`, DASHBOARD],
    "Reflect.get with the name as text": [typedAuth + `export async function f() {\n  await Reflect.get(s.auth, "signOut")();\n}\n`, DASHBOARD],
    "a key held in a variable on an alias of auth": [typedAuth + `export async function f() {\n  const a = s.auth;\n  const k = "signOut";\n  await a[k]();\n}\n`, DASHBOARD],
    "a manual HTTP call to the Auth logout endpoint": [`export async function f() {\n  await fetch("https://example.test/auth/v1/logout?scope=global", { method: "POST" });\n}\n`, DASHBOARD],
    "a file outside src/, e2e/ and scripts/": [typedAuth + `export async function f() {\n  await s.auth.signOut();\n}\n`, "some-root-file.ts"],
    "a *.test.ts file (exempt on purpose)": [typedAuth + `export async function f() {\n  await s.auth.signOut();\n}\n`, "src/foo/helper.test.ts"],
  };
  for (const [label, [code, file]] of Object.entries(limits)) {
    it(`not rejected: ${label}`, async () => {
      const rules = (await problems(code, file)).filter((m) => /no-restricted/.test(m));
      expect(rules).toEqual([]);
    });
  }
});

describe("existing restrictions keep working", () => {
  it("module boundary: a deep import through the alias is still rejected, the module index is accepted", async () => {
    expect((await problems(use("x", "@/modules/auth/actions"), OTHER_MODULE)).length).toBeGreaterThan(0);
    expect(await problems(use("LoginScreen", "@/modules/auth"), DASHBOARD)).toEqual([]);
  });

  it("service role: only the allowed places may import the admin client, by alias or by relative path", async () => {
    for (const specifier of ["@/lib/supabase/admin", "../../lib/supabase/admin", "../../../lib/supabase/admin"]) {
      expect((await problems(use("createAdminClient", specifier), DASHBOARD)).length, specifier).toBeGreaterThan(0);
      expect((await problems(use("createAdminClient", specifier), ADMIN)).length, specifier).toBeGreaterThan(0);
      expect((await problems(use("createAdminClient", specifier), AUTH_MODULE)).length, specifier).toBeGreaterThan(0);
    }
    for (const file of [PLATFORM_MODULE, "src/app/api/webhooks/mercadopago/route.ts"]) {
      const rules = (await problems(use("createAdminClient", "@/lib/supabase/admin"), file)).filter((m) => /no-restricted/.test(m));
      expect(rules, file).toEqual([]);
    }
  });
});

describe("the real files", () => {
  it("the administrative layout uses the global action and the panel layout the local one", async () => {
    const { readFileSync } = await import("node:fs");
    const admin = readFileSync("src/app/platform/(panel)/layout.tsx", "utf8");
    const panel = readFileSync("src/app/dashboard/(panel)/layout.tsx", "utf8");
    expect(admin).toContain("signOutPlatform");
    expect(admin).not.toMatch(/signOutPanel|signOutGuest/);
    expect(panel).toContain("signOutPanel");
    expect(panel).not.toContain("signOutPlatform");
  });
});

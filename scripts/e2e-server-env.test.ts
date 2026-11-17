// The server of the browser tests must not be able to use real credentials, whatever the operator has in the shell or in
// .env* files. These tests plant FAKE canary values (never real ones) in both places and check, with the same loader
// Next.js uses (@next/env), what the server would end up with. Nothing here talks to the network.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  buildBrowserEnvironment,
  buildServerEnvironment,
  E2E_PORT,
  envFileKeys,
  type FileIo,
  NEUTRALIZED,
  PINNED_PUBLIC,
  TARGET_VARIABLES,
} from "../e2e/server-env";
import { resolveE2eTarget } from "../e2e/target-guard";

vi.mock("server-only", () => ({}));

const root = fileURLToPath(new URL("..", import.meta.url));
const MARK = "CANARY-FAKE-DO-NOT-USE";
const LOCAL = { url: "http://127.0.0.1:54321", key: "sb_publishable_local_test_key" };
const nextEnvLoader = path.join(root, "node_modules/@next/env/dist/index.js");

// Fake credentials in every place the real ones could come from.
const shellCanaries: Record<string, string> = {
  SUPABASE_SECRET_KEY: `${MARK}-shell-supabase`,
  SUPABASE_SERVICE_ROLE_KEY: `${MARK}-shell-service-role`,
  RESEND_API_KEY: `${MARK}-shell-resend`,
  MERCADOPAGO_APP_ID: `${MARK}-shell-mp-app`,
  MERCADOPAGO_CLIENT_SECRET: `${MARK}-shell-mp-secret`,
  MERCADOPAGO_WEBHOOK_SECRET: `${MARK}-shell-mp-webhook`,
  PAYMENT_TOKEN_KEY: `${MARK}-shell-token-key`,
  TURNSTILE_SECRET_KEY: `${MARK}-shell-turnstile`,
  CRON_SECRET: `${MARK}-shell-cron`,
  SOME_FUTURE_PROVIDER_TOKEN: `${MARK}-shell-unknown`,
  AWS_SECRET_ACCESS_KEY: `${MARK}-shell-aws`,
  GITHUB_TOKEN: `${MARK}-shell-github`,
  NODE_OPTIONS: `--require /nonexistent/${MARK}.js`,
  NEXT_PUBLIC_SUPABASE_URL: "https://canary-from-shell.example.com",
};
const parentEnv: Record<string, string | undefined> = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  ...shellCanaries,
};

// The same names, and some the application has never heard of, in every file Next.js can read.
const fileContents: Record<string, string> = {
  ".env": [
    `ACME_FUTURE_PROVIDER_TOKEN=${MARK}-file-unknown`,
    `export RESEND_API_KEY="${MARK}-file-resend"`,
    `SUPABASE_SECRET_KEY: ${MARK}-file-colon-style`,
    `ACME_COLON_STYLE_TOKEN: ${MARK}-file-colon-unknown`,
    `export ACME_EXPORT_STYLE_TOKEN=${MARK}-file-export-unknown`,
    "# a comment line",
    `MULTILINE_SECRET="first line\nsecond line ${MARK}"`,
    `NEXT_PUBLIC_BRAND_NAME=${MARK}-brand`,
    `NEXT_PUBLIC_SUPABASE_URL=https://${MARK.toLowerCase()}.example.com`,
    `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${MARK}-publishable`,
    `EMAIL_FROM=${MARK}@example.com`,
    `PATH=/canary/${MARK}`,
  ].join("\n"),
  ".env.local": [
    `SUPABASE_SECRET_KEY=${MARK}-local-supabase`,
    `RESEND_API_KEY=${MARK}-local-resend`,
    `MERCADOPAGO_CLIENT_SECRET=${MARK}-local-mp`,
    `PAYMENT_TOKEN_KEY=${MARK}-local-token`,
    `TURNSTILE_SECRET_KEY=${MARK}-local-turnstile`,
    `CRON_SECRET=${MARK}-local-cron`,
    `NEXT_PUBLIC_TURNSTILE_SITE_KEY=${MARK}-site-key`,
    `NODE_ENV=production`,
  ].join("\r\n"),
  ".env.development": `DEV_ONLY_SECRET=${MARK}-dev\nNEXT_PUBLIC_ROOT_DOMAIN=${MARK.toLowerCase()}.example.com`,
  ".env.development.local": `DEV_LOCAL_SECRET=${MARK}-dev-local\nSUPABASE_SERVICE_ROLE_KEY=${MARK}-dev-local-service`,
  ".env.test": `TEST_MODE_SECRET=${MARK}-test`,
  ".env.test.local": `TEST_LOCAL_SECRET=${MARK}-test-local`,
  ".env.production": `PROD_ONLY_SECRET=${MARK}-prod`,
  ".env.production.local": `PROD_LOCAL_SECRET=${MARK}-prod-local\nMERCADOPAGO_WEBHOOK_SECRET=${MARK}-prod-mp-webhook`,
};

let fixture: string;
beforeAll(() => {
  fixture = mkdtempSync(path.join(tmpdir(), "e2e-server-env-"));
  for (const [name, contents] of Object.entries(fileContents)) writeFileSync(path.join(fixture, name), contents);
  writeFileSync(path.join(fixture, "not-an-env-file.txt"), `UNRELATED=${MARK}`);
  mkdirSync(path.join(fixture, ".env.directory")); // Next.js skips anything that is not a file
});
afterAll(() => rmSync(fixture, { recursive: true, force: true }));

/**
 * What a process holds after Next.js's own env loader ran in `dir` with `childEnv`: only names and public settings are
 * reported, never a secret value. `leaked` lists every variable whose value contains a canary.
 */
function afterNextLoadsEnv(dir: string, childEnv: Record<string, string>, nodeEnvTest = false) {
  const probe = `
    const { loadEnvConfig } = require(${JSON.stringify(nextEnvLoader)});
    loadEnvConfig(${JSON.stringify(dir)}, ${nodeEnvTest ? "false" : "true"}, { info() {}, error() {} });
    const e = process.env;
    console.log(JSON.stringify({
      leaked: Object.keys(e).filter((k) => String(e[k]).includes(${JSON.stringify(MARK)})).sort(),
      names: Object.keys(e).sort(),
      pinned: { brand: e.NEXT_PUBLIC_BRAND_NAME, root: e.NEXT_PUBLIC_ROOT_DOMAIN, url: e.NEXT_PUBLIC_SUPABASE_URL, key: e.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY, from: e.EMAIL_FROM, path: e.PATH === ${JSON.stringify(parentEnv.PATH)} },
    }));
  `;
  const run = spawnSync(process.execPath, ["-e", probe], { env: childEnv as NodeJS.ProcessEnv, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`probe failed: ${run.stderr.slice(0, 300)}`);
  return JSON.parse(run.stdout) as { leaked: string[]; names: string[]; pinned: Record<string, string | boolean> };
}

describe("the test server environment is built from nothing", () => {
  const built = () => buildServerEnvironment({ parent: parentEnv, target: LOCAL, projectDir: fixture });

  it("holds no canary: nothing from the shell and nothing from any .env* file", () => {
    const leaked = Object.entries(built()).filter(([, value]) => value.includes(MARK)).map(([name]) => name);
    expect(leaked).toEqual([]);
  });

  it("does not inherit the shell: NODE_OPTIONS, tokens and unknown variables stay behind", () => {
    const env = built();
    for (const name of ["NODE_OPTIONS", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "SOME_FUTURE_PROVIDER_TOKEN"]) {
      expect(env[name] ?? "").toBe("");
    }
    expect(env.PATH).toBe(parentEnv.PATH);
    expect(env.HOME).toBe(parentEnv.HOME);
  });

  it("neutralizes every variable that any .env* file defines, including unknown ones, all modes, any syntax", () => {
    const env = built();
    for (const name of ["ACME_FUTURE_PROVIDER_TOKEN", "ACME_COLON_STYLE_TOKEN", "ACME_EXPORT_STYLE_TOKEN", "MULTILINE_SECRET", "DEV_ONLY_SECRET", "DEV_LOCAL_SECRET", "TEST_MODE_SECRET", "TEST_LOCAL_SECRET", "PROD_ONLY_SECRET", "PROD_LOCAL_SECRET"]) {
      expect(env, name).toHaveProperty(name, "");
    }
    // `export KEY=`, `KEY: value` and CRLF files are read like Next.js reads them.
    expect(env.RESEND_API_KEY).toBe("");
    expect(env.SUPABASE_SECRET_KEY).toBe("");
    expect(env.CRON_SECRET).toBe("");
  });

  it("gives the server the validated local target and the pinned public settings, and nothing else public", () => {
    const env = built();
    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe(LOCAL.url);
    expect(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).toBe(LOCAL.key);
    for (const [name, value] of Object.entries(PINNED_PUBLIC)) expect(env[name]).toBe(value);
    expect(env.NODE_ENV).toBe("development");
    expect(env.NEXT_TELEMETRY_DISABLED).toBe("1");
  });

  it("a file cannot replace PATH, and a missing shell value does not appear out of nowhere", () => {
    expect(built().PATH).toBe(parentEnv.PATH);
    expect(buildServerEnvironment({ parent: {}, target: LOCAL, projectDir: fixture }).HOME).toBeUndefined();
  });

  it("works for a folder with no .env files at all (a clean CI checkout)", () => {
    const clean = mkdtempSync(path.join(tmpdir(), "e2e-server-env-clean-"));
    try {
      const env = buildServerEnvironment({ parent: { PATH: "/usr/bin", CI: "true", GITHUB_TOKEN: MARK }, target: LOCAL, projectDir: clean });
      expect(env.PATH).toBe("/usr/bin");
      expect(env.CI).toBeUndefined();
      expect(env.GITHUB_TOKEN).toBeUndefined();
      expect(Object.values(env).some((value) => value.includes(MARK))).toBe(false);
      expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe(LOCAL.url);
      for (const name of NEUTRALIZED) expect(env[name]).toBe("");
    } finally {
      rmSync(clean, { recursive: true, force: true });
    }
  });

  it("keeps the folder scan honest: only .env files, files only", () => {
    expect(envFileKeys(fixture)).not.toContain("UNRELATED");
    expect(readdirSync(fixture)).toContain(".env.directory");
    expect(statSync(path.join(fixture, ".env.directory")).isDirectory()).toBe(true);
  });
});

describe("with Next.js's own env loader (@next/env) the server still ends up with no canary", () => {
  const server = () => buildServerEnvironment({ parent: parentEnv, target: LOCAL, projectDir: fixture });

  it("in development mode, which is what `next dev` uses", () => {
    const result = afterNextLoadsEnv(fixture, server());
    expect(result.leaked).toEqual([]);
    expect(result.pinned).toMatchObject({ brand: "Alojar", root: "alojar.localhost", url: LOCAL.url, key: LOCAL.key, from: "no-reply@alojar.localhost", path: true });
  });

  it("in test mode too, in case NODE_ENV ever changes (.env.test files are read there)", () => {
    const env = { ...server(), NODE_ENV: "test" };
    expect(afterNextLoadsEnv(fixture, env, true).leaked).toEqual([]);
  });

  it("in production mode too", () => {
    const env = { ...server(), NODE_ENV: "production" };
    expect(afterNextLoadsEnv(fixture, env).leaked).toEqual([]);
  });

  it("CONTROL: the previous setup (inherit the shell, add three variables) does leak, so this test can see a leak", () => {
    // (NODE_OPTIONS is left out only so the probe itself can start: the previous setup inherited that one too.)
    const previous = { ...Object.fromEntries(Object.entries(parentEnv).filter(([name, v]) => v !== undefined && name !== "NODE_OPTIONS")), NEXT_PUBLIC_ROOT_DOMAIN: "alojar.localhost", NEXT_PUBLIC_SUPABASE_URL: LOCAL.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL.key } as Record<string, string>;
    const { leaked } = afterNextLoadsEnv(fixture, previous);
    expect(leaked).toEqual(expect.arrayContaining(["SUPABASE_SECRET_KEY", "RESEND_API_KEY", "ACME_FUTURE_PROVIDER_TOKEN", "MERCADOPAGO_CLIENT_SECRET", "CRON_SECRET"]));
  });

  it("CONTROL: blanking only the names we know leaves an unknown variable from a file loaded", () => {
    const onlyKnown: Record<string, string> = { PATH: parentEnv.PATH as string, NODE_ENV: "development" };
    for (const name of NEUTRALIZED) onlyKnown[name] = "";
    const { leaked } = afterNextLoadsEnv(fixture, onlyKnown);
    expect(leaked).toContain("ACME_FUTURE_PROVIDER_TOKEN");
  });

  it("every variable Next.js loads from the files is one the scan knew about (same parser)", () => {
    const empty = afterNextLoadsEnv(fixture, { PATH: parentEnv.PATH as string });
    const loadedFromFiles = empty.names.filter((name) => !["PATH", "__NEXT_PROCESSED_ENV"].includes(name));
    expect(loadedFromFiles.length).toBeGreaterThan(10);
    expect(envFileKeys(fixture)).toEqual(expect.arrayContaining(loadedFromFiles));
  });
});

describe("nothing secret can reach the browser", () => {
  it("the NEXT_PUBLIC_* variables of the server are exactly the known public ones, and none holds a canary", () => {
    const env = buildServerEnvironment({ parent: parentEnv, target: LOCAL, projectDir: fixture });
    const publicNames = Object.keys(env).filter((name) => name.startsWith("NEXT_PUBLIC_")).sort();
    // Variables that a file defines under another NEXT_PUBLIC_ name are blank; they carry nothing.
    const withValue = publicNames.filter((name) => env[name] !== "");
    expect(withValue).toEqual(
      ["NEXT_PUBLIC_BRAND_NAME", "NEXT_PUBLIC_ROOT_DOMAIN", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPPORT_WHATSAPP"],
    );
    for (const name of publicNames) expect(env[name]).not.toContain(MARK);
    expect(publicNames.filter((name) => /SECRET|PRIVATE|PASSWORD|SERVICE_ROLE|TOKEN/.test(name))).toEqual([]);
  });

  it("the pinned public settings and the neutralized list share no name", () => {
    for (const name of Object.keys(PINNED_PUBLIC)) expect((NEUTRALIZED as readonly string[]).includes(name)).toBe(false);
    for (const name of TARGET_VARIABLES) expect((NEUTRALIZED as readonly string[]).includes(name)).toBe(false);
  });

  const jwt = (role: string) => `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from(JSON.stringify({ role })).toString("base64url")}.signature`;
  const target = (key: string) => ({ NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321", NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: key });

  it("a secret key in the publishable variable is refused: it would be sent to every browser", () => {
    expect(() => resolveE2eTarget(target("sb_secret_abcdef"))).toThrow(/secret/);
    expect(() => resolveE2eTarget(target(jwt("service_role")))).toThrow(/secret/);
  });

  it("publishable and anon keys are accepted", () => {
    expect(resolveE2eTarget(target("sb_publishable_abcdef")).key).toBe("sb_publishable_abcdef");
    expect(resolveE2eTarget(target(jwt("anon"))).key).toBe(jwt("anon"));
    expect(resolveE2eTarget(target("ci-placeholder")).key).toBe("ci-placeholder");
  });
});

describe("the integrations cannot complete a real operation with that environment", () => {
  const saved = { ...process.env };
  function useServerEnvironment() {
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, buildServerEnvironment({ parent: parentEnv, target: LOCAL, projectDir: fixture }));
  }
  function restore() {
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, saved);
  }

  it("Resend: no key, so no request is made", async () => {
    useServerEnvironment();
    const network = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", network);
    try {
      vi.resetModules();
      const { sendEmail } = await import("@/lib/email");
      const injected = vi.fn(async () => new Response("{}"));
      await expect(sendEmail({ to: "guest@e2e.invalid", subject: "s", text: "t", html: "h" }, "Hotel", injected as unknown as typeof fetch)).resolves.toBe(false);
      await expect(sendEmail({ to: "guest@e2e.invalid", subject: "s", text: "t", html: "h" }, "Hotel")).resolves.toBe(false);
      expect(injected).not.toHaveBeenCalled();
      expect(network).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      restore();
    }
  });

  it("Mercado Pago: not configured, every setting empty", async () => {
    useServerEnvironment();
    try {
      vi.resetModules();
      const { mercadopagoEnv } = await import("@/modules/payments/mercadopago/env");
      expect(mercadopagoEnv.configured).toBe(false);
      expect([mercadopagoEnv.appId, mercadopagoEnv.clientSecret, mercadopagoEnv.webhookSecret, mercadopagoEnv.tokenKey]).toEqual([undefined, undefined, undefined, undefined]);
    } finally {
      restore();
    }
  });

  it("Cloudflare Turnstile: switched off, and no request is made", async () => {
    useServerEnvironment();
    const network = vi.fn(async () => new Response("{}"));
    vi.stubGlobal("fetch", network);
    try {
      vi.resetModules();
      const { turnstileEnabled, verifyTurnstile } = await import("@/lib/turnstile");
      expect(turnstileEnabled()).toBe(false);
      await expect(verifyTurnstile("a-token", "203.0.113.5")).resolves.toBe(true);
      expect(network).not.toHaveBeenCalled();
    } finally {
      vi.unstubAllGlobals();
      restore();
    }
  });

  it("the Supabase service-role client has no key to use", async () => {
    useServerEnvironment();
    try {
      vi.resetModules();
      const { supabaseEnv } = await import("@/lib/supabase/env");
      expect(() => supabaseEnv.secretKey).toThrow(/SUPABASE_SECRET_KEY/);
      expect(supabaseEnv.url).toBe(LOCAL.url);
      expect(supabaseEnv.publishableKey).toBe(LOCAL.key);
    } finally {
      restore();
    }
  });

  it("the pinned public settings are the defaults of src/config/brand.ts", async () => {
    for (const name of Object.keys(process.env)) delete process.env[name];
    try {
      vi.resetModules();
      const { brand } = await import("@/config/brand");
      expect(brand.name).toBe(PINNED_PUBLIC.NEXT_PUBLIC_BRAND_NAME);
      expect(brand.rootDomain).toBe(PINNED_PUBLIC.NEXT_PUBLIC_ROOT_DOMAIN);
      expect(brand.support.whatsapp).toBe(PINNED_PUBLIC.NEXT_PUBLIC_SUPPORT_WHATSAPP);
      expect(brand.email.from).toBe(PINNED_PUBLIC.EMAIL_FROM);
    } finally {
      restore();
    }
  });
});

describe("no variable can be added to the application without being classified for the test server", () => {
  function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) return sources(full);
      return /\.(ts|tsx|mjs|js)$/.test(entry.name) && !/\.test\./.test(entry.name) ? [full] : [];
    });
  }
  const read = [...sources(path.join(root, "src")), path.join(root, "next.config.ts")];
  const referenced = new Set<string>();
  for (const file of read) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/process\.env\.([A-Z][A-Z0-9_]*)/g)) referenced.add(match[1]);
    for (const match of text.matchAll(/process\.env\[\s*["'`]([A-Z][A-Z0-9_]*)["'`]\s*\]/g)) referenced.add(match[1]);
  }
  // The Mercado Pago settings are read through read("NAME").
  for (const match of readFileSync(path.join(root, "src/modules/payments/mercadopago/env.ts"), "utf8").matchAll(/read\("([A-Z0-9_]+)"\)/g)) referenced.add(match[1]);

  const classified = new Set<string>([...Object.keys(PINNED_PUBLIC), ...TARGET_VARIABLES, ...NEUTRALIZED, "NODE_ENV"]);

  it("finds the variables the application reads", () => {
    expect(referenced.size).toBeGreaterThan(10);
    expect(referenced.has("RESEND_API_KEY")).toBe(true);
    expect(referenced.has("MERCADOPAGO_CLIENT_SECRET")).toBe(true);
  });

  it("every one of them is pinned, comes from the validated target, or is neutralized", () => {
    const unclassified = [...referenced].filter((name) => !classified.has(name)).sort();
    expect(unclassified).toEqual([]);
  });

  it("the launcher is the Playwright web server, and the port is shared", () => {
    expect(E2E_PORT).toBe(3100);
    const launcher = readFileSync(path.join(root, "e2e/start-server.ts"), "utf8");
    expect(launcher).toMatch(/buildServerEnvironment\(/);
    expect(launcher).toMatch(/resolveE2eTarget\(process\.env\)/);
    expect(launcher).toMatch(/env: env as NodeJS\.ProcessEnv/); // the child gets the explicit environment, not process.env
    expect(launcher.replace(/^\s*\/\/.*$/gm, "")).not.toMatch(/\.\.\.process\.env|env:\s*process\.env/);
  });
});

describe("unusual .env files: regular files, named pipes (FIFO), links and access errors", () => {
  const posix = process.platform !== "win32";
  let dir: string;
  const folder = () => {
    dir = mkdtempSync(path.join(tmpdir(), "e2e-env-kinds-"));
    return dir;
  };
  const cleanup = () => dir && rmSync(dir, { recursive: true, force: true });
  const timed = <T>(run: () => T) => {
    const start = Date.now();
    try {
      return { result: run(), error: undefined as unknown, ms: Date.now() - start };
    } catch (error) {
      return { result: undefined as T | undefined, error, ms: Date.now() - start };
    }
  };

  it("reads a regular file and a symbolic link to one", () => {
    const d = folder();
    try {
      writeFileSync(path.join(d, ".env"), `REGULAR_ONE=${MARK}\n`);
      writeFileSync(path.join(d, "real-target"), `VIA_LINK_TWO=${MARK}\n`);
      symlinkSync(path.join(d, "real-target"), path.join(d, ".env.local"));
      expect(envFileKeys(d).sort()).toEqual(["REGULAR_ONE", "VIA_LINK_TWO"]);
    } finally {
      cleanup();
    }
  });

  it.skipIf(!posix)("REFUSES a named pipe (FIFO) at once: it is neither read nor waited for", () => {
    const d = folder();
    try {
      execFileSync("mkfifo", [path.join(d, ".env.local")]);
      const { result, error, ms } = timed(() => envFileKeys(d));
      expect(result).toBeUndefined();
      expect(String(error)).toMatch(/E2E refused: \.env\.local is a named pipe \(FIFO\)/);
      expect(ms).toBeLessThan(2000); // a blocking read would hang until a writer showed up
    } finally {
      cleanup();
    }
  });

  it.skipIf(!posix)("REFUSES a FIFO that has a writer attached, and returns none of what the writer sends", async () => {
    const d = folder();
    const pipe = path.join(d, ".env");
    execFileSync("mkfifo", [pipe]);
    const writer = spawn("sh", ["-c", `printf 'PIPE_SECRET_THREE=${MARK}\\n' > "${pipe}"`], { stdio: "ignore" });
    try {
      await new Promise((resolve) => setTimeout(resolve, 150)); // the writer is now waiting for a reader
      const { result, error, ms } = timed(() => envFileKeys(d));
      expect(result).toBeUndefined();
      expect(String(error)).toMatch(/named pipe/);
      expect(String(error)).not.toContain(MARK);
      expect(ms).toBeLessThan(2000);
    } finally {
      writer.kill("SIGKILL");
      cleanup();
    }
  });

  it.skipIf(!posix)("buildServerEnvironment stops the launch when a FIFO is there, so no server is started", () => {
    const d = folder();
    try {
      execFileSync("mkfifo", [path.join(d, ".env.development.local")]);
      expect(() => buildServerEnvironment({ parent: parentEnv, target: LOCAL, projectDir: d })).toThrow(/named pipe/);
    } finally {
      cleanup();
    }
  });

  it.skipIf(!posix)("REFUSES a symbolic link that points to a FIFO", () => {
    const d = folder();
    try {
      execFileSync("mkfifo", [path.join(d, "somewhere")]);
      symlinkSync(path.join(d, "somewhere"), path.join(d, ".env.local"));
      const { error, ms } = timed(() => envFileKeys(d));
      expect(String(error)).toMatch(/\.env\.local is a named pipe/);
      expect(ms).toBeLessThan(2000);
    } finally {
      cleanup();
    }
  });

  it.skipIf(!posix)("REFUSES a dangling symbolic link: it may point to something real by the time Next.js looks", () => {
    const d = folder();
    try {
      symlinkSync(path.join(d, "not-there"), path.join(d, ".env.local"));
      expect(() => envFileKeys(d)).toThrow(/cannot open \.env\.local \(ENOENT\)/);
    } finally {
      cleanup();
    }
  });

  it.skipIf(!posix)("skips what Next.js skips: a directory, a link to a directory and .env.local -> /dev/null", () => {
    const d = folder();
    try {
      mkdirSync(path.join(d, ".env.directory"));
      mkdirSync(path.join(d, "a-folder"));
      symlinkSync(path.join(d, "a-folder"), path.join(d, ".env.test"));
      symlinkSync("/dev/null", path.join(d, ".env.local"));
      writeFileSync(path.join(d, ".env"), "ONLY_THIS=1\n");
      expect(envFileKeys(d)).toEqual(["ONLY_THIS"]);
    } finally {
      cleanup();
    }
  });

  describe("access errors, simulated (the tests run as a user that can read everything)", () => {
    const base = (): FileIo & { closed: number[] } => {
      const closed: number[] = [];
      return {
        closed,
        list: () => [".env", ".env.local"],
        open: () => 7,
        stat: () => ({ isFile: () => true, isFIFO: () => false }),
        read: () => "A_KEY=1\n",
        close: (fd) => void closed.push(fd),
      };
    };
    const code = (name: string) => Object.assign(new Error(`${name}: /secret/path with ${MARK}`), { code: name });

    it("works with a healthy fake and closes every descriptor", () => {
      const io = base();
      expect(envFileKeys("/x", io)).toEqual(["A_KEY"]);
      expect(io.closed).toEqual([7, 7]);
    });

    it("refuses when the folder cannot be listed, naming the error code but nothing else", () => {
      const io = { ...base(), list: () => { throw code("EACCES"); } };
      const { error } = timed(() => envFileKeys("/x", io));
      expect(String(error)).toMatch(/cannot list the project folder.*EACCES/);
      expect(String(error)).not.toMatch(/secret|CANARY/);
    });

    it.each(["EACCES", "EPERM", "ENOENT", "EMFILE", "ENXIO"])("refuses when a file cannot be opened (%s)", (name) => {
      const io = { ...base(), open: () => { throw code(name); } };
      const { error } = timed(() => envFileKeys("/x", io));
      expect(String(error)).toMatch(new RegExp(`cannot open \\.env \\(${name}\\)`));
      expect(String(error)).not.toMatch(/secret|CANARY/);
    });

    it("refuses when the descriptor cannot be inspected, and closes it", () => {
      const io = { ...base(), stat: () => { throw code("EIO"); } };
      expect(() => envFileKeys("/x", io)).toThrow(/cannot inspect \.env \(EIO\)/);
      expect(io.closed).toEqual([7]);
    });

    it("refuses when a file cannot be read, and closes it", () => {
      const io = { ...base(), read: () => { throw code("EIO"); } };
      expect(() => envFileKeys("/x", io)).toThrow(/cannot read \.env \(EIO\)/);
      expect(io.closed).toEqual([7]);
    });

    it("refuses a FIFO without ever calling read, and closes it", () => {
      const read = vi.fn(() => "SHOULD_NOT_BE_READ=1");
      const io = { ...base(), stat: () => ({ isFile: () => false, isFIFO: () => true }), read };
      expect(() => envFileKeys("/x", io)).toThrow(/named pipe/);
      expect(read).not.toHaveBeenCalled();
      expect(io.closed).toEqual([7]);
    });

    it("stops at the first problem: a later healthy file does not hide an earlier failure", () => {
      let opened = 0;
      const io = { ...base(), open: () => { opened += 1; if (opened === 1) throw code("EACCES"); return 7; } };
      expect(() => envFileKeys("/x", io)).toThrow(/cannot open \.env \(EACCES\)/);
    });
  });

  it("the launcher builds the environment before it starts any server", () => {
    const launcher = readFileSync(path.join(root, "e2e/start-server.ts"), "utf8");
    expect(launcher.indexOf("buildServerEnvironment(")).toBeGreaterThan(-1);
    expect(launcher.indexOf("buildServerEnvironment(")).toBeLessThan(launcher.indexOf("spawn(process.execPath"));
  });
});

describe("the browser Playwright launches does not inherit the operator's shell", () => {
  const shell = { ...parentEnv, DISPLAY: ":0", XDG_RUNTIME_DIR: "/run/user/1000", LANG: "en_US.UTF-8", E2E_CHROMIUM: "1", CI: "true" };

  it("keeps plumbing only: no canary, no unknown variable", () => {
    const env = buildBrowserEnvironment(shell);
    expect(Object.values(env).some((value) => value.includes(MARK))).toBe(false);
    expect(Object.keys(env).sort()).toEqual(["DISPLAY", "HOME", "LANG", "PATH", "XDG_RUNTIME_DIR"]);
    for (const name of ["NODE_OPTIONS", "GITHUB_TOKEN", "AWS_SECRET_ACCESS_KEY", "E2E_CHROMIUM", "CI", ...Object.keys(shellCanaries)]) {
      expect(env, name).not.toHaveProperty(name);
    }
  });

  it("copies nothing that is not set, and nothing from an empty shell", () => {
    expect(buildBrowserEnvironment({})).toEqual({});
  });

  async function loadConfig(variables: Record<string, string>) {
    const saved = { ...process.env };
    for (const name of Object.keys(process.env)) delete process.env[name];
    Object.assign(process.env, variables);
    try {
      vi.resetModules();
      return (await import("../playwright.config")).default as { use: { launchOptions: { env: Record<string, string>; args: string[] } } };
    } finally {
      for (const name of Object.keys(process.env)) delete process.env[name];
      Object.assign(process.env, saved);
    }
  }
  const clean = { PATH: process.env.PATH ?? "/usr/bin", NEXT_PUBLIC_SUPABASE_URL: LOCAL.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL.key };

  it("is what playwright.config.ts hands to the browser, and the project still launches", async () => {
    const config = await loadConfig({ ...clean, DISPLAY: ":0" });
    const env = config.use.launchOptions.env;
    expect(env).toEqual({ PATH: clean.PATH, DISPLAY: ":0" });
    expect(env).not.toHaveProperty("NEXT_PUBLIC_SUPABASE_URL");
    expect(config.use.launchOptions.args).toContain("--no-sandbox");
  });

  it("the config itself refuses to load in a process that holds credentials (names only in the message)", async () => {
    await expect(loadConfig({ ...clean, ...shellCanaries, NEXT_PUBLIC_SUPABASE_URL: LOCAL.url })).rejects.toThrow(/E2E refused: this process holds variables that look like credentials \(.*SUPABASE_SECRET_KEY.*\)/);
    const message = await loadConfig({ ...clean, RESEND_API_KEY: `${MARK}-x` }).then(() => "", (error: Error) => error.message);
    expect(message).toContain("RESEND_API_KEY");
    expect(message).not.toContain(MARK);
  });
});

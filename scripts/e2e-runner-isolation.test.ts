// The Playwright runner, its workers, the server launcher and the browser must not hold the credentials of the shell that
// started the tests. Unit tests cover the allowlist and the detector; the integration tests start REAL Playwright processes
// with fake canary credentials in the shell and read what each process was really started with (not only process.env:
// /proc/<pid>/environ is the environment block the process got at exec time). Nothing here uses a real credential or the network.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { assertNoSensitiveVariables, buildRunnerEnvironment, sensitiveVariablesIn } from "../e2e/server-env";

const root = fileURLToPath(new URL("..", import.meta.url));
const MARK = "CANARY-FAKE-DO-NOT-USE";
const LOCAL = { url: "http://127.0.0.1:54321", key: "sb_publishable_local_test_key" };
const tsx = path.join(root, "node_modules/.bin/tsx");
const playwrightCli = path.join(root, "node_modules/@playwright/test/cli.js");
const linux = process.platform === "linux";

// Canaries under names the code knows, names that look like credentials, and a name nobody could recognise.
const canaries: Record<string, string> = {
  SUPABASE_SECRET_KEY: `${MARK}-1`,
  RESEND_API_KEY: `${MARK}-2`,
  MERCADOPAGO_CLIENT_SECRET: `${MARK}-3`,
  GITHUB_TOKEN: `${MARK}-4`,
  AWS_SECRET_ACCESS_KEY: `${MARK}-5`,
  SOME_FUTURE_PROVIDER_TOKEN: `${MARK}-6`,
  ACME_INTERNAL_VALUE: `${MARK}-7`, // not recognisable by name: only an allowlist keeps it out
  NODE_OPTIONS: "--max-old-space-size=4096",
  PLAYWRIGHT_SERVICE_ACCESS_TOKEN: `${MARK}-8`,
};
const shell = (extra: Record<string, string> = {}): NodeJS.ProcessEnv => ({ ...base(extra) } as unknown as NodeJS.ProcessEnv);
const base = (extra: Record<string, string>) => ({
  PATH: process.env.PATH ?? "/usr/bin",
  HOME: process.env.HOME ?? "/tmp",
  ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? { PLAYWRIGHT_BROWSERS_PATH: process.env.PLAYWRIGHT_BROWSERS_PATH } : {}),
  NEXT_PUBLIC_SUPABASE_URL: LOCAL.url,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL.key,
  ...canaries,
  ...extra,
});

describe("buildRunnerEnvironment", () => {
  it("keeps plumbing, the Playwright/E2E settings and the target, and nothing else", () => {
    const env = buildRunnerEnvironment(
      { ...shell(), CI: "true", E2E_CHROMIUM: "1", LANG: "en_US.UTF-8", DISPLAY: ":0", FORCE_COLOR: "1", EMPTY_ONE: "" },
      { url: "http://127.0.0.1:1111", key: "sb_publishable_k" },
    );
    expect(Object.keys(env).sort()).toEqual(
      ["CI", "DISPLAY", "E2E_CHROMIUM", "FORCE_COLOR", "HOME", "LANG", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "NEXT_PUBLIC_SUPABASE_URL", "PATH", ...(process.env.PLAYWRIGHT_BROWSERS_PATH ? ["PLAYWRIGHT_BROWSERS_PATH"] : [])].sort(),
    );
    expect(env.NEXT_PUBLIC_SUPABASE_URL).toBe("http://127.0.0.1:1111"); // the validated target wins over whatever the shell said
    expect(env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY).toBe("sb_publishable_k");
  });

  it("does not forward E2E_ALLOWED_HOST (the removed remote-host setting): there is no way to carry it to the runner", () => {
    const env = buildRunnerEnvironment({ ...shell(), E2E_ALLOWED_HOST: "db.example.com" }, { url: "http://127.0.0.1:1111", key: "sb_publishable_k" });
    expect(Object.keys(env)).not.toContain("E2E_ALLOWED_HOST");
  });

  it("carries no canary, no unknown variable, no NODE_OPTIONS and no other PLAYWRIGHT_* setting (some are service tokens)", () => {
    const env = buildRunnerEnvironment(shell(), LOCAL);
    expect(Object.values(env).some((value) => value.includes(MARK))).toBe(false);
    for (const name of Object.keys(canaries)) expect(env, name).not.toHaveProperty(name);
    expect(sensitiveVariablesIn(env)).toEqual([]);
  });

  it("passes nothing when the shell has nothing (a clean machine)", () => {
    expect(buildRunnerEnvironment({}, LOCAL)).toEqual({ NEXT_PUBLIC_SUPABASE_URL: LOCAL.url, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: LOCAL.key });
  });
});

describe("the detector of credentials", () => {
  it.each([
    "SUPABASE_SECRET_KEY", "SUPABASE_SERVICE_ROLE_KEY", "RESEND_API_KEY", "MERCADOPAGO_CLIENT_SECRET", "CRON_SECRET", "PAYMENT_TOKEN_KEY",
    "GITHUB_TOKEN", "GH_TOKEN", "NPM_TOKEN", "AWS_SECRET_ACCESS_KEY", "AWS_ACCESS_KEY_ID", "CLOUDSDK_AUTH_ACCESS_TOKEN", "SOME_FUTURE_PROVIDER_TOKEN",
    "DB_PASSWORD", "DATABASE_URL", "DATABASE_ADMIN_URL", "client_secret", "SSH_PRIVATE_KEY", "MY_API_KEY",
  ])("flags %s", (name) => {
    expect(sensitiveVariablesIn({ [name]: "x" })).toEqual([name]);
  });

  it.each([
    "PATH", "HOME", "LANG", "CI", "E2E_CHROMIUM", "PLAYWRIGHT_BROWSERS_PATH", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
    "NEXT_PUBLIC_SUPABASE_URL", "MAX_THINKING_TOKENS", "TOKENIZER_MODE", "KEYBOARD_LAYOUT", "SECRETARY_NAME", "NODE_ENV",
  ])("does not flag %s", (name) => {
    expect(sensitiveVariablesIn({ [name]: "x" })).toEqual([]);
  });

  it("ignores variables that are empty, and returns names only", () => {
    expect(sensitiveVariablesIn({ SUPABASE_SECRET_KEY: "", RESEND_API_KEY: `${MARK}-a` })).toEqual(["RESEND_API_KEY"]);
    expect(() => assertNoSensitiveVariables({ RESEND_API_KEY: `${MARK}-a` })).toThrow(/RESEND_API_KEY/);
    expect(() => assertNoSensitiveVariables({ RESEND_API_KEY: `${MARK}-a` })).not.toThrow(new RegExp(MARK));
    expect(() => assertNoSensitiveVariables({ PATH: "/usr/bin" })).not.toThrow();
  });
});

describe("the entry point is wired in", () => {
  it("`npm run test:e2e` runs the isolating entry point, not Playwright directly", () => {
    const scripts = (JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
    expect(scripts["test:e2e"]).toBe("tsx e2e/run.ts");
  });

  it("CI runs the browser tests through that script", () => {
    const ci = readFileSync(path.join(root, ".github/workflows/ci.yml"), "utf8");
    expect(ci).toMatch(/npm run test:e2e/);
    expect(ci).not.toMatch(/npx playwright test|\bplaywright test\b/);
  });

  it("the entry point validates the target, builds the environment and hands the child exactly that object", () => {
    const code = readFileSync(path.join(root, "e2e/run.ts"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
    expect(code).toMatch(/resolveE2eTarget\(process\.env\)/);
    expect(code).toMatch(/buildRunnerEnvironment\(process\.env, target\)/);
    expect(code).toMatch(/env: env as NodeJS\.ProcessEnv/);
    expect(code).not.toMatch(/\.\.\.process\.env|env:\s*process\.env/);
    expect(code.indexOf("buildRunnerEnvironment(")).toBeLessThan(code.indexOf("spawn("));
  });
});

describe("real processes", () => {
  it("a run started without the entry point, from a shell with credentials, is refused before any test", () => {
    const run = spawnSync(process.execPath, [playwrightCli, "test", "--list"], { cwd: root, env: shell(), encoding: "utf8", timeout: 60_000 });
    expect(run.status).not.toBe(0);
    const output = `${run.stdout}${run.stderr}`;
    expect(output).toMatch(/E2E refused: this process holds variables that look like credentials \(.*GITHUB_TOKEN.*SUPABASE_SECRET_KEY.*\)/);
    expect(output).not.toContain(MARK);
  }, 90_000);

  it("the same shell through `tsx e2e/run.ts` loads the project and lists the tests (the canaries stay behind)", () => {
    const run = spawnSync(tsx, ["e2e/run.ts", "--list"], { cwd: root, env: shell(), encoding: "utf8", timeout: 60_000 });
    expect(run.status, `${run.stderr}`.slice(0, 400)).toBe(0);
    expect(run.stdout).toMatch(/Total: \d+ tests? in \d+ files?/);
    expect(`${run.stdout}${run.stderr}`).not.toContain(MARK);
  }, 90_000);

  it("the entry point still refuses a production target, before starting anything", () => {
    const run = spawnSync(tsx, ["e2e/run.ts", "--list"], { cwd: root, env: shell({ NEXT_PUBLIC_SUPABASE_URL: "https://app.lagunear.com.ar" }), encoding: "utf8", timeout: 60_000 });
    expect(run.status).not.toBe(0);
    expect(`${run.stdout}${run.stderr}`).toMatch(/production host/);
  }, 90_000);

  // A probe config and spec, in a temporary folder, that write what every process was started with: names only.
  let probeDir = "";
  beforeAll(() => {
    probeDir = mkdtempSync(path.join(tmpdir(), "e2e-probe-"));
    symlinkSync(path.join(root, "node_modules"), path.join(probeDir, "node_modules"));
    const record = `
      const fs = require("node:fs");
      const MARK = ${JSON.stringify(MARK)};
      function names(buffer) { return buffer.toString("latin1").split("\\0").filter((entry) => entry.includes(MARK)).map((entry) => entry.split("=")[0]).sort(); }
      exports.record = function (role) {
        const initial = (pid) => { try { return names(fs.readFileSync("/proc/" + pid + "/environ")); } catch { return ["unreadable"]; } };
        const row = {
          role, pid: process.pid, ppid: process.ppid,
          inProcessEnv: Object.entries(process.env).filter(([, v]) => String(v).includes(MARK)).map(([k]) => k).sort(),
          initialEnvOfThisProcess: initial("self"), initialEnvOfParent: initial(process.ppid),
        };
        fs.appendFileSync(${JSON.stringify(path.join(probeDir, "probe.jsonl"))}, JSON.stringify(row) + "\\n");
      };`;
    writeFileSync(path.join(probeDir, "record.js"), record);
    writeFileSync(path.join(probeDir, "playwright.config.ts"), `import { defineConfig } from "@playwright/test";\nrequire("./record").record("config");\nexport default defineConfig({ testDir: ".", workers: 1, reporter: "line" });\n`);
    writeFileSync(path.join(probeDir, "probe.spec.ts"), `import { test } from "@playwright/test";\ntest("probe", async () => { require("./record").record("worker-test"); });\n`);
  });
  afterAll(() => probeDir && rmSync(probeDir, { recursive: true, force: true }));

  const rows = () => {
    const file = path.join(probeDir, "probe.jsonl");
    return existsSync(file)
      ? readFileSync(file, "utf8").trim().split("\n").map((line) => JSON.parse(line) as { role: string; pid: number; ppid: number; inProcessEnv: string[]; initialEnvOfThisProcess: string[]; initialEnvOfParent: string[] })
      : [];
  };

  it.skipIf(!linux)("CONTROL: started the old way (`playwright test` straight from the shell), the runner and the worker DO hold the canaries", () => {
    rmSync(path.join(probeDir, "probe.jsonl"), { force: true });
    const run = spawnSync(process.execPath, [playwrightCli, "test", "-c", path.join(probeDir, "playwright.config.ts")], { cwd: root, env: shell(), encoding: "utf8", timeout: 60_000 });
    expect(run.status, `${run.stdout}${run.stderr}`.slice(0, 400)).toBe(0);
    const seen = rows();
    expect(new Set(seen.map((row) => row.pid)).size).toBeGreaterThanOrEqual(2); // the runner and a worker
    for (const row of seen) {
      expect(row.initialEnvOfThisProcess, `${row.role} ${row.pid}`).toEqual(expect.arrayContaining(["SUPABASE_SECRET_KEY", "GITHUB_TOKEN", "ACME_INTERNAL_VALUE"]));
    }
  }, 90_000);

  it.skipIf(!linux)("through the entry point, the runner and every worker start WITHOUT any canary, in memory and at exec time", () => {
    rmSync(path.join(probeDir, "probe.jsonl"), { force: true });
    const run = spawnSync(tsx, ["e2e/run.ts", "-c", path.join(probeDir, "playwright.config.ts")], { cwd: root, env: shell(), encoding: "utf8", timeout: 60_000 });
    expect(run.status, `${run.stdout}${run.stderr}`.slice(0, 400)).toBe(0);
    const seen = rows();
    const pids = new Set(seen.map((row) => row.pid));
    expect(pids.size).toBeGreaterThanOrEqual(2); // the runner (config load) and the worker (config load + the test)
    expect(seen.some((row) => row.role === "worker-test")).toBe(true);
    for (const row of seen) {
      expect(row.inProcessEnv, `${row.role} ${row.pid} process.env`).toEqual([]);
      expect(row.initialEnvOfThisProcess, `${row.role} ${row.pid} exec-time environment`).toEqual([]);
      // The parent of the runner is the entry point itself, which holds the shell's environment by definition (it is how the
      // shell starts the tests). The parent of a worker is the runner, and that one must be clean.
      if (pids.has(row.ppid)) expect(row.initialEnvOfParent, `${row.role} ${row.pid}: exec-time environment of its parent, the runner`).toEqual([]);
    }
    // The worker's parent is the runner: its exec-time environment was read too, and it is clean.
    const worker = seen.find((row) => row.role === "worker-test");
    expect(seen.some((row) => row.pid === worker?.ppid)).toBe(true);
  }, 90_000);
});

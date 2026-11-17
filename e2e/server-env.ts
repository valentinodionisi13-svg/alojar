/**
 * The environment of the server that the browser tests start (`next dev`).
 *
 * Why it is built from nothing: a child process inherits its parent's whole environment, and `next dev` also reads
 * `.env.development.local`, `.env.local`, `.env.development` and `.env` from the project folder (`.env.test*` and
 * `.env.production*` too, depending on NODE_ENV). On a developer machine those hold REAL credentials (Supabase
 * service key, Resend, Mercado Pago, ...). Pointing the tests at a local Supabase is not enough: the server must not
 * be able to use any of them either, or a test run could send real emails or sign requests with real keys.
 *
 * What the server gets:
 *   1. plumbing only (PATH, HOME, locale, ...), copied from the operator's shell: never a credential;
 *   2. the validated local target (URL and publishable key) and a few pinned public settings;
 *   3. an EMPTY value for every variable that any `.env*` file in the project folder defines, and for every
 *      secret/provider variable the code reads.
 *
 * Why empty values work: Next.js (@next/env) applies a value from a file only when the variable is `undefined` in the
 * environment it was started with, so a variable that is already present, even as "", wins over every file. And every
 * secret reader in the code treats "" as "not configured" (RESEND_API_KEY and TURNSTILE_SECRET_KEY: `if (!key)`;
 * MERCADOPAGO_*: trimmed to undefined; SUPABASE_SECRET_KEY and CRON_SECRET: falsy check). No fake credential is
 * supplied on purpose: a fake Resend key would still make the server call api.resend.com.
 */
import { closeSync, constants, fstatSync, openSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

/** The port of the E2E server. */
export const E2E_PORT = 3100;

/** Operating-system plumbing that `node` and `next` need. Nothing here can hold a credential. */
const INHERITED_FROM_SHELL = ["PATH", "HOME", "TMPDIR", "TEMP", "TMP", "TZ", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "SystemRoot", "SYSTEMROOT", "WINDIR", "COMSPEC", "PATHEXT"] as const;

/**
 * Public settings pinned to what src/config/brand.ts uses when nothing is set (scripts/e2e-server-env.test.ts checks
 * that they match). They are pinned, not blanked, because brand.ts reads them with `??` and "" would be a real value.
 * NEXT_PUBLIC_* values reach every browser: nothing secret may ever be added here.
 */
export const PINNED_PUBLIC = {
  NEXT_PUBLIC_ROOT_DOMAIN: "alojar.localhost",
  NEXT_PUBLIC_BRAND_NAME: "Alojar",
  NEXT_PUBLIC_SUPPORT_WHATSAPP: "5491178186735",
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: "",
  EMAIL_FROM: "no-reply@alojar.localhost",
} as const;

/** Other settings the server needs. */
const PINNED_RUNTIME = { NODE_ENV: "development", NEXT_TELEMETRY_DISABLED: "1" } as const;

/**
 * Secrets and provider settings the application reads (or could read): always empty in the test server.
 * scripts/e2e-server-env.test.ts fails when src/ reads a variable that is in none of these lists, so a new one
 * cannot be added without being classified.
 */
export const NEUTRALIZED = [
  "SUPABASE_SECRET_KEY",
  "SUPABASE_SERVICE_ROLE_KEY",
  "RESEND_API_KEY",
  "MERCADOPAGO_APP_ID",
  "MERCADOPAGO_CLIENT_SECRET",
  "MERCADOPAGO_WEBHOOK_SECRET",
  "PAYMENT_TOKEN_KEY",
  "TURNSTILE_SECRET_KEY",
  "CRON_SECRET",
  "PLATFORM_OWNER_USER_ID",
] as const;

/** What a browser process may additionally keep for its display and profile folders. Still plumbing, never a credential. */
const BROWSER_PLUMBING = ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME"] as const;

/**
 * The environment of the browser that Playwright launches. By default a browser inherits the operator's whole shell,
 * credentials included (measured: every Chromium process of a run held them). It only ever loads the local test server,
 * so it needs nothing but plumbing.
 */
export function buildBrowserEnvironment(parent: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of [...INHERITED_FROM_SHELL, ...BROWSER_PLUMBING]) {
    const value = parent[name];
    if (value !== undefined) env[name] = value;
  }
  return env;
}

/**
 * Names that look like they hold a credential: a whole word SECRET, TOKEN, PASSWORD, CREDENTIAL(S), PRIVATE_KEY, API_KEY,
 * ACCESS_KEY or SERVICE_ROLE, or a database address (they carry the password). A word, not a substring: MAX_THINKING_TOKENS
 * is not a credential. This is a DETECTOR for processes started without the launcher; the allowlists above are what
 * actually keeps credentials out, because a credential can have any name.
 */
const LOOKS_SENSITIVE = /(^|_)(SECRET|TOKEN|PASSWORD|PASSWD|CREDENTIALS?|PRIVATE_KEY|API_KEY|ACCESS_KEY|SERVICE_ROLE)(_|$)|^DATABASE(_ADMIN)?_URL$/i;

/** NAMES (never values) of the non-empty variables in `env` that look like credentials or are known provider settings. */
export function sensitiveVariablesIn(env: Record<string, string | undefined>): string[] {
  const known = new Set<string>(NEUTRALIZED);
  return Object.keys(env)
    .filter((name) => (env[name] ?? "") !== "")
    .filter((name) => !name.startsWith("NEXT_PUBLIC_")) // public by definition; the target guard refuses a secret key there
    .filter((name) => known.has(name) || LOOKS_SENSITIVE.test(name))
    .sort();
}

/**
 * Stops a process that holds credentials. playwright.config.ts calls it, and Playwright loads that file in the runner and in
 * every worker, so a run started without the launcher (`npx playwright test` from a shell that has credentials), or a
 * future change that lets one through, fails before any test runs. Names only: no value is ever printed.
 */
export function assertNoSensitiveVariables(env: Record<string, string | undefined>): void {
  const found = sensitiveVariablesIn(env);
  if (found.length > 0) {
    throw new Error(
      `E2E refused: this process holds variables that look like credentials (${found.join(", ")}). ` +
        "Run the browser tests with `npm run test:e2e`: it starts Playwright with an environment built from nothing.",
    );
  }
}

/** Playwright's own settings that are not secrets. Exact names only: other PLAYWRIGHT_* names include service tokens. */
const RUNNER_SETTINGS = ["PLAYWRIGHT_BROWSERS_PATH", "E2E_CHROMIUM", "E2E_ALLOWED_HOST", "CI", "FORCE_COLOR", "NO_COLOR"] as const;

/**
 * The environment of the Playwright runner (and so of every worker, and of the launcher and the browser they start).
 * Plumbing, a few Playwright/E2E settings, and the validated target: nothing else, whatever the shell holds. No value of
 * a `.env*` file is ever copied: the launcher does not read them.
 */
export function buildRunnerEnvironment(parent: Record<string, string | undefined>, target: { url: string; key: string }): Record<string, string> {
  const env: Record<string, string> = {};
  for (const name of [...INHERITED_FROM_SHELL, ...BROWSER_PLUMBING, ...RUNNER_SETTINGS]) {
    const value = parent[name];
    if (value !== undefined && value !== "") env[name] = value;
  }
  env.NEXT_PUBLIC_SUPABASE_URL = target.url;
  env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = target.key;
  return env;
}

/** The two values the server receives from the validated target. */
export const TARGET_VARIABLES = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] as const;

// The same expression @next/env (dotenv) uses to find `KEY=value` lines, so both read the same keys.
const DOTENV_LINE = /(?:^|^)\s*(?:export\s+)?([\w.-]+)(?:\s*=\s*?|:\s+?)(\s*'(?:\\'|[^'])*'|\s*"(?:\\"|[^"])*"|\s*`(?:\\`|[^`])*`|[^#\r\n]+)?\s*(?:#.*)?(?:$|$)/gm;

/** The few file operations the scan needs. Tests replace them to simulate access errors. */
export type FileIo = {
  list(dir: string): string[];
  /** Opens for reading WITHOUT blocking: opening a named pipe (FIFO) must return at once even with no writer. */
  open(file: string): number;
  /** Looks at the OPEN descriptor, so what was classified is what gets read (no swap between the check and the read). */
  stat(fd: number): { isFile(): boolean; isFIFO(): boolean };
  read(fd: number): string;
  close(fd: number): void;
};

const realIo: FileIo = {
  list: (dir) => readdirSync(dir),
  open: (file) => openSync(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)),
  stat: (fd) => fstatSync(fd),
  read: (fd) => readFileSync(fd, "utf8"),
  close: (fd) => closeSync(fd),
};

function describeError(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "unknown error";
}

/**
 * Names of every variable defined by any `.env*` file of the project folder (all modes, `.example` files included).
 * It reads every file, not only the ones `next dev` would load today, so a change of NODE_ENV cannot expose another.
 *
 * Fails closed, never silently:
 *  - a file that cannot be opened or read stops the run (its variables would be unknown);
 *  - a named pipe (FIFO) stops the run. Next.js reads FIFOs (@next/env accepts `isFile() || isFIFO()`), so its variables
 *    would be loaded; they cannot be known without reading the pipe, and reading would block until a writer appears or
 *    consume what the writer sends. The pipe is never read: it is recognised on the open descriptor and left alone;
 *  - a dangling symbolic link stops the run (it may point somewhere real by the time Next.js looks).
 * Symbolic links to regular files are read through; directories, devices (`.env.local -> /dev/null`) and other kinds
 * are skipped, as Next.js skips them.
 */
export function envFileKeys(projectDir: string, io: FileIo = realIo): string[] {
  const keys = new Set<string>();
  let names: string[];
  try {
    names = io.list(projectDir);
  } catch (error) {
    throw new Error(`E2E refused: cannot list the project folder to look for .env files (${describeError(error)}).`);
  }
  for (const name of names) {
    if (!/^\.env(\..+)?$/.test(name)) continue;
    const file = path.join(projectDir, name);
    let fd: number;
    try {
      fd = io.open(file);
    } catch (error) {
      throw new Error(`E2E refused: cannot open ${name} (${describeError(error)}), so its variables cannot be neutralized. Fix its permissions or remove it.`);
    }
    try {
      let kind: ReturnType<FileIo["stat"]>;
      try {
        kind = io.stat(fd);
      } catch (error) {
        throw new Error(`E2E refused: cannot inspect ${name} (${describeError(error)}), so its variables cannot be neutralized.`);
      }
      if (kind.isFIFO()) {
        throw new Error(`E2E refused: ${name} is a named pipe (FIFO). Next.js would read its variables and they cannot be neutralized without reading it. Replace it with a regular file or remove it.`);
      }
      if (!kind.isFile()) continue;
      let contents: string;
      try {
        contents = io.read(fd);
      } catch (error) {
        throw new Error(`E2E refused: cannot read ${name} (${describeError(error)}), so its variables cannot be neutralized.`);
      }
      for (const match of contents.replace(/\r\n?/g, "\n").matchAll(DOTENV_LINE)) keys.add(match[1]);
    } finally {
      io.close(fd);
    }
  }
  return [...keys];
}

export type ServerEnvironmentInput = {
  /** The operator's environment (process.env of the launcher). Only the plumbing names are read from it. */
  parent: Record<string, string | undefined>;
  /** Output of resolveE2eTarget: the validated local Supabase. */
  target: { url: string; key: string };
  /** The project folder: where `next dev` looks for `.env*` files. */
  projectDir: string;
};

/** The complete, explicit environment for the test server. Nothing else reaches it. */
export function buildServerEnvironment({ parent, target, projectDir }: ServerEnvironmentInput): Record<string, string> {
  const env: Record<string, string> = {};
  // 1. Whatever a file could define stays defined (so no file can supply it), but empty.
  for (const key of envFileKeys(projectDir)) env[key] = "";
  // 2. Plumbing from the shell. A file that also defines one of these names loses against this value.
  for (const name of INHERITED_FROM_SHELL) {
    const value = parent[name];
    if (value !== undefined) env[name] = value;
  }
  // 3. Secrets and providers: empty, whatever the shell or the files say.
  for (const name of NEUTRALIZED) env[name] = "";
  // 4. The local target and the pinned settings.
  Object.assign(env, PINNED_PUBLIC, PINNED_RUNTIME, {
    NEXT_PUBLIC_SUPABASE_URL: target.url,
    NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: target.key,
  });
  return env;
}

import { defineConfig } from "@playwright/test";
import { assertNoSensitiveVariables, buildBrowserEnvironment, E2E_PORT } from "./e2e/server-env";
import { resolveE2eTarget } from "./e2e/target-guard";

// The browser tests write data (users, organizations, bookings, payments). They run only against the LOCAL Supabase
// stack from `supabase start` (localhost or 127.0.0.1); no setting allows a remote host (ADR 0026).
// There are no defaults: a missing, ambiguous, remote or production address stops the run before anything starts
// (see e2e/target-guard.ts). Hosts use *.localhost, which browsers resolve to this machine.
const port = E2E_PORT;
const { url: supabaseUrl, key: publishableKey } = resolveE2eTarget(process.env);
// Playwright loads this file in the runner and in every worker. `npm run test:e2e` starts it without credentials; a process
// that still holds some (a run started without the launcher, or a future leak) stops here, before any test.
assertNoSensitiveVariables(process.env);

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 20_000 },
  reporter: [["list"]],
  use: {
    // Uses the Chrome installed on the machine; set E2E_CHROMIUM=1 to use Playwright's own browser.
    channel: process.env.E2E_CHROMIUM ? undefined : "chrome",
    headless: true,
    // The browser gets plumbing only, not the operator's shell: it would otherwise inherit every credential in it.
    launchOptions: { args: ["--no-sandbox"], env: buildBrowserEnvironment(process.env) },
    navigationTimeout: 60_000,
    trace: "retain-on-failure",
  },
  webServer: {
    // Not `next dev` directly: the launcher gives the server an environment built from nothing, so neither the operator's
    // shell nor any .env* file can hand it real credentials (see e2e/server-env.ts).
    command: "npx tsx e2e/start-server.ts",
    port,
    // Never adopt a server that is already running: it may have been started with another environment.
    reuseExistingServer: false,
    timeout: 120_000,
    // The launcher validates the target again; these are the already validated values.
    env: {
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    },
  },
});

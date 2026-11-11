import { defineConfig } from "@playwright/test";

// Browser tests run against the Supabase DEVELOPMENT project with the data from
// supabase/e2e/seed.sql. Hosts use *.localhost, which browsers resolve to this machine.
const port = 3100;
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "https://eghvgpkjcjdfhjpoiftl.supabase.co";
// Publishable keys are public by design (they ship to every browser).
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "sb_publishable_a8cYgW3x_4Dt8FTSX-OFQg_ryHyvyOs";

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
    launchOptions: { args: ["--no-sandbox"] },
    navigationTimeout: 60_000,
    trace: "retain-on-failure",
  },
  webServer: {
    command: `npx next dev -p ${port}`,
    port,
    reuseExistingServer: true,
    timeout: 120_000,
    env: {
      NEXT_PUBLIC_ROOT_DOMAIN: "alojar.localhost",
      NEXT_PUBLIC_SUPABASE_URL: supabaseUrl,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: publishableKey,
    },
  },
});

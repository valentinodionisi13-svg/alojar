/**
 * Starts the server for the browser tests (Playwright runs this as its webServer command).
 *
 * It re-validates the target on its own, builds the environment from nothing (see server-env.ts) and starts `next dev`
 * with exactly that environment: the child never sees the operator's shell variables or the values of any `.env*`
 * file. Nothing is printed about the environment.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { buildServerEnvironment, E2E_PORT } from "./server-env";
import { resolveE2eTarget } from "./target-guard";

const projectDir = path.resolve(__dirname, "..");
const target = resolveE2eTarget(process.env);
const env = buildServerEnvironment({ parent: process.env, target, projectDir });

// The Next.js binary run by this same node: no npx or shell in between that could add variables of its own.
const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), "dev", "-p", String(E2E_PORT)], {
  cwd: projectDir,
  env: env as NodeJS.ProcessEnv, // exactly this object: nothing is merged in
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on("error", (error) => {
  console.error(`E2E server could not start: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));

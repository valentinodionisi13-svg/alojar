/**
 * Entry point of `npm run test:e2e`. It starts Playwright (the runner, and through it every worker, the server launcher
 * and the browser) with an environment built from nothing, so the credentials of the shell that called it are not there.
 *
 * What it does, in order: validates the target (fails closed, see target-guard.ts), builds the runner environment
 * (server-env.ts), and runs the Playwright CLI with exactly that environment and the arguments it was given.
 *
 * Limit that no code can remove: this process, and the npm/shell processes above it, are how the operator's shell starts
 * the tests, so they hold the shell's environment. They run no test code and print nothing about the environment.
 */
import { spawn } from "node:child_process";
import path from "node:path";
import { buildRunnerEnvironment } from "./server-env";
import { resolveE2eTarget } from "./target-guard";

const projectDir = path.resolve(__dirname, "..");
const target = resolveE2eTarget(process.env);
const env = buildRunnerEnvironment(process.env, target);

const child = spawn(process.execPath, [require.resolve("@playwright/test/cli"), "test", ...process.argv.slice(2)], {
  cwd: projectDir,
  env: env as NodeJS.ProcessEnv, // exactly this object: nothing is merged in
  stdio: "inherit",
});

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => child.kill(signal));
}
child.on("error", (error) => {
  console.error(`Playwright could not start: ${error.message}`);
  process.exit(1);
});
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));

/**
 * Static tests of .github/workflows/ci.yml. The workflow is a security boundary and the evidence the promotion design relies
 * on ("CI passed for this exact commit"), so its shape is pinned here: minimum permissions, pinned actions, no privileged
 * trigger, no secrets, no injection, an exact Supabase CLI, and the exact steps that make a green run mean something.
 *
 * No YAML dependency is added (rule 22): a small parser for the subset of YAML this workflow uses reads the file into a tree.
 * It is strict on purpose: anything it does not understand is an error, never silently skipped. YAML comments are ignored (a
 * word in a comment is not a trigger); comment-looking lines INSIDE a `run:` script are kept, because GitHub evaluates
 * `${{ }}` there too. The second half of the file feeds deliberately broken workflows to the same checks, so a rule that
 * stopped checking anything would fail here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOW_PATH = join(__dirname, "..", ".github", "workflows", "ci.yml");

/** The only actions the workflow may use, each at the commit its tag resolves to in the official repository (F2.1). */
const ALLOWED_ACTIONS: Record<string, { sha: string; tag: string; uses: number }> = {
  "actions/checkout": { sha: "11d5960a326750d5838078e36cf38b85af677262", tag: "v4.4.0", uses: 2 },
  "actions/setup-node": { sha: "49933ea5288caeca8642d1e84afbd3f7d6820020", tag: "v4.4.0", uses: 2 },
  "actions/upload-artifact": { sha: "ea165f8d65b6e75b540449e92b4886f43607fa02", tag: "v4.6.2", uses: 1 },
  "supabase/setup-cli": { sha: "1dedf2c611547ede7232d26866dd3c56ab903bbb", tag: "v1.7.3", uses: 1 },
};
const SUPABASE_CLI_VERSION = "3.2.0";
// The Node major used by CI, the same one Vercel and package.json "engines" declare (ADR 0026). Exact, never a range or an alias.
const NODE_VERSION = "26";

const EXPECTED_STEPS: Record<string, string[]> = {
  checks: ["checkout", "setup node", "install dependencies", "lint", "typecheck", "unit tests", "db tests", "build"],
  e2e: [
    "checkout",
    "setup node",
    "setup supabase cli",
    "verify supabase cli version",
    "start local supabase",
    "seed e2e data",
    "export local supabase target",
    "install dependencies",
    "install playwright browser",
    "e2e browser tests",
    "upload playwright report",
  ],
};
/** Commands that must be exactly these (the essential coverage). */
const EXPECTED_COMMANDS: Record<string, Record<string, string>> = {
  checks: {
    "install dependencies": "npm ci",
    lint: "npm run lint",
    typecheck: "npm run typecheck",
    "unit tests": "npm test",
    "db tests": "npm run test:db",
    build: "npm run build",
  },
  e2e: {
    "start local supabase": "supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,mailpit",
    "seed e2e data": 'psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres" -v ON_ERROR_STOP=1 -f supabase/e2e/seed.sql',
    "install dependencies": "npm ci",
    "install playwright browser": "npx playwright install --with-deps chromium",
    "e2e browser tests": "E2E_CHROMIUM=1 npm run test:e2e",
  },
};
const CONCURRENCY_GROUP = "ci-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}";
const CONCURRENCY_CANCEL = "${{ github.event_name == 'pull_request' }}";
const UPLOAD_STEP = "upload playwright report";

// ------------------------------------------------------------------------------------------------------------------
// A parser for the subset of YAML the workflow uses: block mappings, block sequences, plain/quoted scalars, `{}`, flow
// sequences of scalars and block scalars (| >). Strict: tabs, odd indentation, duplicate keys and unknown shapes throw.
// ------------------------------------------------------------------------------------------------------------------
type YNode = string | YNode[] | { [key: string]: YNode };

function parseYaml(source: string): YNode {
  if (source.includes("\t")) throw new Error("tabs are not allowed");
  const raw = source.split("\n");
  let i = 0;
  const indentOf = (line: string) => line.length - line.trimStart().length;
  const skippable = (line: string) => line.trim() === "" || line.trim().startsWith("#");
  const skip = () => {
    while (i < raw.length && skippable(raw[i])) i++;
  };
  const withoutComment = (value: string) => value.replace(/\s+#.*$/, "").trim();
  const scalar = (value: string): YNode => {
    const v = withoutComment(value);
    if (v === "{}") return {};
    if (v.startsWith("[")) {
      if (!v.endsWith("]")) throw new Error(`unsupported flow value: ${v}`);
      return v
        .slice(1, -1)
        .split(",")
        .map((item) => item.trim().replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1"))
        .filter((item) => item !== "");
    }
    if (v.startsWith("{")) throw new Error(`unsupported flow mapping: ${v}`);
    return v.replace(/^"(.*)"$/, "$1").replace(/^'(.*)'$/, "$1");
  };
  const blockScalar = (parentIndent: number, header: string): string => {
    const lines: string[] = [];
    let blockIndent = -1;
    while (i < raw.length) {
      const line = raw[i];
      if (line.trim() === "") {
        lines.push("");
        i++;
        continue;
      }
      const indent = indentOf(line);
      if (indent <= parentIndent) break;
      if (blockIndent < 0) blockIndent = indent;
      lines.push(line.slice(Math.min(blockIndent, indent))); // comment-looking lines stay: GitHub evaluates ${{ }} in them
      i++;
    }
    while (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
    return header.startsWith(">") ? lines.join(" ") : lines.join("\n");
  };
  const parseMapping = (indent: number): { [key: string]: YNode } => {
    const map: { [key: string]: YNode } = {};
    for (;;) {
      skip();
      if (i >= raw.length) break;
      const line = raw[i];
      const lineIndent = indentOf(line);
      if (lineIndent < indent) break;
      if (lineIndent > indent) throw new Error(`unexpected indentation at line ${i + 1}`);
      const text = line.trim();
      if (text === "-" || text.startsWith("- ")) break;
      const match = /^("[^"]*"|[^:#\s][^:]*):(?:\s+(.*))?$/.exec(text);
      if (!match) throw new Error(`cannot read line ${i + 1}: ${text}`);
      const key = match[1].replace(/^"(.*)"$/, "$1");
      const rest = match[2] ?? "";
      if (key in map) throw new Error(`duplicate key "${key}" at line ${i + 1}`);
      i++;
      if (rest === "" || rest.startsWith("#")) {
        skip();
        const next = raw[i];
        if (i < raw.length && (indentOf(next) > indent || (indentOf(next) === indent && next.trim().startsWith("- ")))) {
          map[key] = next.trim().startsWith("- ") ? parseSequence(indentOf(next)) : parseMapping(indentOf(next));
        } else {
          map[key] = "";
        }
      } else if (/^[|>][+-]?$/.test(withoutComment(rest))) {
        map[key] = blockScalar(indent, withoutComment(rest));
      } else {
        map[key] = scalar(rest);
      }
    }
    return map;
  };
  const parseSequence = (indent: number): YNode[] => {
    const list: YNode[] = [];
    for (;;) {
      skip();
      if (i >= raw.length) break;
      const line = raw[i];
      const lineIndent = indentOf(line);
      if (lineIndent < indent) break;
      if (lineIndent > indent) throw new Error(`unexpected indentation at line ${i + 1}`);
      const text = line.trim();
      if (!text.startsWith("- ")) break;
      const item = text.slice(2);
      if (/^("[^"]*"|[^:#\s][^:]*):(\s|$)/.test(item)) {
        raw[i] = `${" ".repeat(lineIndent)}  ${item}`; // the item's first key now sits where its other keys sit
        list.push(parseMapping(lineIndent + 2));
      } else {
        list.push(scalar(item));
        i++;
      }
    }
    return list;
  };
  const root = parseMapping(0);
  skip();
  if (i < raw.length) throw new Error(`unexpected content at line ${i + 1}`);
  return root;
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
const isMap = (node: YNode | undefined): node is { [key: string]: YNode } => typeof node === "object" && node !== null && !Array.isArray(node);
const isList = (node: YNode | undefined): node is YNode[] => Array.isArray(node);
const asText = (node: YNode | undefined): string | undefined => (typeof node === "string" ? node : undefined);

// ------------------------------------------------------------------------------------------------------------------
// The rules. Each violation names the rule that was broken.
// ------------------------------------------------------------------------------------------------------------------
type Violation = { rule: string; detail: string };

function walkStrings(node: YNode, path: string, visit: (value: string, path: string) => void) {
  if (typeof node === "string") visit(node, path);
  else if (Array.isArray(node)) node.forEach((child, index) => walkStrings(child, `${path}[${index}]`, visit));
  else for (const [key, child] of Object.entries(node)) walkStrings(child, path ? `${path}.${key}` : key, visit);
}

function violationsOf(source: string): Violation[] {
  const found: Violation[] = [];
  const add = (rule: string, detail: string) => found.push({ rule, detail });

  let doc: YNode;
  try {
    doc = parseYaml(source);
  } catch (error) {
    return [{ rule: "structure", detail: `the workflow cannot be read: ${(error as Error).message}` }];
  }
  if (!isMap(doc)) return [{ rule: "structure", detail: "the workflow is not a mapping" }];

  // --- shape, name, triggers
  if (Object.keys(doc).sort().join(",") !== "concurrency,jobs,name,on,permissions") add("structure", `top-level keys are ${Object.keys(doc).join(",")}`);
  if (doc.name !== "CI") add("structure", `workflow name is ${JSON.stringify(doc.name)}, expected "CI"`);
  const on = doc.on;
  if (!isMap(on) || Object.keys(on).sort().join(",") !== "pull_request,push") add("triggers", `events are ${isMap(on) ? Object.keys(on).join(",") : String(on)}, expected exactly pull_request and push`);
  else {
    if (on.pull_request !== "") add("triggers", "pull_request must have no filters");
    const push = on.push;
    if (!isMap(push) || Object.keys(push).join(",") !== "branches" || !isList(push.branches) || push.branches.join(",") !== "main") add("triggers", "push must be limited to the branch main");
  }

  // --- permissions
  if (!isMap(doc.permissions) || Object.keys(doc.permissions).length !== 0) add("permissions", "the workflow-level permissions must be {}");

  // --- concurrency
  const concurrency = doc.concurrency;
  if (!isMap(concurrency)) add("concurrency", "concurrency is missing");
  else {
    if (concurrency.group !== CONCURRENCY_GROUP) add("concurrency", `group is ${JSON.stringify(concurrency.group)}`);
    if (concurrency["cancel-in-progress"] !== CONCURRENCY_CANCEL) add("concurrency", `cancel-in-progress is ${JSON.stringify(concurrency["cancel-in-progress"])}: only pull requests may cancel a run`);
  }

  // --- jobs
  const jobs = doc.jobs;
  if (!isMap(jobs) || Object.keys(jobs).join(",") !== "checks,e2e") {
    add("jobs", `jobs are ${isMap(jobs) ? Object.keys(jobs).join(",") : String(jobs)}, expected exactly checks and e2e`);
    return found;
  }
  const useCount: Record<string, number> = {};
  for (const [jobName, job] of Object.entries(jobs)) {
    if (!isMap(job)) {
      add("jobs", `${jobName} is not a mapping`);
      continue;
    }
    // permissions
    const perms = job.permissions;
    if (!isMap(perms) || Object.keys(perms).join(",") !== "contents" || perms.contents !== "read") add("permissions", `${jobName}: permissions must be exactly { contents: read }`);
    // timeout
    const timeout = Number(asText(job["timeout-minutes"]));
    if (!Number.isInteger(timeout) || timeout < 5 || timeout > 60) add("timeouts", `${jobName}: timeout-minutes is ${JSON.stringify(job["timeout-minutes"])}, expected a whole number from 5 to 60`);
    // nothing can switch a job off or let it pass while failing
    for (const key of ["if", "continue-on-error"]) if (key in job) add("jobs", `${jobName}: "${key}" at job level could skip the job or hide its failure`);
    if (jobName === "e2e" && job.needs !== "checks") add("jobs", "e2e must need checks");
    if (jobName === "checks" && "needs" in job) add("jobs", "checks must not depend on another job");

    // steps
    const steps = job.steps;
    if (!isList(steps) || !steps.every(isMap)) {
      add("steps", `${jobName}: steps are missing or unreadable`);
      continue;
    }
    const names = steps.map((step) => asText((step as { [k: string]: YNode }).name) ?? "");
    if (names.join("|") !== EXPECTED_STEPS[jobName].join("|")) add("steps", `${jobName}: steps are [${names.join(", ")}], expected [${EXPECTED_STEPS[jobName].join(", ")}]`);
    for (const step of steps as { [k: string]: YNode }[]) {
      const name = asText(step.name) ?? "(no name)";
      if (("uses" in step) === ("run" in step)) add("steps", `${jobName}/${name}: a step has exactly one of uses and run`);
      if ("continue-on-error" in step) add("steps", `${jobName}/${name}: continue-on-error would let a failing step pass`);
      if ("if" in step && !(name === UPLOAD_STEP && step.if === "failure()")) add("steps", `${jobName}/${name}: only the artifact upload may have a condition, and it must be failure()`);
      if ("timeout-minutes" in step || "shell" in step) add("steps", `${jobName}/${name}: unexpected key`);

      const command = EXPECTED_COMMANDS[jobName]?.[name];
      if (command !== undefined && asText(step.run) !== command) add("steps", `${jobName}/${name}: command is ${JSON.stringify(step.run)}, expected ${JSON.stringify(command)}`);

      // actions: only the four, pinned
      const uses = asText(step.uses);
      if (uses !== undefined) {
        const [action, ref] = uses.split("@");
        const allowed = ALLOWED_ACTIONS[action];
        useCount[action] = (useCount[action] ?? 0) + 1;
        if (!allowed) add("actions", `${jobName}/${name}: action ${action} is not one of the approved ones`);
        else if (ref !== allowed.sha) add("actions", `${jobName}/${name}: ${action} is pinned to ${JSON.stringify(ref)}, expected ${allowed.sha}`);
        if (!/^[0-9a-f]{40}$/.test(ref ?? "")) add("actions", `${jobName}/${name}: ${uses} is not pinned to a full 40-character commit SHA`);
        if (action === "actions/checkout") {
          const withBlock = step.with;
          if (!isMap(withBlock) || withBlock["persist-credentials"] !== "false") add("checkout", `${jobName}/${name}: persist-credentials must be false`);
        }
        if (action === "actions/setup-node") {
          const withBlock = step.with;
          if (!isMap(withBlock) || withBlock["node-version"] !== NODE_VERSION) add("node", `${jobName}/${name}: node-version is ${isMap(withBlock) ? JSON.stringify(withBlock["node-version"]) : "missing"}, expected exactly ${NODE_VERSION}`);
        }
        if (action === "supabase/setup-cli") {
          const withBlock = step.with;
          if (!isMap(withBlock) || withBlock.version !== SUPABASE_CLI_VERSION) add("supabase-cli", `${jobName}/${name}: version is ${isMap(withBlock) ? JSON.stringify(withBlock.version) : "missing"}, expected exactly ${SUPABASE_CLI_VERSION}`);
        }
        if (action === "actions/upload-artifact") {
          const withBlock = step.with;
          const retention = isMap(withBlock) ? Number(asText(withBlock["retention-days"])) : NaN;
          if (!Number.isInteger(retention) || retention < 1 || retention > 14) add("artifacts", `${jobName}/${name}: retention-days must be a whole number from 1 to 14`);
          if (name !== UPLOAD_STEP) add("artifacts", `${jobName}/${name}: unexpected artifact upload`);
        }
      }

      // scripts: no expression, no stray writes to the runner's environment
      const run = asText(step.run);
      if (run !== undefined) {
        if (run.includes("${{")) add("injection", `${jobName}/${name}: a GitHub expression inside a run script (also when it sits in a comment) is evaluated before the shell runs`);
        for (const line of run.split("\n")) {
          if (/GITHUB_(PATH|OUTPUT|STATE|STEP_SUMMARY)/.test(line)) add("env-writes", `${jobName}/${name}: writes to the runner through ${line.trim()}`);
          if (/GITHUB_ENV/.test(line) && !/^echo "NEXT_PUBLIC_SUPABASE_(URL|PUBLISHABLE_KEY)=.*" >> "\$GITHUB_ENV"$/.test(line.trim())) add("env-writes", `${jobName}/${name}: only the two NEXT_PUBLIC_SUPABASE_* values may be written to GITHUB_ENV: ${line.trim()}`);
        }
        if (/\bplaywright test\b|npx playwright test/.test(run)) add("e2e-command", `${jobName}/${name}: Playwright must run through npm run test:e2e`);
        if (/\b(curl|wget)\b.*\|\s*(ba)?sh\b/.test(run)) add("injection", `${jobName}/${name}: pipes a download into a shell`);
      }
    }
    const e2eStep = (steps as { [k: string]: YNode }[]).find((step) => step.name === "e2e browser tests");
    if (jobName === "e2e" && !/(^|\s)npm run test:e2e(\s|$)/.test(asText(e2eStep?.run) ?? "")) add("e2e-command", "the browser tests must run with npm run test:e2e");

    // the Supabase CLI is verified, not trusted: the step compares the installed version with the pinned one
    if (jobName === "e2e") {
      const verify = (steps as { [k: string]: YNode }[]).find((step) => step.name === "verify supabase cli version");
      const script = asText(verify?.run) ?? "";
      if (!script.includes(`"$installed" = "${SUPABASE_CLI_VERSION}"`) || !script.includes("exit 1")) add("supabase-cli", "the CLI version check is missing or compares against another version");
    }
  }

  // every approved action is used exactly as many times as expected, and nothing else is
  for (const [action, expected] of Object.entries(ALLOWED_ACTIONS)) {
    if ((useCount[action] ?? 0) !== expected.uses) add("actions", `${action} is used ${useCount[action] ?? 0} time(s), expected ${expected.uses}`);
  }
  // the tag stays next to the SHA as a comment, so a reader can tell what the SHA is
  for (const [action, { sha, tag }] of Object.entries(ALLOWED_ACTIONS)) {
    const lines = source.split("\n").filter((line) => line.includes(`${action}@`));
    for (const line of lines) {
      if (!new RegExp(`^\\s*(?:- )?uses: ${escapeRegExp(action)}@${sha} # ${escapeRegExp(tag)}$`).test(line)) add("actions", `the uses line must read "uses: ${action}@${sha} # ${tag}", found: ${line.trim()}`);
    }
  }

  // --- anywhere else in the tree
  walkStrings(doc, "", (value, path) => {
    if (value.includes("${{") && path !== "concurrency.group" && path !== "concurrency.cancel-in-progress" && !/\.run$/.test(path)) {
      add("injection", `${path}: a GitHub expression outside the concurrency settings`);
    }
    if (/\bsecrets\b/.test(value) || /\bsecrets\b/.test(path)) add("secrets", `${path}: a reference to secrets`);
    if (/docker:\/\/|^\.\/|^\.\.\//.test(value) && path.endsWith(".uses")) add("actions", `${path}: a local or docker action`);
  });
  const stripped = JSON.stringify(doc);
  for (const word of ["pull_request_target", "workflow_run", "workflow_dispatch", "workflow_call", "repository_dispatch", "schedule", "issue_comment", "continue-on-error"]) {
    // the words are looked for in the parsed tree (keys and values), never in YAML comments
    if (word !== "continue-on-error" && new RegExp(`"${word}"|${word}`).test(stripped)) add("triggers", `"${word}" appears in the workflow`);
  }
  return found;
}

const SOURCE = readFileSync(WORKFLOW_PATH, "utf8");
const rulesBroken = (source: string) => [...new Set(violationsOf(source).map((v) => v.rule))].sort();

describe(".github/workflows/ci.yml", () => {
  it("is read by the strict parser and breaks no rule", () => {
    expect(violationsOf(SOURCE)).toEqual([]);
  });

  it("is named CI and has exactly the jobs checks and e2e (the names the promotion looks up)", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    expect(doc.name).toBe("CI");
    expect(Object.keys(doc.jobs as object)).toEqual(["checks", "e2e"]);
  });

  it("runs only for pull requests and for pushes to main", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    expect(doc.on).toEqual({ pull_request: "", push: { branches: ["main"] } });
  });

  it("grants nothing by default and only contents: read to each job", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    expect(doc.permissions).toEqual({});
    const jobs = doc.jobs as { [k: string]: { permissions: YNode } };
    expect(jobs.checks.permissions).toEqual({ contents: "read" });
    expect(jobs.e2e.permissions).toEqual({ contents: "read" });
    // no write permission anywhere in the file, not even in a comment-free reading of it
    expect(JSON.stringify(doc)).not.toMatch(/write|admin/);
  });

  it("pins the four approved actions to full commit SHAs, keeps the tag as a comment, and adds no other action", () => {
    const uses = [...SOURCE.matchAll(/^\s*(?:- )?uses: (\S+)@([0-9a-f]{40}) # (v\d+\.\d+\.\d+)$/gm)].map((m) => `${m[1]}@${m[2]} ${m[3]}`);
    expect(uses.sort()).toEqual(
      [
        "actions/checkout@11d5960a326750d5838078e36cf38b85af677262 v4.4.0",
        "actions/checkout@11d5960a326750d5838078e36cf38b85af677262 v4.4.0",
        "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 v4.4.0",
        "actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 v4.4.0",
        "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 v4.6.2",
        "supabase/setup-cli@1dedf2c611547ede7232d26866dd3c56ab903bbb v1.7.3",
      ].sort(),
    );
    expect((SOURCE.match(/^\s*(?:- )?uses:/gm) ?? []).length).toBe(6); // every `uses` line was accounted for above
  });

  it("does not persist the checkout credentials", () => {
    expect((SOURCE.match(/persist-credentials: false/g) ?? []).length).toBe(2);
    expect(SOURCE).not.toMatch(/persist-credentials: true/);
  });

  it("limits the time of each job and lets only pull requests cancel an older run", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    const jobs = doc.jobs as { [k: string]: { [k: string]: YNode } };
    expect(jobs.checks["timeout-minutes"]).toBe("20");
    expect(jobs.e2e["timeout-minutes"]).toBe("30");
    expect(doc.concurrency).toEqual({ group: CONCURRENCY_GROUP, "cancel-in-progress": CONCURRENCY_CANCEL });
  });

  it("the concurrency group separates pull requests from pushes and never groups two commits of main", () => {
    // The group is `ci-<event>-<pull request number, or the commit SHA>`: evaluated by hand for the cases that matter.
    const group = (event: string, pr: number | null, sha: string) => `ci-${event}-${pr ?? sha}`;
    const cancel = (event: string) => event === "pull_request";
    expect(group("push", null, "aaa")).not.toBe(group("push", null, "bbb")); // two pushes to main: two groups, no cancellation
    expect(group("pull_request", 7, "aaa")).toBe(group("pull_request", 7, "bbb")); // the same PR updated: one group, the old run is cancelled
    expect(group("pull_request", 7, "aaa")).not.toBe(group("pull_request", 8, "aaa")); // two PRs never cancel each other
    expect(group("pull_request", 7, "aaa")).not.toBe(group("push", null, "aaa"));
    expect(cancel("push")).toBe(false);
    expect(cancel("pull_request")).toBe(true);
    // and the file really spells the group and the flag this way
    expect(SOURCE).toContain(`group: ${CONCURRENCY_GROUP}`);
    expect(SOURCE).toContain(`cancel-in-progress: ${CONCURRENCY_CANCEL}`);
  });

  it("declares Node 26 in both jobs and matches package.json engines", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    const jobs = doc.jobs as { [k: string]: { steps: { [k: string]: YNode }[] } };
    for (const job of ["checks", "e2e"]) {
      const setup = jobs[job].steps.find((step) => step.name === "setup node") as { [k: string]: YNode };
      expect((setup.with as { [k: string]: YNode })["node-version"]).toBe("26");
    }
    expect(SOURCE.match(/node-version: 26$/gm)).toHaveLength(2);
    expect(SOURCE).not.toMatch(/node-version: 22/);
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { engines?: { node?: string } };
    expect(pkg.engines).toEqual({ node: `${NODE_VERSION}.x` });
  });

  it("keeps the essential steps, with stable names, exact commands and the original order", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    const jobs = doc.jobs as { [k: string]: { steps: { [k: string]: YNode }[] } };
    expect(jobs.checks.steps.map((s) => s.name)).toEqual(EXPECTED_STEPS.checks);
    expect(jobs.e2e.steps.map((s) => s.name)).toEqual(EXPECTED_STEPS.e2e);
    const essential = ["lint", "typecheck", "unit tests", "db tests", "build"];
    const runs = Object.fromEntries(jobs.checks.steps.map((s) => [s.name, s.run]));
    expect(essential.map((name) => runs[name])).toEqual(["npm run lint", "npm run typecheck", "npm test", "npm run test:db", "npm run build"]);
    const e2eRuns = Object.fromEntries(jobs.e2e.steps.map((s) => [s.name, s.run]));
    expect(e2eRuns["e2e browser tests"]).toBe("E2E_CHROMIUM=1 npm run test:e2e");
  });

  it("no step can be skipped or can fail without failing the job", () => {
    expect(SOURCE).not.toMatch(/continue-on-error/);
    const conditions = [...SOURCE.matchAll(/^\s*(?:- )?if: (.*)$/gm)].map((m) => m[1].trim());
    expect(conditions).toEqual(["failure()"]); // only the artifact upload, and only to run after a failure
  });

  it("starts from the same triggers as before and adds no privileged or other event", () => {
    const events = parseYaml(SOURCE) as { [k: string]: YNode };
    expect(Object.keys(events.on as object)).toEqual(["pull_request", "push"]);
    for (const word of ["pull_request_target", "workflow_run", "workflow_dispatch", "workflow_call", "repository_dispatch", "schedule"]) {
      expect(JSON.stringify(events)).not.toContain(word);
    }
  });

  it("references no secrets", () => {
    expect(SOURCE.split("\n").filter((line) => !line.trim().startsWith("#")).join("\n")).not.toMatch(/\bsecrets\b/);
  });

  it("puts no GitHub expression in any script, and none outside the concurrency settings", () => {
    const doc = parseYaml(SOURCE) as { [k: string]: YNode };
    const where: string[] = [];
    walkStrings(doc, "", (value, path) => {
      if (value.includes("${{")) where.push(path);
    });
    expect(where.sort()).toEqual(["concurrency.cancel-in-progress", "concurrency.group"]);
  });

  it("pins the Supabase CLI to an exact version, installs it from that version and verifies it", () => {
    expect(SOURCE).toMatch(new RegExp(`^\\s+version: ${SUPABASE_CLI_VERSION.replace(/\./g, "\\.")}$`, "m"));
    expect(SOURCE).not.toMatch(/version: (latest|beta|next|\^|~)/);
    expect(SOURCE).toContain(`[ "$installed" = "${SUPABASE_CLI_VERSION}" ]`);
  });

  it("runs the browser tests through npm run test:e2e and never through Playwright directly", () => {
    expect(SOURCE).toMatch(/npm run test:e2e/);
    expect(SOURCE).not.toMatch(/npx playwright test|\bplaywright test\b/);
  });

  it("keeps the Playwright report short-lived", () => {
    expect(SOURCE).toMatch(/retention-days: 7$/m);
  });
});

// ------------------------------------------------------------------------------------------------------------------
// The rules must actually bite: each broken variant of the real file must be reported by the rule that owns it.
// ------------------------------------------------------------------------------------------------------------------
describe("the checks detect a weakened workflow", () => {
  const edit = (from: string | RegExp, to: string, all = false) => {
    const result = all ? SOURCE.replaceAll(from as string, to) : SOURCE.replace(from, to);
    if (result === SOURCE) throw new Error(`the mutation did not change the file: ${String(from)}`);
    return result;
  };
  const CHECKOUT = "actions/checkout@11d5960a326750d5838078e36cf38b85af677262 # v4.4.0";

  const mutations: [string, string, string][] = [
    ["a tag instead of a commit SHA", edit(CHECKOUT, "actions/checkout@v4"), "actions"],
    ["a branch instead of a commit SHA", edit("supabase/setup-cli@1dedf2c611547ede7232d26866dd3c56ab903bbb # v1.7.3", "supabase/setup-cli@v1"), "actions"],
    ["a short SHA", edit("actions/setup-node@49933ea5288caeca8642d1e84afbd3f7d6820020 # v4.4.0", "actions/setup-node@49933ea # v4.4.0", false), "actions"],
    ["a different (unreviewed) commit for an approved action", edit("ea165f8d65b6e75b540449e92b4886f43607fa02", "ea165f8d65b6e75b540449e92b4886f43607fa03"), "actions"],
    ["the SHA without the tag comment", edit("actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2", "actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02"), "actions"],
    ["an action that is not approved", edit("actions/upload-artifact@", "actions/cache@"), "actions"],
    ["a local action", edit("uses: actions/upload-artifact@ea165f8d65b6e75b540449e92b4886f43607fa02 # v4.6.2", "uses: ./.github/actions/upload"), "actions"],
    ["a checkout that keeps the credentials", edit("persist-credentials: false", "persist-credentials: true"), "checkout"],
    ["a checkout without the setting", edit("        with:\n          persist-credentials: false\n", "", false), "checkout"],
    ["a write permission in a job", edit("      contents: read", "      contents: write"), "permissions"],
    ["an extra permission in a job", edit("      contents: read", "      contents: read\n      actions: read"), "permissions"],
    ["no permissions at workflow level", edit("permissions: {}", "permissions: read-all"), "permissions"],
    ["write-all at workflow level", edit("permissions: {}", "permissions: write-all"), "permissions"],
    ["a job without permissions", edit("    permissions:\n      contents: read\n    services:", "    services:"), "permissions"],
    ["a manual trigger", edit("  pull_request:\n", "  pull_request:\n  workflow_dispatch:\n"), "triggers"],
    ["pull_request_target", edit("  pull_request:\n", "  pull_request_target:\n"), "triggers"],
    ["a scheduled trigger", edit("  pull_request:\n", "  pull_request:\n  schedule:\n    - cron: '0 0 * * *'\n"), "triggers"],
    ["workflow_run", edit("  pull_request:\n", "  pull_request:\n  workflow_run:\n"), "triggers"],
    ["pushes to every branch", edit("    branches: [main]", "    branches: [main, release]"), "triggers"],
    ["a filter on pull requests", edit("  pull_request:\n", "  pull_request:\n    branches: [main]\n"), "triggers"],
    ["a regression to Node 22 in both jobs", edit("node-version: 26", "node-version: 22", true), "node"],
    ["a regression to Node 22 in the first job only", edit("node-version: 26", "node-version: 22", false), "node"],
    ["Node 24", edit("node-version: 26", "node-version: 24", true), "node"],
    ["a Node range", edit("node-version: 26", "node-version: ^26", true), "node"],
    ["a minor version of Node", edit("node-version: 26", "node-version: 26.1", true), "node"],
    ["an alias for Node", edit("node-version: 26", "node-version: lts/*", true), "node"],
    ["no Node version", edit("          node-version: 26\n", "", false), "node"],
    ["latest as the CLI version", edit("version: 3.2.0", "version: latest"), "supabase-cli"],
    ["another CLI version", edit("version: 3.2.0", "version: 3.1.0"), "supabase-cli"],
    ["a CLI range", edit("version: 3.2.0", "version: ^3"), "supabase-cli"],
    ["no CLI version check", edit(/      - name: verify supabase cli version\n        run: \|\n(?:          .*\n)+/, ""), "supabase-cli"],
    ["a title interpolated into a script", edit("run: npm run lint", 'run: echo "${{ github.event.pull_request.title }}" && npm run lint'), "injection"],
    ["an expression hidden in a comment of a script", edit("          installed=", "          # ${{ github.head_ref }}\n          installed="), "injection"],
    ["an expression in an environment value", edit("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ci-placeholder", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ${{ github.head_ref }}"), "injection"],
    ["an expression in an action input", edit("node-version: 26", "node-version: ${{ github.head_ref }}", false), "injection"],
    ["a secret", edit("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ci-placeholder", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: ${{ secrets.KEY }}"), "secrets"],
    ["inherited secrets", edit("    needs: checks\n", "    needs: checks\n    secrets: inherit\n"), "secrets"],
    ["a job without a timeout", edit("    timeout-minutes: 20\n", ""), "timeouts"],
    ["an absurd timeout", edit("timeout-minutes: 30", "timeout-minutes: 360"), "timeouts"],
    ["no concurrency", edit(/concurrency:\n  group: .*\n  cancel-in-progress: .*\n\n/, ""), "structure"],
    ["a push to main that cancels the previous run", edit("cancel-in-progress: ${{ github.event_name == 'pull_request' }}", "cancel-in-progress: true"), "concurrency"],
    ["a group shared by every commit of main", edit("ci-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}", "ci-${{ github.event_name }}-${{ github.ref }}"), "concurrency"],
    ["a group shared by every run", edit("ci-${{ github.event_name }}-${{ github.event.pull_request.number || github.sha }}", "ci"), "concurrency"],
    ["a step renamed", edit("name: unit tests", "name: tests"), "steps"],
    ["an essential step removed", edit("      - name: db tests\n        run: npm run test:db\n", ""), "steps"],
    ["an essential command weakened", edit("run: npm run typecheck", "run: npm run typecheck || true"), "steps"],
    ["the e2e command changed", edit("run: E2E_CHROMIUM=1 npm run test:e2e", "run: E2E_CHROMIUM=1 npm run test:e2e -- --grep nothing"), "steps"],
    ["Playwright started directly", edit("run: E2E_CHROMIUM=1 npm run test:e2e", "run: E2E_CHROMIUM=1 npx playwright test"), "e2e-command"],
    ["a step that can fail without failing the job", edit("      - name: lint\n        run: npm run lint\n", "      - name: lint\n        continue-on-error: true\n        run: npm run lint\n"), "steps"],
    ["a step that is skipped by a condition", edit("      - name: build\n        run: npm run build\n", "      - name: build\n        if: github.event_name == 'push'\n        run: npm run build\n"), "steps"],
    ["a job that can be skipped", edit("    needs: checks\n", "    needs: checks\n    if: github.event_name == 'push'\n"), "jobs"],
    ["e2e without needs", edit("    needs: checks\n", ""), "jobs"],
    ["a third job", `${SOURCE}  extra:\n    runs-on: ubuntu-latest\n    timeout-minutes: 5\n    permissions:\n      contents: read\n    steps:\n      - name: noop\n        run: echo noop\n`, "jobs"],
    ["a job renamed", edit("  e2e:\n", "  browser:\n"), "jobs"],
    ["an artifact that is kept for months", edit("retention-days: 7", "retention-days: 90"), "artifacts"],
    ["an artifact without retention", edit("          retention-days: 7\n", ""), "artifacts"],
    ["an upload that runs always", edit("if: failure()", "if: always()"), "steps"],
    ["a write to GITHUB_ENV of another variable", edit('echo "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$KEY" >> "$GITHUB_ENV"', 'echo "NODE_OPTIONS=--require ./x.js" >> "$GITHUB_ENV"'), "env-writes"],
    ["a write to GITHUB_PATH", edit('echo "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=$KEY" >> "$GITHUB_ENV"', 'echo "/tmp/x" >> "$GITHUB_PATH"'), "env-writes"],
    ["a tab in the indentation", edit("  checks:\n", "\tchecks:\n"), "structure"],
    ["a duplicated key", edit("    timeout-minutes: 20\n", "    timeout-minutes: 20\n    timeout-minutes: 21\n"), "structure"],
    ["a renamed workflow", edit("name: CI\non:", "name: Tests\non:"), "structure"],
  ];

  it.each(mutations)("reports %s", (_label, mutated, rule) => {
    expect(rulesBroken(mutated)).toContain(rule);
  });

  it("every mutation changes the file (none is a no-op) and the real file is the only clean one", () => {
    expect(mutations.length).toBeGreaterThan(45);
    for (const [, mutated] of mutations) expect(mutated).not.toBe(SOURCE);
    expect(violationsOf(SOURCE)).toEqual([]);
  });

  it("does not react to words in YAML comments, to a tag comment or to harmless reformatting", () => {
    const noisy = `# workflow_dispatch, pull_request_target, workflow_run and schedule are NOT used; secrets.X neither\n${SOURCE.replace("name: CI\n", "name: CI # the name is a contract\n")}`;
    expect(violationsOf(noisy)).toEqual([]);
    expect(violationsOf(`${SOURCE}\n# an expression like \${{ github.head_ref }} in a comment\n`)).toEqual([]);
  });
});

import { createClient } from "@supabase/supabase-js";
import {
  AuthApiError,
  AuthRefreshDiscardedError,
  AuthRetryableFetchError,
  AuthSessionMissingError,
  AuthUnknownError,
} from "@supabase/supabase-js";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { startFakeAuthServer, type FakeAuthServer } from "@/lib/supabase/test-support/fake-auth-server";
import { isSessionGone } from "./session-errors";

// Part 1: the rule, applied to the REAL error classes of the installed auth-js (not hand-made look-alikes).
describe("isSessionGone (real auth-js error classes)", () => {
  const gone: [string, Parameters<typeof isSessionGone>[0]][] = [
    ["AuthSessionMissingError (no session / session_not_found)", new AuthSessionMissingError()],
    ["403 bad_jwt", new AuthApiError("invalid JWT", 403, "bad_jwt")],
    ["401 bad_jwt", new AuthApiError("invalid JWT", 401, "bad_jwt")],
    ["403 session_not_found", new AuthApiError("session missing", 403, "session_not_found")],
    ["403 user_not_found", new AuthApiError("user gone", 403, "user_not_found")],
    ["400 refresh_token_not_found", new AuthApiError("refresh token not found", 400, "refresh_token_not_found")],
    ["400 refresh_token_already_used", new AuthApiError("refresh token used", 400, "refresh_token_already_used")],
    ["session_expired", new AuthApiError("session expired", 401, "session_expired")],
  ];
  for (const [label, error] of gone) it(`no_session: ${label}`, () => expect(isSessionGone(error)).toBe(true));

  const notGone: [string, Parameters<typeof isSessionGone>[0]][] = [
    ["401 without a code (e.g. the API gateway rejecting the key)", new AuthApiError("Invalid API key", 401, undefined)],
    ["403 without a code (e.g. a blocked request)", new AuthApiError("forbidden", 403, undefined)],
    ["404", new AuthApiError("not found", 404, undefined)],
    ["400 validation_failed", new AuthApiError("bad input", 400, "validation_failed")],
    ["422", new AuthApiError("unprocessable", 422, undefined)],
    ["user_banned (not recognised on purpose: safe default)", new AuthApiError("banned", 403, "user_banned")],
    ["408 request timeout (with code)", new AuthApiError("timeout", 408, "request_timeout")],
    ["408 request timeout (no code)", new AuthApiError("timeout", 408, undefined)],
    ["429 rate limit", new AuthApiError("slow down", 429, "over_request_rate_limit")],
    ["429 even if it carries a session code", new AuthApiError("slow down", 429, "session_expired")],
    ["500 unexpected_failure", new AuthApiError("boom", 500, "unexpected_failure")],
    ["503 retryable", new AuthRetryableFetchError("unavailable", 503)],
    ["502 retryable", new AuthRetryableFetchError("bad gateway", 502)],
    ["network failure (status 0)", new AuthRetryableFetchError("fetch failed", 0)],
    ["hook timeout", new AuthApiError("hook", 422, "hook_timeout")],
    ["refresh that raced a sign-out", new AuthRefreshDiscardedError()],
    ["unknown error", new AuthUnknownError("???", new Error("x"))],
  ];
  for (const [label, error] of notGone) it(`error (could not tell): ${label}`, () => expect(isSessionGone(error)).toBe(false));

  it("an unknown code is never 'gone'", () => {
    expect(isSessionGone({ status: 403, code: "something_new" })).toBe(false);
    expect(isSessionGone({})).toBe(false);
  });
});

// Part 2: what the REAL client returns from getUser() for each situation, against a fake Auth server on 127.0.0.1, and what
// the rule says about it. (How the real service words each answer cannot be proven here; these answers follow auth-js.)
describe("getUser() errors from the real client, classified", () => {
  let fake: FakeAuthServer;
  beforeAll(async () => {
    fake = await startFakeAuthServer();
  });
  afterAll(async () => {
    await fake.close();
  });
  beforeEach(() => fake.setUserResponse(null));

  const newClient = (url = fake.url) => createClient(url, "publishable-test-key", { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false } });
  async function signedIn(url = fake.url) {
    const client = newClient(url);
    await client.auth.signInWithPassword({ email: "someone@example.test", password: "x" });
    return client;
  }
  const cases: [string, { status: number; body: object | string }, boolean][] = [
    ["403 session_not_found", { status: 403, body: { code: "session_not_found", message: "Session not found" } }, true],
    ["403 bad_jwt", { status: 403, body: { code: "bad_jwt", message: "invalid JWT: token is expired" } }, true],
    ["403 user_not_found", { status: 403, body: { code: "user_not_found", message: "User from sub claim in JWT does not exist" } }, true],
    ["401 with no code", { status: 401, body: { message: "Invalid API key" } }, false],
    ["403 with no code", { status: 403, body: { message: "Forbidden" } }, false],
    ["408 request_timeout", { status: 408, body: { code: "request_timeout", message: "Processing this request timed out" } }, false],
    ["429 over_request_rate_limit", { status: 429, body: { code: "over_request_rate_limit", message: "Request rate limit reached" } }, false],
    ["500 with a JSON body", { status: 500, body: { code: "unexpected_failure", message: "Database error" } }, false],
    ["502 with an HTML body", { status: 502, body: "<html><body>Bad gateway</body></html>" }, false],
    ["503 with an HTML body", { status: 503, body: "<html><body>Service unavailable</body></html>" }, false],
  ];
  for (const [label, forced, expected] of cases) {
    it(`${label} -> ${expected ? "no_session" : "error"}`, async () => {
      const client = await signedIn();
      fake.setUserResponse(forced);
      const { data, error } = await client.auth.getUser();
      expect(data.user).toBeNull();
      expect(error).not.toBeNull();
      expect(isSessionGone(error!), `${error!.name} status=${error!.status} code=${error!.code}`).toBe(expected);
    });
  }

  it("no session at all -> no_session", async () => {
    const { error } = await newClient().auth.getUser();
    expect(error?.name).toBe("AuthSessionMissingError");
    expect(isSessionGone(error!)).toBe(true);
  });

  it("the server is unreachable (connection refused) -> error", async () => {
    const dead = await startFakeAuthServer();
    const client = await signedIn(dead.url);
    await dead.close();
    const { error } = await client.auth.getUser();
    expect(error).not.toBeNull();
    expect(isSessionGone(error!), `${error!.name} status=${error!.status}`).toBe(false);
  });
});

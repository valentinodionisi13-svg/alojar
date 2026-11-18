import { beforeEach, describe, expect, it, vi } from "vitest";

// resolveMemberContext() must tell apart: no session / signed in without membership / the lookup itself failed.
type Result = { data?: unknown; error?: { code?: string; status?: number; name?: string } | null };
const state: { user: Result; membership: Result; permissions: Result } = { user: {}, membership: {}, permissions: {} };

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({ notFound: () => { throw new Error("NOT_FOUND"); } }));
vi.mock("react", async (importOriginal) => ({ ...(await importOriginal<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: { getUser: async () => ({ data: state.user.data ?? { user: null }, error: state.user.error ?? null }) },
    from: () => {
      const chain: Record<string, unknown> = {};
      chain.select = () => chain;
      chain.eq = () => chain;
      chain.maybeSingle = async () => ({ data: state.membership.data ?? null, error: state.membership.error ?? null });
      return chain;
    },
    rpc: async () => ({ data: state.permissions.data ?? [], error: state.permissions.error ?? null }),
  }),
}));

const USER = { id: "00000000-0000-4000-8000-000000000001", email: "someone@example.test" };
const MEMBERSHIP = { id: "m1", organization_id: "o1", role_id: "r1", all_properties: true, status: "active" };
const logged: string[] = [];

beforeEach(() => {
  state.user = { data: { user: USER } };
  state.membership = { data: MEMBERSHIP };
  state.permissions = { data: ["properties.view"] };
  logged.length = 0;
  vi.spyOn(console, "error").mockImplementation((line: string) => void logged.push(String(line)));
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("resolveMemberContext", () => {
  it("member: active membership and permissions", async () => {
    const { resolveMemberContext } = await import("./context");
    const r = await resolveMemberContext();
    expect(r.status).toBe("member");
    if (r.status === "member") {
      expect(r.context.organizationId).toBe("o1");
      expect(r.context.permissions.has("properties.view")).toBe(true);
    }
  });

  it("no session: nobody signed in", async () => {
    state.user = { data: { user: null } };
    const { resolveMemberContext } = await import("./context");
    expect(await resolveMemberContext()).toEqual({ status: "no_session" });
  });

  it("no session: the server names the session as missing, expired or rejected", async () => {
    const { resolveMemberContext } = await import("./context");
    for (const error of [{ name: "AuthSessionMissingError", status: 400 }, { status: 403, code: "bad_jwt" }, { status: 400, code: "refresh_token_not_found" }]) {
      state.user = { data: { user: null }, error };
      expect(await resolveMemberContext()).toEqual({ status: "no_session" });
    }
  });

  it("no membership: signed in, the lookup worked and found nothing", async () => {
    state.membership = { data: null };
    const { resolveMemberContext } = await import("./context");
    expect(await resolveMemberContext()).toEqual({ status: "no_membership", email: "someone@example.test" });
  });

  it("error: a failed membership query is NOT 'no membership' and grants nothing", async () => {
    state.membership = { data: null, error: { code: "PGRST000", status: 503 } };
    const { resolveMemberContext } = await import("./context");
    const r = await resolveMemberContext();
    expect(r.status).toBe("error");
    expect(JSON.stringify(r)).not.toContain("o1");
  });

  it("error: a failed permissions lookup does not open the panel with an empty menu", async () => {
    state.permissions = { data: null, error: { code: "57014" } };
    const { resolveMemberContext } = await import("./context");
    expect((await resolveMemberContext()).status).toBe("error");
  });

  it("error: a user lookup failure that does not name the session (5xx, network, 408, 429, a bare 401/403) is not 'no session'", async () => {
    const { resolveMemberContext } = await import("./context");
    for (const error of [{ status: 503 }, { status: 429 }, { status: 408 }, { status: 401 }, { status: 403 }, { name: "AuthRetryableFetchError", status: 0 }, { name: "AuthUnknownError" }]) {
      state.user = { data: { user: null }, error };
      expect((await resolveMemberContext()).status).toBe("error");
    }
  });

  it("error: logged with a reference and no personal data", async () => {
    state.membership = { data: null, error: { code: "PGRST000" } };
    const { resolveMemberContext } = await import("./context");
    const r = await resolveMemberContext();
    const line = logged.join("\n");
    expect(line).toContain("auth.member_lookup_failed");
    if (r.status === "error") expect(line).toContain(r.reference);
    expect(line).not.toContain("someone@example.test");
    expect(line).not.toContain(USER.id);
  });
});

describe("getMemberContext / requireMember", () => {
  it("null for no session and for no membership", async () => {
    const { getMemberContext } = await import("./context");
    state.user = { data: { user: null } };
    expect(await getMemberContext()).toBeNull();
    state.user = { data: { user: USER } };
    state.membership = { data: null };
    expect(await getMemberContext()).toBeNull();
  });

  it("a failed lookup throws an internal error: never null, never 'unauthenticated'", async () => {
    state.membership = { data: null, error: { code: "PGRST000" } };
    const { getMemberContext, requireMember } = await import("./context");
    await expect(getMemberContext()).rejects.toMatchObject({ name: "AppError", code: "internal" });
    await expect(requireMember()).rejects.toMatchObject({ code: "internal" });
  });

  it("requireMember still says 'unauthenticated' for a real non-member", async () => {
    state.membership = { data: null };
    const { requireMember } = await import("./context");
    await expect(requireMember()).rejects.toMatchObject({ code: "unauthenticated" });
  });
});

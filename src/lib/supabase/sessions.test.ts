import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { startFakeAuthServer, type FakeAuthServer } from "./test-support/fake-auth-server";

// REAL @supabase/ssr and @supabase/supabase-js clients, built by our real createClient()/createGuestClient(), talking to a
// fake Auth server on 127.0.0.1 and writing to an in-memory cookie jar. Nothing here reaches a real service.
type Write = { name: string; value: string; options: Record<string, unknown> };
const jar = new Map<string, string>();
let writes: Write[] = [];

vi.mock("server-only", () => ({}));
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    getAll: () => [...jar.entries()].map(([name, value]) => ({ name, value })),
    set: (name: string, value: string, options: Record<string, unknown>) => {
      writes.push({ name, value, options });
      if (value === "" || options.maxAge === 0) jar.delete(name);
      else jar.set(name, value);
    },
  }),
}));

let fake: FakeAuthServer;
beforeAll(async () => {
  fake = await startFakeAuthServer();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", fake.url);
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "publishable-test-key");
  vi.stubEnv("NEXT_PUBLIC_ROOT_DOMAIN", "lagunear.com.ar");
  vi.resetModules();
});
afterAll(async () => {
  vi.unstubAllEnvs();
  await fake.close();
});
beforeEach(() => {
  jar.clear();
  writes = [];
  fake.requests.length = 0;
  fake.setLogoutStatus(204);
});

const GUEST = "sb-guest-auth";
const isGuestCookie = (name: string) => name === GUEST || name.startsWith(`${GUEST}.`);

async function bothSignedIn() {
  const { createClient } = await import("./server");
  const { createGuestClient } = await import("./guest");
  const panel = await createClient();
  await panel.auth.signInWithPassword({ email: "host@example.test", password: "x" });
  const guest = await createGuestClient();
  await guest.auth.signInWithPassword({ email: "host@example.test", password: "x" });
  return { panel, guest };
}

describe("session separation (real clients, fake server)", () => {
  it("each client keeps its session in its own cookie: panel host-only, guest on the root domain", async () => {
    await bothSignedIn();
    const names = [...jar.keys()];
    expect(names.some(isGuestCookie)).toBe(true);
    expect(names.some((n) => !isGuestCookie(n) && /^sb-.+-auth-token/.test(n))).toBe(true);

    const guestWrites = writes.filter((w) => isGuestCookie(w.name));
    const panelWrites = writes.filter((w) => !isGuestCookie(w.name));
    expect(guestWrites.length).toBeGreaterThan(0);
    expect(panelWrites.length).toBeGreaterThan(0);
    for (const w of guestWrites) expect(w.options).toMatchObject({ domain: ".lagunear.com.ar", httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    for (const w of panelWrites) {
      expect(w.options.domain).toBeUndefined();
      expect(w.options).toMatchObject({ httpOnly: true, secure: true, sameSite: "lax", path: "/" });
    }
  });

  it("ending the guest session removes only the guest cookie and never writes to the panel cookie", async () => {
    const { guest } = await bothSignedIn();
    const { endSessionHere } = await import("./sign-out");
    const panelBefore = Object.fromEntries([...jar].filter(([n]) => !isGuestCookie(n)));
    writes = [];

    expect(await endSessionHere(guest)).toBe(true);

    expect([...jar.keys()].some(isGuestCookie)).toBe(false);
    expect(Object.fromEntries([...jar].filter(([n]) => !isGuestCookie(n)))).toEqual(panelBefore);
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((w) => isGuestCookie(w.name))).toBe(true);
    // The removal is sent with the same Domain the cookie was created with, so the browser really deletes it.
    expect(writes.some((w) => w.options.domain === ".lagunear.com.ar")).toBe(true);
  });

  it("ending the panel session removes only the panel cookie", async () => {
    const { panel } = await bothSignedIn();
    const { endSessionHere } = await import("./sign-out");
    const guestBefore = Object.fromEntries([...jar].filter(([n]) => isGuestCookie(n)));
    writes = [];

    await endSessionHere(panel);

    expect(Object.fromEntries([...jar].filter(([n]) => isGuestCookie(n)))).toEqual(guestBefore);
    expect(writes.length).toBeGreaterThan(0);
    expect(writes.every((w) => !isGuestCookie(w.name))).toBe(true);
  });
});

describe("what the sign-out helpers ask the server for", () => {
  it("endSessionHere sends ONE logout, scope=local, with the token of the session it was given", async () => {
    const { panel, guest } = await bothSignedIn();
    const { endSessionHere } = await import("./sign-out");
    const guestToken = (await guest.auth.getSession()).data.session?.access_token;
    const panelToken = (await panel.auth.getSession()).data.session?.access_token;
    expect(guestToken).toBeTruthy();
    expect(guestToken).not.toBe(panelToken);
    fake.requests.length = 0;

    await endSessionHere(guest);

    expect(fake.logouts()).toHaveLength(1);
    expect(fake.logouts()[0]).toMatchObject({ method: "POST", scope: "local", bearer: guestToken });
  });

  it("endAllSessions sends scope=global (what admin. always did)", async () => {
    const { panel } = await bothSignedIn();
    const { endAllSessions } = await import("./sign-out-global");
    fake.requests.length = 0;

    await endAllSessions(panel);

    expect(fake.logouts()).toHaveLength(1);
    expect(fake.logouts()[0].scope).toBe("global");
  });

  it("a server error on revocation is reported (false) but the cookie is still removed", async () => {
    const { guest } = await bothSignedIn();
    const { endSessionHere } = await import("./sign-out");
    fake.setLogoutStatus(500);

    expect(await endSessionHere(guest)).toBe(false);
    expect([...jar.keys()].some(isGuestCookie)).toBe(false);
  });

  it("a session the server no longer knows (403 session_not_found) counts as already ended", async () => {
    const { guest } = await bothSignedIn();
    const { endSessionHere } = await import("./sign-out");
    fake.setLogoutStatus(403);

    expect(await endSessionHere(guest)).toBe(true);
  });

  it("with no session at all it does nothing on the network", async () => {
    const { createGuestClient } = await import("./guest");
    const { endSessionHere } = await import("./sign-out");
    expect(await endSessionHere(await createGuestClient())).toBe(true);
    expect(fake.logouts()).toHaveLength(0);
  });
});

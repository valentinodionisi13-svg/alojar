import { beforeEach, describe, expect, it, vi } from "vitest";

// Each sign-out action ends the right kind of session with the right scope and touches only its own client:
//   app. (signOutPanel)     local   panel client
//   cuenta. (signOutGuest)  local   guest client
//   admin. (signOutPlatform) global  panel client (the platform shares the panel cookie, host-only)
const panelSignOut = vi.fn<(options: { scope: string }) => Promise<{ error: null }>>(async () => ({ error: null }));
const guestSignOut = vi.fn<(options: { scope: string }) => Promise<{ error: null }>>(async () => ({ error: null }));
const guestSignIn = vi.fn();
const guestVerifyOtp = vi.fn();
const guestUpdateUser = vi.fn();
const guestRpc = vi.fn();
const panelRpc = vi.fn();

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({ headers: async () => new Headers({ host: "app.example.test" }), cookies: async () => ({ getAll: () => [], set: () => {} }) }));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ auth: { signOut: panelSignOut }, rpc: panelRpc }) }));
vi.mock("@/lib/supabase/guest", () => ({
  createGuestClient: async () => ({
    auth: { signOut: guestSignOut, signInWithPassword: guestSignIn, verifyOtp: guestVerifyOtp, updateUser: guestUpdateUser },
    rpc: guestRpc,
  }),
}));
vi.mock("@/lib/turnstile", () => ({ verifyTurnstile: async () => true }));
vi.mock("@/lib/auth/context", () => ({ requirePlatformOwner: async () => ({ userId: "u" }) }));
vi.mock("@/modules/guest-accounts/session", () => ({ getGuest: async () => null }));

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("signOutPanel (app.)", () => {
  it("ends this browser's session only (local), then goes to sign-in so another account can be used", async () => {
    const { signOutPanel } = await import("./actions");
    await expect(signOutPanel()).rejects.toThrow("REDIRECT:/auth/login");
    expect(panelSignOut).toHaveBeenCalledTimes(1);
    expect(panelSignOut).toHaveBeenCalledWith({ scope: "local" });
  });
  it("never touches the guest session", async () => {
    const { signOutPanel } = await import("./actions");
    await expect(signOutPanel()).rejects.toThrow("REDIRECT");
    expect(guestSignOut).not.toHaveBeenCalled();
  });
});

describe("signOutPlatform (admin.)", () => {
  it("keeps the global sign-out it always had", async () => {
    const { signOutPlatform } = await import("@/modules/platform/actions");
    await expect(signOutPlatform()).rejects.toThrow("REDIRECT:/auth/login");
    expect(panelSignOut).toHaveBeenCalledTimes(1);
    expect(panelSignOut).toHaveBeenCalledWith({ scope: "global" });
  });
  it("is not the same action as the local ones", async () => {
    const { signOutPlatform } = await import("@/modules/platform/actions");
    const { signOutPanel } = await import("./actions");
    expect(signOutPlatform).not.toBe(signOutPanel);
  });
});

describe("signOutGuest (cuenta.)", () => {
  it("ends this browser's guest session only (local)", async () => {
    const { signOutGuest } = await import("@/modules/guest-accounts/actions");
    await expect(signOutGuest(new FormData())).rejects.toThrow("REDIRECT:/auth/login");
    expect(guestSignOut).toHaveBeenCalledTimes(1);
    expect(guestSignOut).toHaveBeenCalledWith({ scope: "local" });
  });
  it("never touches the panel session", async () => {
    const { signOutGuest } = await import("@/modules/guest-accounts/actions");
    await expect(signOutGuest(new FormData())).rejects.toThrow("REDIRECT");
    expect(panelSignOut).not.toHaveBeenCalled();
  });
  it("keeps a safe destination: an outside address falls back to sign-in", async () => {
    const { signOutGuest } = await import("@/modules/guest-accounts/actions");
    const form = new FormData();
    form.set("next", "https://evil.test");
    await expect(signOutGuest(form)).rejects.toThrow("REDIRECT:/auth/login");
  });
});

// A panel/platform account that comes in through the guest door: the guest client got a session out of the sign-in,
// the guest check refuses it, and that one session is ended locally right away. Nothing else is touched.
describe("a panel account at the guest door", () => {
  const refuse = { error: { message: "panel_user_cannot_be_guest" } };
  const form = (fields: Record<string, string>) => {
    const f = new FormData();
    for (const [k, v] of Object.entries(fields)) f.set(k, v);
    return f;
  };

  it("sign-in: answers like a wrong password, ends only the guest session it just created (local)", async () => {
    guestSignIn.mockResolvedValue({ error: null });
    guestRpc.mockResolvedValue(refuse);
    const { signInGuest } = await import("@/modules/guest-accounts/actions");
    const out = await signInGuest({}, form({ email: "host@example.test", password: "Secret-password-1" }));
    expect(out).toEqual({ error: "invalidCredentials" });
    expect(guestSignOut).toHaveBeenCalledTimes(1);
    expect(guestSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(panelSignOut).not.toHaveBeenCalled();
    expect(panelRpc).not.toHaveBeenCalled();
  });

  it("sign-up verification: same treatment", async () => {
    guestVerifyOtp.mockResolvedValue({ error: null });
    guestRpc.mockResolvedValue(refuse);
    const { verifyGuestEmail } = await import("@/modules/guest-accounts/actions");
    const out = await verifyGuestEmail({}, form({ email: "host@example.test", code: "12345678" }));
    expect(out).toEqual({ error: "notGuestAccount" });
    expect(guestSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(panelSignOut).not.toHaveBeenCalled();
  });

  it("password reset: ends the session and NEVER changes the password of a panel account", async () => {
    guestVerifyOtp.mockResolvedValue({ error: null });
    guestRpc.mockResolvedValue(refuse);
    const { completeGuestReset } = await import("@/modules/guest-accounts/actions");
    const out = await completeGuestReset({}, form({ email: "host@example.test", code: "12345678", password: "Secret-password-1" }));
    expect(out).toEqual({ error: "invalidCode" });
    expect(guestUpdateUser).not.toHaveBeenCalled();
    expect(guestSignOut).toHaveBeenCalledWith({ scope: "local" });
    expect(panelSignOut).not.toHaveBeenCalled();
  });

  it("a real guest is NOT signed out by the check", async () => {
    guestSignIn.mockResolvedValue({ error: null });
    guestRpc.mockResolvedValue({ error: null });
    const { signInGuest } = await import("@/modules/guest-accounts/actions");
    await expect(signInGuest({}, form({ email: "guest@example.test", password: "Secret-password-1" }))).rejects.toThrow("REDIRECT");
    expect(guestSignOut).not.toHaveBeenCalled();
  });
});

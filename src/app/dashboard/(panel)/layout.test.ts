import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReactElement } from "react";

// The three situations of the panel layout, end to end at the layout level:
// nobody signed in / signed in without organization / the membership lookup failed. None of them shows the panel.
type Resolution =
  | { status: "member"; context: { permissions: Set<string> } }
  | { status: "no_session" }
  | { status: "no_membership"; email?: string }
  | { status: "error"; reference: string };
let resolution: Resolution;

vi.mock("server-only", () => ({}));
vi.mock("next/navigation", () => ({
  redirect: (path: string) => {
    throw new Error(`REDIRECT:${path}`);
  },
}));
vi.mock("next/headers", () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock("next-intl/server", () => ({ getTranslations: async () => (key: string) => key }));
vi.mock("@/lib/auth/context", () => ({ resolveMemberContext: async () => resolution }));
vi.mock("@/components/nav-links", () => ({ NavLinks: () => null }));
vi.mock("@/components/theme-switch", () => ({ ThemeSwitch: () => null }));
vi.mock("@/components/logo", () => ({ Logo: () => null }));
vi.mock("@/lib/theme/theme", () => ({ THEME_COOKIE: "t", parseTheme: () => "auto" }));
vi.mock("@/modules/auth", async () => {
  const { resolvePanelAccess } = await import("@/modules/auth/access");
  return {
    resolvePanelAccess,
    signOutPanel: async () => {},
    NoOrganizationScreen: function NoOrganizationScreen() {
      return null;
    },
    PanelUnavailableScreen: function PanelUnavailableScreen() {
      return null;
    },
  };
});

beforeEach(() => {
  resolution = { status: "no_session" };
});

async function render(): Promise<ReactElement> {
  const { default: PanelLayout } = await import("./layout");
  return (await PanelLayout({ children: null })) as ReactElement;
}
const nameOf = (el: ReactElement) => (el.type as { name?: string }).name;

describe("PanelLayout", () => {
  it("no session: redirects to sign-in (no panel, no 404)", async () => {
    resolution = { status: "no_session" };
    await expect(render()).rejects.toThrow("REDIRECT:/auth/login");
  });

  it("signed in without membership: shows the 'no organization' screen with the account email", async () => {
    resolution = { status: "no_membership", email: "someone@example.test" };
    const el = await render();
    expect(nameOf(el)).toBe("NoOrganizationScreen");
    expect(el.props).toMatchObject({ email: "someone@example.test" });
  });

  it("lookup error: shows the retry screen with the reference, NOT 'no organization' and NOT the panel", async () => {
    resolution = { status: "error", reference: "ABC123DEF456" };
    const el = await render();
    expect(nameOf(el)).toBe("PanelUnavailableScreen");
    expect(el.props).toMatchObject({ reference: "ABC123DEF456" });
  });

  it("member: renders the panel shell (not one of the screens above)", async () => {
    resolution = { status: "member", context: { permissions: new Set(["properties.view"]) } };
    const el = await render();
    expect(nameOf(el)).not.toBe("NoOrganizationScreen");
    expect(nameOf(el)).not.toBe("PanelUnavailableScreen");
    expect(el.type).toBe("div");
  });

  it("no loop: neither the 'no organization' nor the error screen redirects to a page that redirects back here", async () => {
    // Sign-in lives outside this layout (src/app/dashboard/auth), so /auth/login never re-enters it.
    const { readdirSync } = await import("node:fs");
    expect(readdirSync("src/app/dashboard")).toContain("auth");
    expect(readdirSync("src/app/dashboard/(panel)")).not.toContain("auth");
  });
});

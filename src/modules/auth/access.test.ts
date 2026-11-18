import { describe, expect, it } from "vitest";
import { resolvePanelAccess } from "./access";

describe("resolvePanelAccess", () => {
  it("shows the panel only to an account with an active membership", () => {
    expect(resolvePanelAccess("member")).toBe("member");
  });
  it("sends a visitor without a session to sign-in", () => {
    expect(resolvePanelAccess("no_session")).toBe("sign_in");
  });
  it("tells a signed-in account without an organization that it has none (no 404, a way out)", () => {
    expect(resolvePanelAccess("no_membership")).toBe("no_organization");
  });
  it("a failed lookup is its own outcome: neither the panel nor 'no organization'", () => {
    const outcome = resolvePanelAccess("error");
    expect(outcome).toBe("unavailable");
    expect(outcome).not.toBe("member");
    expect(outcome).not.toBe("no_organization");
  });
});

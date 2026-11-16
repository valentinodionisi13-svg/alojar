import { describe, expect, it } from "vitest";
import { resolveHost, routeRequest } from "./hosts";

const config = {
  name: "Test",
  rootDomain: "plataforma.com",
  hosts: { app: "app.plataforma.com", admin: "admin.plataforma.com", account: "cuenta.plataforma.com" },
  reservedSubdomains: ["app", "admin", "www", "api", "cuenta"],
  email: { from: "x@plataforma.com" },
} as never;

describe("resolveHost", () => {
  it("routes the panel and the platform owner hosts", () => {
    expect(resolveHost("app.plataforma.com", config)).toEqual({ kind: "app" });
    expect(resolveHost("ADMIN.plataforma.com:443", config)).toEqual({ kind: "admin" });
  });
  it("routes the guest panel host", () => {
    expect(resolveHost("cuenta.plataforma.com", config)).toEqual({ kind: "account" });
    expect(resolveHost("CUENTA.plataforma.com:443", config)).toEqual({ kind: "account" });
  });
  it("routes the root domain", () => {
    expect(resolveHost("plataforma.com", config)).toEqual({ kind: "root" });
    expect(resolveHost("www.plataforma.com", config)).toEqual({ kind: "root" });
  });
  it("treats a platform subdomain as a property site", () => {
    expect(resolveHost("complejo.plataforma.com", config)).toEqual({ kind: "site", domain: "complejo.plataforma.com" });
  });
  it("treats any other domain as a customer domain", () => {
    expect(resolveHost("www.complejolospinos.com.ar", config)).toEqual({ kind: "site", domain: "www.complejolospinos.com.ar" });
  });
  it("rejects reserved and nested subdomains", () => {
    expect(resolveHost("api.plataforma.com", config)).toEqual({ kind: "unknown" });
    expect(resolveHost("a.b.plataforma.com", config)).toEqual({ kind: "unknown" });
  });
  it("rejects missing or malformed hosts", () => {
    for (const host of [null, "", "localhost", "bad host.com", "evil.com/path", "-x.com", "a..com"]) {
      expect(resolveHost(host, config)).toEqual({ kind: "unknown" });
    }
  });
  it("does not confuse a look-alike domain with the platform", () => {
    expect(resolveHost("app.plataforma.com.evil.io", config)).toEqual({ kind: "site", domain: "app.plataforma.com.evil.io" });
    expect(resolveHost("xplataforma.com", config)).toEqual({ kind: "site", domain: "xplataforma.com" });
  });
});

describe("routeRequest", () => {
  it("rewrites each host into its own area", () => {
    expect(routeRequest("admin.plataforma.com", "/", config)).toMatchObject({ action: "rewrite", pathname: "/platform" });
    expect(routeRequest("app.plataforma.com", "/bookings", config)).toMatchObject({ action: "rewrite", pathname: "/dashboard/bookings" });
    expect(routeRequest("complejo.plataforma.com", "/cabanas", config)).toMatchObject({ action: "rewrite", pathname: "/sites/complejo.plataforma.com/cabanas" });
  });
  it("rewrites the guest host into its own area", () => {
    expect(routeRequest("cuenta.plataforma.com", "/", config)).toMatchObject({ action: "rewrite", pathname: "/guest" });
    expect(routeRequest("cuenta.plataforma.com", "/reservas/abc", config)).toMatchObject({ action: "rewrite", pathname: "/guest/reservas/abc" });
  });
  it("never lets one host reach another area by path", () => {
    expect(routeRequest("app.plataforma.com", "/platform", config)).toMatchObject({ pathname: "/dashboard/platform" });
    expect(routeRequest("complejo.plataforma.com", "/platform", config)).toMatchObject({ pathname: "/sites/complejo.plataforma.com/platform" });
    expect(routeRequest("complejo.plataforma.com", "/dashboard", config)).toMatchObject({ pathname: "/sites/complejo.plataforma.com/dashboard" });
  });
  it("blocks internal prefixes on the root domain", () => {
    for (const path of ["/platform", "/platform/x", "/dashboard", "/sites/any.com", "/guest", "/guest/reservas"]) {
      expect(routeRequest("plataforma.com", path, config)).toEqual({ action: "not_found" });
    }
    expect(routeRequest("plataforma.com", "/", config)).toMatchObject({ action: "next" });
  });
  it("answers 404 for unknown hosts", () => {
    expect(routeRequest("api.plataforma.com", "/", config)).toEqual({ action: "not_found" });
    expect(routeRequest(null, "/", config)).toEqual({ action: "not_found" });
  });
});

describe("isAuthPath", () => {
  it("only exempts the auth screens", async () => {
    const { isAuthPath } = await import("./hosts");
    expect(isAuthPath("/auth/login")).toBe(true);
    expect(isAuthPath("/auth")).toBe(true);
    expect(isAuthPath("/authx")).toBe(false);
    expect(isAuthPath("/x/auth/login")).toBe(false);
    expect(isAuthPath("/")).toBe(false);
  });
});

describe("provider webhooks", () => {
  it("are served as-is on the panel host, with no rewrite", () => {
    expect(routeRequest("app.plataforma.com", "/api/webhooks/mercadopago", config)).toEqual({ action: "next", target: { kind: "app" } });
  });
  it("are not reachable on the platform owner host", () => {
    expect(routeRequest("admin.plataforma.com", "/api/webhooks/mercadopago", config)).toEqual({
      action: "rewrite", pathname: "/platform/api/webhooks/mercadopago", target: { kind: "admin" },
    });
  });
});

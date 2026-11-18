import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A tiny stand-in for the Supabase Auth HTTP API, listening on 127.0.0.1 (never a real service). It answers just
 * enough for the real `@supabase/supabase-js` / `@supabase/ssr` clients to sign in and sign out, and RECORDS every
 * request, so a test can assert exactly what the client asked for. It does not model how the real server revokes
 * sessions: that part cannot be proven locally.
 */
export type RecordedRequest = { method: string; path: string; scope: string | null; bearer: string | null };

function b64url(value: object | string): string {
  return Buffer.from(typeof value === "string" ? value : JSON.stringify(value)).toString("base64url");
}

/** An unsigned JWT-shaped token; the clients only decode it, the real signature is checked server-side. */
export function fakeAccessToken(claims: { sub: string; sessionId: string; email: string }): string {
  const now = Math.floor(Date.now() / 1000);
  const payload = { sub: claims.sub, session_id: claims.sessionId, email: claims.email, aud: "authenticated", role: "authenticated", iat: now, exp: now + 3600 };
  return `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.${b64url("signature")}`;
}

async function readJson(req: IncomingMessage): Promise<Record<string, string>> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(chunk as Buffer);
  const text = Buffer.concat(chunks).toString("utf8");
  return text ? (JSON.parse(text) as Record<string, string>) : {};
}

export type FakeAuthServer = {
  url: string;
  requests: RecordedRequest[];
  /** Requests to the logout endpoint only. */
  logouts: () => RecordedRequest[];
  /** Make the logout endpoint answer with this HTTP status (default 204). */
  setLogoutStatus: (status: number) => void;
  /**
   * Make GET /auth/v1/user answer with a forced response. `body` is sent as JSON (an object) or as is (a string, e.g. an
   * HTML error page). `null` goes back to the normal behaviour.
   */
  setUserResponse: (forced: { status: number; body: object | string } | null) => void;
  close: () => Promise<void>;
};

export async function startFakeAuthServer(): Promise<FakeAuthServer> {
  const requests: RecordedRequest[] = [];
  let logoutStatus = 204;
  let forcedUser: { status: number; body: object | string } | null = null;
  let counter = 0;
  const live = new Map<string, { sub: string; email: string }>();

  const server: Server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const bearer = req.headers.authorization?.replace(/^Bearer /i, "") ?? null;
    requests.push({ method: req.method ?? "GET", path: url.pathname, scope: url.searchParams.get("scope"), bearer });
    const json = (status: number, body: unknown) => {
      // The header makes auth-js read the `code` field of error bodies, as the real service does.
      res.writeHead(status, { "content-type": "application/json", "x-supabase-api-version": "2024-01-01" });
      res.end(JSON.stringify(body));
    };

    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "password") {
      const body = await readJson(req);
      counter += 1;
      const sub = `00000000-0000-4000-8000-${String(counter).padStart(12, "0")}`;
      const sessionId = `11111111-0000-4000-8000-${String(counter).padStart(12, "0")}`;
      const token = fakeAccessToken({ sub, sessionId, email: body.email });
      live.set(token, { sub, email: body.email });
      const user = { id: sub, aud: "authenticated", role: "authenticated", email: body.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() };
      return json(200, { access_token: token, token_type: "bearer", expires_in: 3600, expires_at: Math.floor(Date.now() / 1000) + 3600, refresh_token: `refresh-${counter}`, user });
    }
    if (url.pathname === "/auth/v1/user" && forcedUser) {
      if (typeof forcedUser.body === "string") {
        res.writeHead(forcedUser.status, { "content-type": "text/html" });
        return res.end(forcedUser.body);
      }
      return json(forcedUser.status, forcedUser.body);
    }
    if (url.pathname === "/auth/v1/user") {
      const who = bearer ? live.get(bearer) : undefined;
      if (!who) return json(403, { code: "session_not_found", message: "Session not found" });
      return json(200, { id: who.sub, aud: "authenticated", role: "authenticated", email: who.email, app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() });
    }
    if (url.pathname === "/auth/v1/logout") {
      if (logoutStatus >= 400) return json(logoutStatus, { code: logoutStatus === 403 ? "session_not_found" : "unexpected_failure", message: "forced by the test" });
      res.writeHead(logoutStatus);
      return res.end();
    }
    return json(404, { message: "not found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    logouts: () => requests.filter((r) => r.path === "/auth/v1/logout"),
    setLogoutStatus: (status) => {
      logoutStatus = status;
    },
    setUserResponse: (forced) => {
      forcedUser = forced;
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

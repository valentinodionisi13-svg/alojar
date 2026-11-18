/**
 * Decides whether an error from `supabase.auth.getUser()` means "this session is gone" or "we could not tell".
 *
 * The two outcomes are handled very differently by the panel: "gone" sends the person to sign-in, anything else shows a
 * retry screen and grants nothing. Misreading a temporary failure as "gone" would log people out during an outage, so the
 * rule is: only errors that NAME the session as missing, expired or rejected count as gone. Everything else, including
 * every error we do not recognise, is "could not tell". Status codes alone are not enough: a 401 or 403 can also come
 * from the API gateway (wrong key, blocked request) and says nothing about the session.
 *
 * Evidence (installed @supabase/auth-js 2.119.0, dist/main):
 * - lib/fetch.js `handleError`: a response with code `session_not_found` becomes `AuthSessionMissingError`; 500-504 and
 *   520-530 become `AuthRetryableFetchError` (status kept); a failure that is not an HTTP response (network, DNS,
 *   timeout in fetch) becomes `AuthRetryableFetchError` with status 0; anything else is `AuthApiError(status, code)`.
 * - GoTrueClient `_getUser`: no access token in the session gives `AuthSessionMissingError` (status 400, no code).
 * - GoTrueClient `_callRefreshToken`: a rejected refresh surfaces the server's own code (see the list below); a refresh
 *   that lost a race with a sign-out is `AuthRefreshDiscardedError` (409).
 * - lib/error-codes.d.ts lists the codes the server may send. The ones used below are in that list.
 * What cannot be proven locally: which status each code arrives with from the real service, and which codes the real
 * service sends for an expired token. Hence the allow-list is by code and not by status.
 */
export type AuthErrorLike = { name?: string; status?: number; code?: string };

/** Codes that state the session (or its user) does not exist, expired, or its credentials were rejected. */
const SESSION_GONE_CODES: ReadonlySet<string> = new Set([
  "session_not_found",
  "session_expired",
  "refresh_token_not_found",
  "refresh_token_already_used",
  "bad_jwt",
  "user_not_found",
]);

/** Temporary by nature: timeouts, rate limits, server faults, a refresh that raced a sign-out. Never "gone". */
const TRANSIENT_NAMES: ReadonlySet<string> = new Set(["AuthRetryableFetchError", "AuthRefreshDiscardedError", "AuthUnknownError"]);
const TRANSIENT_CODES: ReadonlySet<string> = new Set([
  "request_timeout",
  "over_request_rate_limit",
  "hook_timeout",
  "hook_timeout_after_retry",
  "unexpected_failure",
]);
const TRANSIENT_STATUSES: ReadonlySet<number> = new Set([408, 429]);

export function isTransientAuthError(error: AuthErrorLike): boolean {
  if (error.name && TRANSIENT_NAMES.has(error.name)) return true;
  if (error.code && TRANSIENT_CODES.has(error.code)) return true;
  if (typeof error.status === "number" && (error.status >= 500 || TRANSIENT_STATUSES.has(error.status))) return true;
  return false;
}

export function isSessionGone(error: AuthErrorLike): boolean {
  if (isTransientAuthError(error)) return false;
  if (error.name === "AuthSessionMissingError") return true;
  return error.code !== undefined && SESSION_GONE_CODES.has(error.code);
}

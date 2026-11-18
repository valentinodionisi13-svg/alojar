import { logger } from "@/lib/logger";

/**
 * The ONLY place in the app that ends a session in this scope (ESLint forbids any other `.signOut` call).
 *
 * `endSessionHere` ends the session held by the client it receives, i.e. this browser and this cookie, and nothing
 * else: not the same person's sessions on other devices, and not the session held by the OTHER client (the panel
 * client and the guest client use different cookies). Used by `app.`, `cuenta.` and the property sites.
 *
 * The administrative area uses `endAllSessions` (./sign-out-global), which only the platform module may import.
 */
type LocalSignOutClient = {
  auth: { signOut(options: { scope: "local" }): Promise<{ error: { status?: number } | null }> };
};

/** Returns false when the server could not confirm the revocation. The cookie is removed either way. */
export async function endSessionHere(client: LocalSignOutClient): Promise<boolean> {
  const { error } = await client.auth.signOut({ scope: "local" });
  if (error) {
    logger.warn({ event: "auth.signout.revoke_unconfirmed", code: String(error.status ?? "unknown") });
    return false;
  }
  return true;
}

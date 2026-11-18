/**
 * Global sign-out: ends EVERY session of the account (all devices). This is the behaviour the administrative area
 * (`admin.`) always had and keeps on purpose. It sits in its own file so ESLint can allow it for the platform module
 * only (`no-restricted-imports` in eslint.config.mjs): `app.`, `cuenta.` and the property sites cannot import it.
 */
type GlobalSignOutClient = {
  auth: { signOut(options: { scope: "global" }): Promise<{ error: unknown }> };
};

export async function endAllSessions(client: GlobalSignOutClient): Promise<void> {
  await client.auth.signOut({ scope: "global" });
}

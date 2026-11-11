/**
 * One-time registration of the platform owner.
 *
 *   PLATFORM_OWNER_USER_ID=<auth user id> npm run bootstrap-owner
 *
 * The owner is identified by user id, never by email. The database accepts a
 * single row: running this twice fails. Changing the owner afterwards is a
 * deliberate, direct database operation.
 */
import { createClient } from "@supabase/supabase-js";

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  const userId = process.env.PLATFORM_OWNER_USER_ID;
  if (!url || !secret || !userId) {
    throw new Error("Set NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY and PLATFORM_OWNER_USER_ID.");
  }
  const supabase = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });

  const { data: found, error: lookupError } = await supabase.auth.admin.getUserById(userId);
  if (lookupError || !found.user) throw new Error("No auth user with that id.");
  const hasMfa = (found.user.factors ?? []).some((f) => f.status === "verified");
  if (!hasMfa) throw new Error("Enroll and verify an MFA factor for this user before registering it as owner.");

  const { error } = await supabase.from("platform_owner").insert({ user_id: userId });
  if (error) throw new Error(`Could not register the owner: ${error.message}`);
  console.log("Platform owner registered.");
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

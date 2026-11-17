/**
 * Registration of the platform owner: CHECKS the person and PREPARES the statement. It never writes.
 *
 *   PLATFORM_OWNER_USER_ID=<auth user id> npm run bootstrap-owner
 *
 * The service-role key is used only for the Auth admin lookup (who is this user, and does it have a verified TOTP
 * factor). It is never used to touch a table: the helper in bootstrap-owner-core.ts is handed `supabase.auth.admin`
 * and nothing else. The last step is a deliberate, direct database operation: paste the printed statement in the
 * Supabase SQL editor, which runs as postgres. platform_owner accepts a single row, written once. The owner is
 * identified by user id, never by email. Changing the owner afterwards is the same kind of direct operation.
 */
import { createClient } from "@supabase/supabase-js";
import { describePreparation, prepareOwnerRegistration, readEnvironment } from "./bootstrap-owner-core";

async function main() {
  const { url, secret, userId } = readEnvironment(process.env);
  const supabase = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  const checkedId = await prepareOwnerRegistration(userId, supabase.auth.admin);
  console.log(describePreparation(checkedId));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

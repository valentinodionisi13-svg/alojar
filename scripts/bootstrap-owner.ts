/**
 * Registration of the platform owner: CHECKS the person and PREPARES the statement. It never writes.
 *
 *   PLATFORM_OWNER_USER_ID=<auth user id> PLATFORM_OWNER_EXPECTED_PROJECT_REF=<project ref> npm run bootstrap-owner
 *
 * It first identifies the Supabase project the URL points to (host and project ref, never the full URL) and refuses unless
 * the operator confirmed that same project ref in PLATFORM_OWNER_EXPECTED_PROJECT_REF. The expected ref is typed apart from
 * the URL, from the Supabase dashboard (Project Settings → General → Reference ID): it is never inferred from the URL. The
 * check runs before any request, so a wrong or unconfirmed target is never even asked about the user.
 *
 * The service-role key is used only for the Auth admin lookup (who is this user, and does it have a verified TOTP
 * factor). It is never used to touch a table: the helper in bootstrap-owner-core.ts is handed `supabase.auth.admin`
 * and nothing else. The last step is a deliberate, direct database operation: paste the printed statement in the
 * Supabase SQL editor, which runs as postgres. platform_owner accepts a single row, written once. The owner is
 * identified by user id, never by email. Changing the owner afterwards is the same kind of direct operation.
 */
import { createClient } from "@supabase/supabase-js";
import { describePreparation, prepareOwnerRegistration, readEnvironment, verifyTargetProject } from "./bootstrap-owner-core";

async function main() {
  const { url, secret, userId, expectedRef } = readEnvironment(process.env);
  const project = verifyTargetProject(url, expectedRef); // refuses before any request is made
  const supabase = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  const checkedId = await prepareOwnerRegistration(userId, supabase.auth.admin);
  console.log(describePreparation(checkedId, project));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

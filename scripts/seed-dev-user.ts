/**
 * Development only: creates a confirmed test user with a random password, printed once in this terminal.
 *
 *   npm run seed-dev-user -- tu-correo@ejemplo.com
 *
 * It only creates the sign-in. The organization and the owner role are attached afterwards, so the
 * password never travels through chat. It only talks to the LOCAL Supabase (supabase start): any other host,
 * hosted projects included, is refused before a single request is made (scripts/lib/local-only.ts).
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { assertLocalSupabaseUrl } from "./lib/local-only";

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!email || !email.includes("@")) throw new Error("Usage: npm run seed-dev-user -- <email>");
  if (!url || !secret) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (.env.local).");
  if (process.env.NODE_ENV === "production") throw new Error("This script is for development only.");
  assertLocalSupabaseUrl(url, "NEXT_PUBLIC_SUPABASE_URL");

  const password = randomBytes(12).toString("base64url");
  const supabase = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  let userId: string;
  const created = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (created.data.user) {
    userId = created.data.user.id;
  } else {
    // The user already exists (for example the password was lost): set a new password instead.
    const { data: list, error: listError } = await supabase.auth.admin.listUsers({ page: 1, perPage: 200 });
    const existing = list?.users.find((u) => u.email?.toLowerCase() === email);
    if (listError || !existing) throw new Error(`Could not create the user: ${created.error?.message ?? "unknown error"}`);
    const { error } = await supabase.auth.admin.updateUserById(existing.id, { password, email_confirm: true });
    if (error) throw new Error(`Could not set the password: ${error.message}`);
    userId = existing.id;
  }

  console.log("Listo. Guardá estos datos, la contraseña no se vuelve a mostrar:");
  console.log(`  correo:     ${email}`);
  console.log(`  contraseña: ${password}`);
  console.log(`  id:         ${userId}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

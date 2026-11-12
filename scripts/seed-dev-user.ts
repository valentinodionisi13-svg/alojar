/**
 * Development only: creates a confirmed test user with a random password, printed once in this terminal.
 *
 *   npm run seed-dev-user -- tu-correo@ejemplo.com
 *
 * It only creates the sign-in. The organization and the owner role are attached afterwards, so the
 * password never travels through chat. Refuses to run against a production-looking environment.
 */
import { randomBytes } from "node:crypto";
import { createClient } from "@supabase/supabase-js";

async function main() {
  const email = process.argv[2]?.trim().toLowerCase();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!email || !email.includes("@")) throw new Error("Usage: npm run seed-dev-user -- <email>");
  if (!url || !secret) throw new Error("Set NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SECRET_KEY (.env.local).");
  if (process.env.NODE_ENV === "production") throw new Error("This script is for development only.");

  const password = randomBytes(12).toString("base64url");
  const supabase = createClient(url, secret, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data, error } = await supabase.auth.admin.createUser({ email, password, email_confirm: true });
  if (error || !data.user) throw new Error(`Could not create the user: ${error?.message ?? "unknown error"}`);

  console.log("Usuario creado. Guardá estos datos, la contraseña no se vuelve a mostrar:");
  console.log(`  correo:     ${email}`);
  console.log(`  contraseña: ${password}`);
  console.log(`  id:         ${data.user.id}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});

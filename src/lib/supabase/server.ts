import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { sessionCookieOptions } from "./cookies";
import { supabaseEnv } from "./env";

/**
 * Supabase client bound to the signed-in user's session. Every query runs
 * under Row Level Security as that user.
 */
export async function createClient() {
  const cookieStore = await cookies();
  // The auth client reads the clock to check token expiry; keep that out of prerendering.
  await connection();
  return createServerClient(supabaseEnv.url, supabaseEnv.publishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, sessionCookieOptions(options));
          }
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

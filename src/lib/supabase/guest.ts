import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { connection } from "next/server";
import { GUEST_COOKIE_NAME, guestSessionCookieOptions } from "./cookies";
import { supabaseEnv } from "./env";

/**
 * Supabase client bound to the GUEST session (ADR 0024): its own cookie, shared by the guest panel and the property
 * sites. It never reads the panel session and the panel never reads this one. Queries run under RLS as the guest.
 */
export async function createGuestClient() {
  const cookieStore = await cookies();
  await connection();
  return createServerClient(supabaseEnv.url, supabaseEnv.publishableKey, {
    cookieOptions: { name: GUEST_COOKIE_NAME },
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          for (const { name, value, options } of cookiesToSet) {
            cookieStore.set(name, value, guestSessionCookieOptions(options));
          }
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

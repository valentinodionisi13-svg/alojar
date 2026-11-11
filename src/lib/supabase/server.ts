import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { supabaseEnv } from "./env";

/**
 * Supabase client bound to the signed-in user's session. Every query runs
 * under Row Level Security as that user.
 */
export async function createClient() {
  const cookieStore = await cookies();
  return createServerClient(supabaseEnv.url, supabaseEnv.publishableKey, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll: (cookiesToSet) => {
        try {
          for (const { name, value, options } of cookiesToSet) {
            // Host-only cookie: never shared with property websites on sibling subdomains.
            cookieStore.set(name, value, { ...options, domain: undefined, httpOnly: true, secure: true, sameSite: "lax", path: "/" });
          }
        } catch {
          // Called from a Server Component: the proxy refreshes the session instead.
        }
      },
    },
  });
}

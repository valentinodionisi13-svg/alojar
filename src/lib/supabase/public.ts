import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "./env";

/**
 * Supabase client for visitors who are not signed in (public property sites).
 * It never carries a session: it can only call the functions granted to anon.
 */
export function createPublicClient() {
  return createClient(supabaseEnv.url, supabaseEnv.publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

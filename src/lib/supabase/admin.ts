import "server-only";
import { createClient } from "@supabase/supabase-js";
import { supabaseEnv } from "./env";

/**
 * Service-role client. BYPASSES Row Level Security.
 * Allowed importers: platform module, webhooks, jobs and scripts. An ESLint
 * rule rejects any other import of this file.
 */
export function createAdminClient() {
  return createClient(supabaseEnv.url, supabaseEnv.secretKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}

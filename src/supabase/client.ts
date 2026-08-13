import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { env } from "../config.js";

const statelessAuth = {
  autoRefreshToken: false,
  persistSession: false,
  detectSessionInUrl: false,
} as const;

let cachedAdminClient: SupabaseClient | null = null;

export function createAdminClient(): SupabaseClient {
  cachedAdminClient ??= createClient(
    env.SUPABASE_URL,
    env.SUPABASE_SERVICE_ROLE_KEY,
    { auth: statelessAuth },
  );
  return cachedAdminClient;
}

export function createUserClient(accessToken: string): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: statelessAuth,
    global: { headers: { Authorization: `Bearer ${accessToken}` } },
  });
}

export function createAnonClient(): SupabaseClient {
  return createClient(env.SUPABASE_URL, env.SUPABASE_ANON_KEY, {
    auth: statelessAuth,
  });
}

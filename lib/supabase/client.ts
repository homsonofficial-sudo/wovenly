import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseEnv, requireSupabaseEnv } from "./env";

/** Browser client (anon key + RLS). Client Components only. */
export function createClient() {
  const { url, anonKey } = requireSupabaseEnv();
  return createBrowserClient(url, anonKey);
}

export function createClientOrNull() {
  if (!getSupabaseEnv()) return null;
  return createClient();
}

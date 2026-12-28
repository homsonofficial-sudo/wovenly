import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseEnv, requireSupabaseEnv } from "./env";

/**
 * Server client for Server Components, Server Actions and Route Handlers.
 * Fresh client per request. Authorization must use auth.getUser(),
 * never getSession(). Returns null when Supabase is not connected yet.
 */
export async function createClient() {
  const { url, anonKey } = requireSupabaseEnv();
  const cookieStore = await cookies();
  return createServerClient(url, anonKey, {
    cookies: {
      getAll() {
        return cookieStore.getAll();
      },
      setAll(cookiesToSet) {
        try {
          cookiesToSet.forEach(({ name, value, options }) =>
            cookieStore.set(name, value, options),
          );
        } catch {
          // Server Component: cookies are read-only; proxy.ts refreshes.
        }
      },
    },
  });
}

export async function createClientOrNull() {
  if (!getSupabaseEnv()) return null;
  return createClient();
}

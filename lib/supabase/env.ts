/**
 * Supabase public configuration. The anon/publishable key is safe in the
 * browser because every private table is protected by Row Level Security.
 * The service-role key is never read by app code.
 *
 * Returns null until a Supabase project is connected, so the app renders
 * (with a clear "not connected yet" notice) before integration instead
 * of crashing or faking data.
 *
 * Each variable is referenced directly (process.env.NEXT_PUBLIC_...) so
 * Next.js inlines it into the browser bundle at build time. Passing the
 * whole process.env object would leave client components with an empty
 * object and a false "not connected" state.
 */
function defaultSource(): Record<string, string | undefined> {
  return {
    NEXT_PUBLIC_SUPABASE_URL: process.env.NEXT_PUBLIC_SUPABASE_URL,
    NEXT_PUBLIC_SUPABASE_ANON_KEY: process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
    NEXT_PUBLIC_DEMO_EMAIL: process.env.NEXT_PUBLIC_DEMO_EMAIL,
  };
}

export function getSupabaseEnv(
  source: Record<string, string | undefined> = defaultSource(),
): { url: string; anonKey: string } | null {
  const url = source.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = source.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!url || !anonKey || url.includes("YOUR-PROJECT")) return null;
  if (!/^https?:\/\//.test(url)) return null;
  return { url, anonKey };
}

export function isSupabaseConfigured(
  source: Record<string, string | undefined> = defaultSource(),
): boolean {
  return getSupabaseEnv(source) !== null;
}

export function requireSupabaseEnv(): { url: string; anonKey: string } {
  const env = getSupabaseEnv();
  if (!env) {
    throw new Error(
      "Supabase is not configured. Copy .env.example to .env.local and add NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY (see docs/01-supabase-setup.md).",
    );
  }
  return env;
}

export function siteUrl(
  source: Record<string, string | undefined> = defaultSource(),
): string {
  return (source.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(
    /\/+$/,
    "",
  );
}

/**
 * Optional public demo-account email (M7). Only the email is ever
 * public — the demo password is shared by the owner separately and
 * must never be put in code or a NEXT_PUBLIC_ variable.
 */
export function demoEmail(
  source: Record<string, string | undefined> = defaultSource(),
): string | null {
  const email = source.NEXT_PUBLIC_DEMO_EMAIL?.trim();
  return email && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null;
}

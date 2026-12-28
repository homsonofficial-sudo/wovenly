import { redirect } from "next/navigation";
import { createClientOrNull } from "@/lib/supabase/server";

/** Server-side guard for dashboard routes. Redirects signed-out visitors. */
export async function requireDashboardUser(next = "/dashboard") {
  const supabase = await createClientOrNull();
  if (!supabase) redirect(`/login?next=${encodeURIComponent(next)}`);
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);

  let displayName =
    (user.user_metadata?.full_name as string | undefined) ??
    (user.user_metadata?.name as string | undefined) ??
    null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.display_name) displayName = profile.display_name;

  return {
    supabase,
    user,
    displayName,
    label: displayName ?? user.email ?? "Your account",
  };
}

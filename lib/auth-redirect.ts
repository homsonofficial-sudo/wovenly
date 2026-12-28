import { redirect } from "next/navigation";
import { createClientOrNull } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/validations/auth";

/** Signed-in users have no business on /login or /register. */
export async function redirectIfSignedIn(next?: string) {
  const supabase = await createClientOrNull();
  if (!supabase) return;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) redirect(safeRedirectPath(next));
}

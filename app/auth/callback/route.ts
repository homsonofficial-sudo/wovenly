import { NextResponse, type NextRequest } from "next/server";
import { createClientOrNull } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/validations/auth";

/**
 * Lands here from:
 * - Google OAuth and PKCE email links, with ?code=
 * - Email templates using {{ .TokenHash }}, with ?token_hash=&type=
 *   (works cross-device, unlike PKCE which needs the original browser)
 *
 * Signup verification lands on /auth/verified, which explicitly confirms
 * success — never a silent dump onto the login page (NEXORA lesson).
 */
export async function GET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const flow = searchParams.get("flow");
  const next = safeRedirectPath(searchParams.get("next"));

  const supabase = await createClientOrNull();
  if (!supabase) {
    return NextResponse.redirect(`${origin}/login?error=auth-callback`);
  }

  if (tokenHash && type) {
    const { error } = await supabase.auth.verifyOtp({
      token_hash: tokenHash,
      type: type as "signup" | "recovery" | "email",
    });
    if (!error) {
      if (type === "recovery")
        return NextResponse.redirect(`${origin}/reset-password`);
      return NextResponse.redirect(
        `${origin}/auth/verified?next=${encodeURIComponent(next)}`,
      );
    }
  } else if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      if (next === "/reset-password")
        return NextResponse.redirect(`${origin}/reset-password`);
      if (flow === "signup")
        return NextResponse.redirect(
          `${origin}/auth/verified?next=${encodeURIComponent(next)}`,
        );
      return NextResponse.redirect(`${origin}${next}`);
    }
  }
  return NextResponse.redirect(`${origin}/login?error=auth-callback`);
}

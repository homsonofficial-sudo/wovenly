import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";
import { redirectIfSignedIn } from "@/lib/auth-redirect";
import { demoEmail, isSupabaseConfigured } from "@/lib/supabase/env";

// Env-dependent (Supabase connection state): render per request.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; error?: string; notice?: string }>;
}) {
  const { next, error, notice } = await searchParams;
  await redirectIfSignedIn(next);
  const message =
    error === "auth-callback"
      ? "That verification link could not be completed — it may have expired or already been used. Try signing in; if that fails, register again to get a fresh link."
      : notice === "verified"
        ? "Your email is verified. Sign in to open your workspace."
        : undefined;
  return (
    <AuthForm
      mode="login"
      next={next}
      notice={message}
      configured={isSupabaseConfigured()}
      demoEmail={demoEmail()}
    />
  );
}

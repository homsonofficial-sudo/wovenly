import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";
import { redirectIfSignedIn } from "@/lib/auth-redirect";
import { isSupabaseConfigured } from "@/lib/supabase/env";

// Env-dependent (Supabase connection state): render per request.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Create your account" };

export default async function RegisterPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  await redirectIfSignedIn(next);
  return (
    <AuthForm mode="register" next={next} configured={isSupabaseConfigured()} />
  );
}

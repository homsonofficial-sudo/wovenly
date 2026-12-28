import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/auth/auth-form";
import { isSupabaseConfigured } from "@/lib/supabase/env";
import { createClientOrNull } from "@/lib/supabase/server";

// Env-dependent (Supabase connection state): render per request.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Choose a new password" };

export default async function ResetPasswordPage() {
  const configured = isSupabaseConfigured();
  let hasSession = false;
  if (configured) {
    const supabase = await createClientOrNull();
    const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
    hasSession = Boolean(data.user);
  }
  if (configured && !hasSession) {
    return (
      <div className="w-full max-w-md rounded-[12px] border border-border bg-panel p-6 text-sm">
        <h1 className="text-xl font-semibold">This reset link isn&apos;t active</h1>
        <p className="mt-2 leading-relaxed text-muted-foreground">
          Password reset links expire and can only be used once. Request a
          fresh one and open it promptly.
        </p>
        <p className="mt-4">
          <Link href="/forgot-password" className="text-accent underline-offset-4 hover:underline">
            Request a new reset link
          </Link>
        </p>
      </div>
    );
  }
  return <AuthForm mode="reset" configured={configured} />;
}

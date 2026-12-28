"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { createClientOrNull } from "@/lib/supabase/client";
import { safeRedirectPath } from "@/lib/validations/auth";
import { useMounted } from "@/components/auth/use-mounted";

/**
 * Google OAuth via Supabase Auth. Provider must be enabled in Supabase
 * (Authentication → Providers → Google). /auth/callback exchanges the code.
 */
export function OAuthButtons({
  next,
  configured,
}: {
  next?: string;
  configured: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useMounted();

  async function signIn() {
    const supabase = createClientOrNull();
    if (!supabase) {
      setError("Wovenly isn't connected to its database yet in this preview.");
      return;
    }
    setPending(true);
    setError(null);
    const target = safeRedirectPath(next);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: {
        redirectTo: `${window.location.origin}/auth/callback?next=${encodeURIComponent(target)}`,
      },
    });
    if (error) {
      setPending(false);
      setError("Could not start Google sign-in. Please try email instead.");
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex items-center gap-3" aria-hidden="true">
        <span className="h-px flex-1 bg-border" />
        <span className="text-xs text-muted-foreground">or continue with</span>
        <span className="h-px flex-1 bg-border" />
      </div>
      {error && (
        <p
          role="alert"
          className="rounded-[10px] border border-red-400/30 bg-red-400/10 px-3 py-2 text-sm text-red-300"
        >
          {error}
        </p>
      )}
      <Button
        type="button"
        variant="secondary"
        className="w-full"
        disabled={!mounted || pending || !configured}
        onClick={signIn}
      >
        <GoogleIcon />
        {pending ? "Redirecting…" : "Continue with Google"}
      </Button>
    </div>
  );
}

function GoogleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.1 3.7-8.8z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5L1.3 17.2C3.3 21.2 7.3 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4L1.3 6.8C.5 8.4 0 10.1 0 12s.5 3.6 1.3 5.2l3.9-2.8z"
      />
      <path
        fill="#EA4335"
        d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.8 1.3 6.8l3.9 2.8c.9-2.9 3.6-5.1 6.8-5.1z"
      />
    </svg>
  );
}

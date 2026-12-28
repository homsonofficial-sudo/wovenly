"use client";

import { useState } from "react";
import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { CheckCircle2, MailCheck, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Input, Label } from "@/components/ui/input";
import { OAuthButtons } from "@/components/auth/oauth-buttons";
import { useMounted } from "@/components/auth/use-mounted";
import {
  forgotPasswordAction,
  loginAction,
  registerAction,
  resetPasswordAction,
} from "@/actions/auth";

export type AuthMode = "login" | "register" | "forgot" | "reset";

const copy: Record<
  AuthMode,
  { title: string; description: string; submit: string }
> = {
  login: {
    title: "Welcome back",
    description: "Sign in to your Wovenly workspace.",
    submit: "Sign in",
  },
  register: {
    title: "Create your account",
    description: "Start weaving websites from your words.",
    submit: "Create account",
  },
  forgot: {
    title: "Reset your password",
    description: "We'll email you a link to choose a new password.",
    submit: "Send reset link",
  },
  reset: {
    title: "Choose a new password",
    description: "Make it at least 8 characters.",
    submit: "Update password",
  },
};

export function AuthForm({
  mode,
  next,
  notice,
  configured,
  demoEmail,
}: {
  mode: AuthMode;
  next?: string;
  notice?: string;
  configured: boolean;
  /** Public demo account email, when the owner has enabled the demo. */
  demoEmail?: string | null;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [needsVerification, setNeedsVerification] = useState(false);
  // Hydration guard: before React mounts, a native form submission
  // would default to GET and leak email/password into the URL
  // (browser history + server logs). Submit stays disabled until
  // mounted, and the form itself is method="post" so even a
  // pre-hydration Enter-key submission can never put credentials
  // in the query string.
  const mounted = useMounted();

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setPending(true);
    setError(null);
    setSuccess(null);
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    try {
      const result =
        mode === "register"
          ? await registerAction(
              {
                fullName: String(form.get("fullName") ?? ""),
                email,
                password,
              },
              next,
            )
          : mode === "login"
            ? await loginAction({ email, password }, next)
            : mode === "forgot"
              ? await forgotPasswordAction({ email })
              : await resetPasswordAction({
                  password,
                  confirmPassword: String(form.get("confirmPassword") ?? ""),
                });
      if (!result.ok) setError(result.error);
      else {
        setSuccess(result.message ?? "Done.");
        setNeedsVerification(Boolean(result.needsVerification));
      }
      setPending(false);
    } catch (error) {
      // Successful login/register/reset redirect from the server action,
      // which Next signals by throwing. That throw must propagate —
      // catching it here flashed "Something went wrong" on the login
      // page for a moment before navigation to the dashboard landed.
      unstable_rethrow(error);
      setError("Something went wrong. Please try again.");
      setPending(false);
    }
  }

  const c = copy[mode];
  return (
    <Card className="w-full max-w-md border-accent/25 shadow-[0_32px_90px_-36px_rgb(139_124_255/0.65)]">
      <CardHeader>
        <CardTitle className="text-2xl tracking-tight">{c.title}</CardTitle>
        <CardDescription>{c.description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 pt-6">
        {!configured && (
          <p className="flex gap-2 rounded-[10px] border border-amber-400/30 bg-amber-400/10 px-3 py-2.5 text-sm text-amber-200">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>
              Wovenly isn&apos;t connected to its database yet, so sign-in is
              paused in this preview. The setup takes a few minutes — see{" "}
              <span className="font-mono text-xs">docs/01-supabase-setup.md</span>.
            </span>
          </p>
        )}
        {mode === "login" && demoEmail && (
          <p className="rounded-[10px] border border-accent/30 bg-accent/10 px-3 py-2.5 text-sm text-foreground">
            <span className="font-medium">Try the demo:</span> sign in with{" "}
            <span className="font-mono text-[13px]">{demoEmail}</span> and the
            demo password from the project README / owner.
          </p>
        )}
        {notice && !success && (
          <p className="flex gap-2 rounded-[10px] border border-mint/30 bg-mint/10 px-3 py-2.5 text-sm text-foreground">
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden="true" />
            <span>{notice}</span>
          </p>
        )}
        {error && (
          <p
            role="alert"
            className="flex gap-2 rounded-[10px] border border-red-400/30 bg-red-400/10 px-3 py-2.5 text-sm text-red-300"
          >
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
        {success && (
          <div className="rounded-[10px] border border-mint/30 bg-mint/10 px-3 py-3 text-sm">
            <p className="flex gap-2">
              {needsVerification ? (
                <MailCheck className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden="true" />
              )}
              <span>{success}</span>
            </p>
            {needsVerification && (
              <p className="mt-2 text-muted-foreground">
                Didn&apos;t get it? Check spam, or{" "}
                <Link href="/login" className="text-accent underline underline-offset-4">
                  try signing in
                </Link>{" "}
                — if the link expired, register again for a fresh one.
              </p>
            )}
          </div>
        )}

        <form method="post" onSubmit={onSubmit} className="space-y-4" noValidate={false}>
          {mode === "register" && (
            <div className="space-y-2">
              <Label htmlFor="fullName">Your name</Label>
              <Input
                id="fullName"
                name="fullName"
                autoComplete="name"
                placeholder="Homson"
                required
                minLength={2}
              />
            </div>
          )}
          {mode !== "reset" && (
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="email"
                placeholder="you@example.com"
                required
              />
            </div>
          )}
          {mode !== "forgot" && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">
                  {mode === "reset" ? "New password" : "Password"}
                </Label>
                {mode === "login" && (
                  <Link
                    href="/forgot-password"
                    className="text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    Forgot password?
                  </Link>
                )}
              </div>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete={
                  mode === "login" ? "current-password" : "new-password"
                }
                placeholder="At least 8 characters"
                required
                minLength={mode === "login" ? 1 : 8}
              />
            </div>
          )}
          {mode === "reset" && (
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm new password</Label>
              <Input
                id="confirmPassword"
                name="confirmPassword"
                type="password"
                autoComplete="new-password"
                required
                minLength={8}
              />
            </div>
          )}
          <Button type="submit" size="lg" className="w-full" disabled={!mounted || pending || !configured}>
            {pending ? "Working…" : c.submit}
          </Button>
        </form>

        {(mode === "login" || mode === "register") && (
          <OAuthButtons next={next} configured={configured} />
        )}

        <p className="text-center text-sm text-muted-foreground">
          {mode === "login" && (
            <>
              New to Wovenly?{" "}
              <Link href="/register" className="text-accent underline-offset-4 hover:underline">
                Create an account
              </Link>
            </>
          )}
          {mode === "register" && (
            <>
              Already have an account?{" "}
              <Link href="/login" className="text-accent underline-offset-4 hover:underline">
                Sign in
              </Link>
            </>
          )}
          {(mode === "forgot" || mode === "reset") && (
            <>
              Remembered it?{" "}
              <Link href="/login" className="text-accent underline-offset-4 hover:underline">
                Back to sign in
              </Link>
            </>
          )}
        </p>
      </CardContent>
    </Card>
  );
}

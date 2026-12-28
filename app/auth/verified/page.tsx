import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, MailCheck } from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { createClientOrNull } from "@/lib/supabase/server";
import { safeRedirectPath } from "@/lib/validations/auth";

export const metadata: Metadata = { title: "Email verified" };

export default async function VerifiedPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const { next } = await searchParams;
  const target = safeRedirectPath(next);
  const supabase = await createClientOrNull();
  const { data } = supabase
    ? await supabase.auth.getUser()
    : { data: { user: null } };
  const signedIn = Boolean(data.user);

  return (
    <div className="flex flex-1 flex-col">
      <header className="mx-auto flex w-full max-w-6xl px-4 py-6 sm:px-6">
        <Logo />
      </header>
      <main className="flex flex-1 items-start justify-center px-4 pb-16 pt-10 sm:items-center">
        <Card className="w-full max-w-md">
          <CardContent className="pt-8 text-center">
            <span className="mx-auto flex size-14 items-center justify-center rounded-full border border-mint/30 bg-mint/10">
              <MailCheck className="size-7 text-mint" aria-hidden="true" />
            </span>
            <h1 className="mt-5 text-2xl font-semibold tracking-tight">
              Your email is verified
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
              {signedIn
                ? "You're signed in and your Wovenly account is ready."
                : "Your Wovenly account is confirmed. Sign in to open your workspace."}
            </p>
            <Button asChild size="lg" className="mt-6 w-full">
              <Link href={signedIn ? target : `/login?notice=verified&next=${encodeURIComponent(target)}`}>
                {signedIn ? "Open your dashboard" : "Sign in"}
                <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </main>
    </div>
  );
}

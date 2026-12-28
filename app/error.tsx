"use client";

import { useEffect } from "react";
import Link from "next/link";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    // Details stay in the console/server logs — never shown to visitors.
    console.error("[wovenly] page error:", error);
  }, [error]);

  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-start justify-center px-4 py-16 sm:px-6">
      <Logo />
      <p className="mt-10 font-mono text-xs uppercase tracking-[0.2em] text-accent">
        Something snagged
      </p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight">
        That didn&apos;t weave cleanly.
      </h1>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        An unexpected error stopped this page. Your projects and versions are
        saved — try again, or head back to your dashboard.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Button onClick={() => reset()}>Try again</Button>
        <Button asChild variant="secondary">
          <Link href="/dashboard">Open your dashboard</Link>
        </Button>
      </div>
    </main>
  );
}

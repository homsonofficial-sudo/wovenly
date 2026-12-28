import Link from "next/link";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-start justify-center px-4 py-16 sm:px-6">
      <Logo />
      <p className="mt-10 font-mono text-xs uppercase tracking-[0.2em] text-accent">
        404 — loose thread
      </p>
      <h1 className="mt-3 text-4xl font-semibold tracking-tight">
        This page isn&apos;t woven yet.
      </h1>
      <p className="mt-3 leading-relaxed text-muted-foreground">
        The page you&apos;re looking for doesn&apos;t exist, or it belongs to
        another account. Head back and keep weaving.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Button asChild>
          <Link href="/dashboard">Open your dashboard</Link>
        </Button>
        <Button asChild variant="secondary">
          <Link href="/">Back to home</Link>
        </Button>
      </div>
    </main>
  );
}

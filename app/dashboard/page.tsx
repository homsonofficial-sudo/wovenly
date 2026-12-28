import type { Metadata } from "next";
import { redirect } from "next/navigation";
import {
  BarChart3,
  CheckCircle2,
  FolderOpen,
  LayoutDashboard,
  LogOut,
  Plus,
  Settings,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { createClientOrNull } from "@/lib/supabase/server";
import { initials } from "@/lib/utils";
import { logoutAction } from "@/actions/auth";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; prompt?: string }>;
}) {
  const { notice, prompt } = await searchParams;
  const supabase = await createClientOrNull();
  // Without Supabase configured there is no session to verify, so the
  // dashboard stays closed and sends visitors to sign in (which explains
  // the not-connected state). Proxy does the same; this is the real guard.
  if (!supabase) redirect("/login?next=/dashboard");

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login?next=/dashboard");

  let displayName =
    (user.user_metadata?.full_name as string | undefined) ??
    (user.user_metadata?.name as string | undefined) ??
    null;
  const { data: profile } = await supabase
    .from("profiles")
    .select("display_name")
    .eq("id", user.id)
    .maybeSingle();
  if (profile?.display_name) displayName = profile.display_name;
  const label = displayName ?? user.email ?? "Your account";
  const firstName = displayName?.split(" ")[0];

  return (
    <div className="flex flex-1">
      <aside className="sticky top-0 hidden h-screen w-64 shrink-0 flex-col border-r border-border bg-panel md:flex">
        <div className="flex h-16 items-center border-b border-border px-5">
          <Logo href="/dashboard" />
        </div>
        <nav className="flex-1 space-y-1 px-3 py-4" aria-label="Workspace">
          <span className="flex items-center gap-2.5 rounded-[10px] bg-elevated px-3 py-2 text-sm font-medium">
            <LayoutDashboard className="size-4 text-accent" aria-hidden="true" />
            Dashboard
          </span>
          <span className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm text-muted-foreground">
            <FolderOpen className="size-4" aria-hidden="true" />
            Websites
            <span className="ml-auto font-mono text-[11px]">M2</span>
          </span>
          <span className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm text-muted-foreground">
            <BarChart3 className="size-4" aria-hidden="true" />
            Usage
            <span className="ml-auto font-mono text-[11px]">later</span>
          </span>
          <span className="flex items-center gap-2.5 rounded-[10px] px-3 py-2 text-sm text-muted-foreground">
            <Settings className="size-4" aria-hidden="true" />
            Settings
            <span className="ml-auto font-mono text-[11px]">later</span>
          </span>
        </nav>
        <div className="border-t border-border p-4">
          <div className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="flex size-9 shrink-0 items-center justify-center rounded-full bg-elevated text-xs font-semibold text-mint"
            >
              {initials(label)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{label}</p>
              {displayName && user.email && (
                <p className="truncate text-xs text-muted-foreground">
                  {user.email}
                </p>
              )}
            </div>
          </div>
          <form action={logoutAction} className="mt-3">
            <Button type="submit" variant="secondary" size="sm" className="w-full">
              <LogOut aria-hidden="true" />
              Sign out
            </Button>
          </form>
        </div>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-10 flex h-16 items-center justify-between border-b border-border bg-background/85 px-4 backdrop-blur sm:px-6">
          <div className="md:hidden">
            <Logo href="/dashboard" />
          </div>
          <p className="hidden font-mono text-xs text-muted-foreground md:block">
            dashboard
          </p>
          <form action={logoutAction} className="md:hidden">
            <Button type="submit" variant="secondary" size="sm">
              <LogOut aria-hidden="true" />
              Sign out
            </Button>
          </form>
        </header>

        <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 sm:px-6">
          {notice === "password-updated" && (
            <p className="mb-6 flex gap-2 rounded-[10px] border border-mint/30 bg-mint/10 px-3 py-2.5 text-sm">
              <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden="true" />
              Your password has been updated.
            </p>
          )}
          <h1 className="text-3xl font-semibold tracking-tight">
            {firstName ? `Welcome, ${firstName}` : "Your workspace"}
          </h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            This is where your websites will live. Accounts and this
            dashboard are Milestone 1 — project creation arrives in
            Milestone 2, and AI generation right after.
          </p>

          {prompt && (
            <Card className="mt-8 border-accent/40">
              <CardContent className="pt-6">
                <p className="font-mono text-xs text-accent">
                  your idea, saved for Milestone 2
                </p>
                <p className="mt-2 leading-relaxed">“{prompt}”</p>
                <p className="mt-2 text-sm text-muted-foreground">
                  Once project creation opens, this becomes your first
                  website brief.
                </p>
              </CardContent>
            </Card>
          )}

          <Card className="mt-8 border-dashed">
            <CardContent className="flex flex-col items-center px-6 py-14 text-center">
              <span className="flex size-14 items-center justify-center rounded-full bg-elevated">
                <FolderOpen className="size-7 text-muted-foreground" aria-hidden="true" />
              </span>
              <h2 className="mt-5 text-xl font-semibold">No websites yet</h2>
              <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
                Project creation arrives in Milestone 2. When it opens,
                you&apos;ll describe your first website here and watch
                Wovenly weave it.
              </p>
              <Button disabled className="mt-6" aria-disabled="true">
                <Plus aria-hidden="true" />
                New website — Milestone 2
              </Button>
            </CardContent>
          </Card>

          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <Card>
              <CardContent className="pt-6">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <BarChart3 className="size-4 text-mint" aria-hidden="true" />
                  Usage
                </p>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                  Generation usage will appear here once AI building opens
                  in Milestone 3 — real numbers from your account, never
                  estimates dressed up as facts.
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <CheckCircle2 className="size-4 text-mint" aria-hidden="true" />
                  Signed in as
                </p>
                <p className="mt-2 break-all text-sm text-muted-foreground">
                  {label}
                  {displayName && user.email ? ` · ${user.email}` : ""}
                </p>
              </CardContent>
            </Card>
          </div>
        </main>
      </div>
    </div>
  );
}

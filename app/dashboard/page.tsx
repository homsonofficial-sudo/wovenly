import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CheckCircle2, Plus } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import {
  EmptyWebsites,
  WebsiteCards,
} from "@/components/projects/website-list";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireDashboardUser } from "@/lib/dashboard-user";
import { fetchUserProjects } from "@/lib/dashboard/projects";

export const metadata: Metadata = { title: "Dashboard" };

const RECENT_LIMIT = 6;

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{
    notice?: string;
    prompt?: string;
    q?: string;
    sort?: string;
  }>;
}) {
  const { notice, prompt, q, sort } = await searchParams;
  // Search/sort moved to the Websites page; keep old links working.
  if (q !== undefined || sort !== undefined) {
    const params = new URLSearchParams();
    if (q) params.set("q", q);
    if (sort) params.set("sort", sort);
    redirect(`/dashboard/websites?${params.toString()}`);
  }
  const ctx = await requireDashboardUser();
  const { user, displayName, label } = ctx;
  const firstName = displayName?.split(" ")[0];
  const { projects: all, error } = await fetchUserProjects(ctx);
  const recent = all.slice(0, RECENT_LIMIT);
  const newProjectHref = prompt
    ? `/dashboard/projects/new?prompt=${encodeURIComponent(prompt)}`
    : "/dashboard/projects/new";

  return (
    <DashboardShell label={label} email={user.email}>
      {notice === "password-updated" && (
        <p className="mb-6 flex gap-2 rounded-[10px] border border-mint/30 bg-mint/10 px-3 py-2.5 text-sm">
          <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden="true" />
          Your password has been updated.
        </p>
      )}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            {firstName ? `Welcome, ${firstName}` : "Your workspace"}
          </h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Your website projects live here. Create one, write the brief, and
            then generate it with AI.
          </p>
        </div>
        <Button asChild>
          <Link href={newProjectHref}>
            <Plus aria-hidden="true" />
            New website
          </Link>
        </Button>
      </div>

      {prompt && (
        <Card className="mt-8 border-accent/40">
          <CardContent className="pt-6">
            <p className="font-mono text-xs text-accent">your idea from the homepage</p>
            <p className="mt-2 leading-relaxed">“{prompt}”</p>
            <Button asChild size="sm" className="mt-4">
              <Link href={newProjectHref}>Turn this into a project</Link>
            </Button>
          </CardContent>
        </Card>
      )}

      {error ? (
        <p
          role="alert"
          className="mt-8 rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-200"
        >
          Could not load your projects: {error}
        </p>
      ) : all.length === 0 ? (
        <div className="mt-8">
          <EmptyWebsites newProjectHref={newProjectHref} />
        </div>
      ) : (
        <>
          <div className="mt-10 flex items-center justify-between gap-4">
            <h2 className="text-xl font-semibold tracking-tight">
              Recent websites
            </h2>
            <Link
              href="/dashboard/websites"
              className="inline-flex items-center gap-1.5 text-sm text-accent underline-offset-4 hover:underline"
            >
              View all websites
              <ArrowRight className="size-4" aria-hidden="true" />
            </Link>
          </div>
          <div className="mt-4">
            <WebsiteCards projects={recent} />
          </div>
          {all.length > RECENT_LIMIT && (
            <p className="mt-4 text-sm text-muted-foreground">
              Showing {RECENT_LIMIT} of {all.length} websites.{" "}
              <Link
                href="/dashboard/websites"
                className="text-accent underline underline-offset-4"
              >
                See them all
              </Link>
            </p>
          )}
        </>
      )}
    </DashboardShell>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { Plus } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import {
  EmptyWebsites,
  WebsiteCards,
  WebsiteSearchForm,
} from "@/components/projects/website-list";
import { Button } from "@/components/ui/button";
import { requireDashboardUser } from "@/lib/dashboard-user";
import { fetchUserProjects } from "@/lib/dashboard/projects";
import {
  filterAndSortProjects,
  type ProjectSort,
} from "@/lib/validations/project";

export const metadata: Metadata = { title: "Your websites" };

export default async function WebsitesPage({
  searchParams,
}: {
  searchParams: Promise<{ q?: string; sort?: string }>;
}) {
  const { q = "", sort: sortParam } = await searchParams;
  const sort: ProjectSort = sortParam === "name" ? "name" : "recent";
  const ctx = await requireDashboardUser("/dashboard/websites");
  const { projects: all, error } = await fetchUserProjects(ctx);
  const projects = filterAndSortProjects(all, q, sort);

  return (
    <DashboardShell label={ctx.label} email={ctx.user.email}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">
            Your websites
          </h1>
          <p className="mt-2 max-w-2xl text-muted-foreground">
            Every website you have created with Wovenly, newest first.
          </p>
        </div>
        <Button asChild>
          <Link href="/dashboard/projects/new">
            <Plus aria-hidden="true" />
            New website
          </Link>
        </Button>
      </div>

      {error ? (
        <p
          role="alert"
          className="mt-8 rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-200"
        >
          Could not load your websites: {error}
        </p>
      ) : all.length === 0 ? (
        <div className="mt-8">
          <EmptyWebsites newProjectHref="/dashboard/projects/new" />
        </div>
      ) : (
        <>
          <div className="mt-8">
            <WebsiteSearchForm q={q} sort={sort} />
          </div>
          {projects.length === 0 ? (
            <p className="mt-8 text-sm text-muted-foreground">
              No websites match “{q}”.{" "}
              <Link href="/dashboard/websites" className="text-accent underline">
                Clear search
              </Link>
            </p>
          ) : (
            <div className="mt-6">
              <WebsiteCards projects={projects} />
            </div>
          )}
        </>
      )}
    </DashboardShell>
  );
}

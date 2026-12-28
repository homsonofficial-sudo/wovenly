import type { Metadata } from "next";
import Link from "next/link";
import { CheckCircle2, FolderOpen, Plus, Search } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import { StatusBadge } from "@/components/projects/project-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { requireDashboardUser } from "@/lib/dashboard-user";
import {
  filterAndSortProjects,
  type ProjectListItem,
  type ProjectSort,
} from "@/lib/validations/project";

export const metadata: Metadata = { title: "Dashboard" };

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ notice?: string; prompt?: string; q?: string; sort?: string }>;
}) {
  const { notice, prompt, q = "", sort: sortParam } = await searchParams;
  const sort: ProjectSort = sortParam === "name" ? "name" : "recent";
  const { supabase, user, displayName, label } = await requireDashboardUser();
  const firstName = displayName?.split(" ")[0];

  const { data, error } = await supabase
    .from("projects")
    .select("id, name, description, prompt, status, created_at, updated_at")
    .eq("owner_id", user.id)
    .order("updated_at", { ascending: false });
  const projects = filterAndSortProjects(
    (data ?? []) as ProjectListItem[],
    q,
    sort,
  );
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
            it&apos;s ready for AI generation in Milestone 3.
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
        <p role="alert" className="mt-8 rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-200">
          Could not load your projects: {error.message}
        </p>
      ) : (data ?? []).length === 0 ? (
        <Card className="mt-8 border-dashed">
          <CardContent className="flex flex-col items-center px-6 py-14 text-center">
            <span className="flex size-14 items-center justify-center rounded-full bg-elevated">
              <FolderOpen className="size-7 text-muted-foreground" aria-hidden="true" />
            </span>
            <h2 className="mt-5 text-xl font-semibold">No websites yet</h2>
            <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
              Create your first project and describe the website you want.
              The brief is saved now; AI generation arrives in Milestone 3.
            </p>
            <Button asChild className="mt-6">
              <Link href={newProjectHref}>
                <Plus aria-hidden="true" />
                Create your first website
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <>
          <form method="get" className="mt-8 flex flex-wrap items-end gap-3">
            <div className="min-w-56 flex-1">
              <label htmlFor="project-search" className="sr-only">
                Search projects
              </label>
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  id="project-search"
                  name="q"
                  defaultValue={q}
                  placeholder="Search by name, description or prompt…"
                  className="flex h-10 w-full rounded-[10px] border border-border bg-elevated pl-9 pr-3 text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
            <div>
              <label htmlFor="project-sort" className="sr-only">
                Sort projects
              </label>
              <select
                id="project-sort"
                name="sort"
                defaultValue={sort}
                className="h-10 rounded-[10px] border border-border bg-elevated px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <option value="recent">Recently updated</option>
                <option value="name">Name A–Z</option>
              </select>
            </div>
            <Button type="submit" variant="secondary">
              Apply
            </Button>
          </form>

          {projects.length === 0 ? (
            <p className="mt-8 text-sm text-muted-foreground">
              No projects match “{q}”.{" "}
              <Link href="/dashboard" className="text-accent underline">
                Clear search
              </Link>
            </p>
          ) : (
            <ul className="mt-6 grid gap-4 sm:grid-cols-2">
              {projects.map((project) => (
                <li key={project.id}>
                  <Card className="h-full transition-colors hover:border-accent/50">
                    <CardContent className="pt-6">
                      <div className="flex items-start justify-between gap-3">
                        <h2 className="min-w-0 truncate text-lg font-semibold">
                          <Link
                            href={`/dashboard/projects/${project.id}`}
                            className="hover:text-accent"
                          >
                            {project.name}
                          </Link>
                        </h2>
                        <StatusBadge status={project.status} />
                      </div>
                      <p className="mt-2 line-clamp-2 min-h-10 text-sm leading-relaxed text-muted-foreground">
                        {project.description ??
                          project.prompt ??
                          "No description yet."}
                      </p>
                      <p className="mt-4 font-mono text-[11px] text-muted-foreground">
                        created {formatDate(project.created_at)} · updated{" "}
                        {formatDate(project.updated_at)}
                      </p>
                    </CardContent>
                  </Card>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </DashboardShell>
  );
}

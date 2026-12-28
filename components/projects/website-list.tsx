import Link from "next/link";
import { FolderOpen, Plus, Search } from "lucide-react";
import { StatusBadge } from "@/components/projects/project-ui";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type {
  ProjectListItem,
  ProjectSort,
} from "@/lib/validations/project";

export function formatProjectDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export function WebsiteCards({ projects }: { projects: ProjectListItem[] }) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2">
      {projects.map((project) => (
        <li key={project.id}>
          <Card className="h-full transition-all duration-300 ease-out hover:-translate-y-1 hover:border-accent/50 hover:shadow-[0_24px_48px_-20px_rgb(139_124_255/0.35)]">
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
                {project.description ?? project.prompt ?? "No description yet."}
              </p>
              <p className="mt-4 font-mono text-[11px] text-muted-foreground">
                created {formatProjectDate(project.created_at)} · updated{" "}
                {formatProjectDate(project.updated_at)}
              </p>
            </CardContent>
          </Card>
        </li>
      ))}
    </ul>
  );
}

export function EmptyWebsites({ newProjectHref }: { newProjectHref: string }) {
  return (
    <Card className="border-dashed">
      <CardContent className="flex flex-col items-center px-6 py-14 text-center">
        <span className="flex size-16 items-center justify-center rounded-full border border-mint/30 bg-mint/10 shadow-[0_0_40px_-8px_rgb(66_214_176/0.5)]">
          <FolderOpen className="size-7 text-mint" aria-hidden="true" />
        </span>
        <h2 className="mt-5 text-xl font-semibold">No websites yet</h2>
        <p className="mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
          Create your first project and describe the website you want.
          Describe it, approve the AI plan, and generate your website.
        </p>
        <Button asChild className="mt-6">
          <Link href={newProjectHref}>
            <Plus aria-hidden="true" />
            Create your first website
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}

export function WebsiteSearchForm({
  q,
  sort,
}: {
  q: string;
  sort: ProjectSort;
}) {
  return (
    <form
      method="get"
      action="/dashboard/websites"
      className="flex flex-wrap items-end gap-3"
    >
      <div className="min-w-56 flex-1">
        <label htmlFor="project-search" className="sr-only">
          Search websites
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
            className="flex h-11 w-full rounded-[10px] border border-border bg-elevated pl-9 pr-3 text-sm transition-all duration-200 placeholder:text-muted-foreground/70 hover:border-[#35415a] focus-visible:border-accent/70 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20"
          />
        </div>
      </div>
      <div>
        <label htmlFor="project-sort" className="sr-only">
          Sort websites
        </label>
        <select
          id="project-sort"
          name="sort"
          defaultValue={sort}
          className="h-11 rounded-[10px] border border-border bg-elevated px-3 text-sm transition-all duration-200 hover:border-[#35415a] focus-visible:border-accent/70 focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-accent/20"
        >
          <option value="recent">Recently updated</option>
          <option value="name">Name A–Z</option>
        </select>
      </div>
      <Button type="submit" variant="secondary">
        Apply
      </Button>
    </form>
  );
}

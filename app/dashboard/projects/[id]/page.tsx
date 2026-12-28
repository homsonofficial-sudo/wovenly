import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Sparkles } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import {
  DeleteProjectButton,
  DuplicateProjectButton,
  ProjectForm,
  StatusBadge,
} from "@/components/projects/project-ui";
import { Card, CardContent } from "@/components/ui/card";
import { requireDashboardUser } from "@/lib/dashboard-user";
import {
  projectIdSchema,
  type ProjectListItem,
} from "@/lib/validations/project";

export const metadata: Metadata = { title: "Website project" };

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
}

export default async function ProjectPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!projectIdSchema.safeParse(id).success) notFound();
  const { supabase, user, label } = await requireDashboardUser(
    `/dashboard/projects/${id}`,
  );

  // Owner-scoped query + RLS: another user's project is indistinguishable
  // from a nonexistent one (no existence leak).
  const { data } = await supabase
    .from("projects")
    .select("id, name, description, prompt, status, created_at, updated_at")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!data) notFound();
  const project = data as ProjectListItem;

  return (
    <DashboardShell label={label} email={user.email}>
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to dashboard
      </Link>

      <div className="mt-4 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="break-words text-3xl font-semibold tracking-tight">
              {project.name}
            </h1>
            <StatusBadge status={project.status} />
          </div>
          <p className="mt-2 font-mono text-xs text-muted-foreground">
            created {formatDate(project.created_at)} · updated{" "}
            {formatDate(project.updated_at)}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <DuplicateProjectButton projectId={project.id} />
          <DeleteProjectButton projectId={project.id} projectName={project.name} />
        </div>
      </div>

      <Card className="mt-8 border-accent/40">
        <CardContent className="pt-6">
          <p className="flex items-center gap-2 font-medium">
            <Sparkles className="size-4 text-accent" aria-hidden="true" />
            Workspace coming next
          </p>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            Your brief below is saved to this project. AI generation arrives
            in <strong className="text-foreground">Milestone 3</strong> and
            the editing workspace (files, live preview, chat edits) in{" "}
            <strong className="text-foreground">Milestone 4</strong>. Until
            then, this page is where you refine the brief — nothing here
            pretends to generate yet.
          </p>
          {project.prompt ? (
            <blockquote className="mt-4 rounded-[10px] border border-border bg-elevated px-4 py-3 leading-relaxed">
              “{project.prompt}”
            </blockquote>
          ) : (
            <p className="mt-4 text-sm text-muted-foreground">
              No brief yet — add one below so Milestone 3 has something to
              weave.
            </p>
          )}
        </CardContent>
      </Card>

      <Card className="mt-6">
        <CardContent className="pt-6">
          <h2 className="mb-5 text-lg font-semibold">Project details</h2>
          <ProjectForm
            mode="edit"
            projectId={project.id}
            initialName={project.name}
            initialDescription={project.description ?? ""}
            initialPrompt={project.prompt ?? ""}
          />
        </CardContent>
      </Card>
    </DashboardShell>
  );
}

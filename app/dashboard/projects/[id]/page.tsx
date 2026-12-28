import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import { AiPanel } from "@/components/projects/ai-panel";
import { isAiConfigured } from "@/lib/ai/gemini";
import { parseStoredPlan } from "@/lib/validations/plan";
import {
  DeleteProjectButton,
  DuplicateProjectButton,
  ProjectForm,
  StatusBadge,
} from "@/components/projects/project-ui";
import { Button } from "@/components/ui/button";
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
    .select("id, name, description, prompt, plan, status, created_at, updated_at")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!data) notFound();
  const project = data as ProjectListItem;
  const plan = parseStoredPlan((data as { plan?: unknown }).plan);
  const { data: fileRows } = await supabase
    .from("project_files")
    .select("path, content")
    .eq("project_id", id)
    .order("path", { ascending: true });
  const files = (fileRows ?? []).map((row) => ({
    path: row.path as string,
    size: (row.content as string).length,
  }));

  // Version history summary (Milestone 6): count + latest save time.
  const { count: versionCount } = await supabase
    .from("project_versions")
    .select("id", { count: "exact", head: true })
    .eq("project_id", id);
  const { data: latestVersion } = await supabase
    .from("project_versions")
    .select("version_number, created_at")
    .eq("project_id", id)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();

  const planOutOfSync =
    Boolean(plan?.generatedAt) &&
    files.length > 0 &&
    Boolean(latestVersion?.created_at) &&
    new Date(plan!.generatedAt!).getTime() >
      new Date(latestVersion!.created_at as string).getTime();

  return (
    <DashboardShell label={label} email={user.email}>
      <Link
        href="/dashboard"
        className="inline-flex min-h-10 items-center gap-1.5 text-sm text-muted-foreground transition-colors duration-200 hover:text-foreground"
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
            {versionCount
              ? ` · ${versionCount} ${versionCount === 1 ? "version" : "versions"}${
                  latestVersion
                    ? ` · last saved ${formatDate(latestVersion.created_at as string)}`
                    : ""
                }`
              : ""}
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          {files.length > 0 && (
            <Button asChild variant="mint">
              <Link href={`/dashboard/projects/${project.id}/workspace`}>
                <Eye className="size-4" aria-hidden="true" />
                Open workspace / Preview
              </Link>
            </Button>
          )}
          <DuplicateProjectButton projectId={project.id} />
          <DeleteProjectButton projectId={project.id} projectName={project.name} />
        </div>
      </div>

      {project.prompt ? (
        <blockquote className="mt-6 rounded-[12px] border-l-4 border border-accent/40 bg-accent/[0.07] px-5 py-4 text-pretty leading-relaxed">
          “{project.prompt}”
        </blockquote>
      ) : null}

      {planOutOfSync && (
        <p
          role="status"
          className="mt-6 rounded-[12px] border border-amber-400/40 bg-amber-400/10 px-5 py-4 text-sm leading-relaxed text-amber-100"
        >
          The plan changed since this website was generated. Regenerate the
          website below to apply the new plan — your current version stays
          in version history.
        </p>
      )}

      <AiPanel
        projectId={project.id}
        hasPrompt={Boolean(project.prompt?.trim())}
        initialPlan={plan}
        initialFiles={files}
        status={project.status}
        aiConfigured={isAiConfigured()}
      />

      <Card className="mt-6" id="project-details">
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

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Eye } from "lucide-react";
import { WorkspaceLoader } from "@/components/workspace/workspace-loader";
import { Button } from "@/components/ui/button";
import { requireDashboardUser } from "@/lib/dashboard-user";
import {
  projectIdSchema,
  type ProjectListItem,
} from "@/lib/validations/project";
import type { VersionSummary } from "@/lib/workspace/versions";

export const metadata: Metadata = { title: "Workspace" };

export default async function WorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!projectIdSchema.safeParse(id).success) notFound();
  const { supabase, user } = await requireDashboardUser(
    `/dashboard/projects/${id}/workspace`,
  );

  // Owner-scoped query + RLS: another user's project is
  // indistinguishable from a nonexistent one (no existence leak).
  const { data } = await supabase
    .from("projects")
    .select("id, name, status")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!data) notFound();
  const project = data as Pick<ProjectListItem, "id" | "name" | "status">;

  const { data: fileRows } = await supabase
    .from("project_files")
    .select("path, content")
    .eq("project_id", id)
    .order("path", { ascending: true });
  const files = (fileRows ?? []).map((row) => ({
    path: row.path as string,
    content: row.content as string,
  }));

  // AI chat history (project's first conversation, same one the AI
  // routes append to). Latest 50 messages, oldest first for display.
  const { data: conversation } = await supabase
    .from("ai_conversations")
    .select("id")
    .eq("project_id", id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  let initialMessages: {
    id: string;
    role: "user" | "assistant";
    content: string;
    changedPaths?: string[];
  }[] = [];
  if (conversation) {
    const { data: messageRows } = await supabase
      .from("ai_messages")
      .select("id, role, content, operations")
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: false })
      .limit(50);
    initialMessages = [...(messageRows ?? [])]
      .reverse()
      .filter((row) => row.role === "user" || row.role === "assistant")
      .map((row) => ({
        id: row.id as string,
        role: row.role as "user" | "assistant",
        content: row.content as string,
        changedPaths: Array.isArray(row.operations)
          ? (row.operations as { path?: unknown }[])
              .map((op) => op.path)
              .filter((path): path is string => typeof path === "string")
          : undefined,
      }));
  }

  // Version history (Milestone 6), newest first. Snapshot contents
  // stay server-side; only the file count crosses to the client.
  const { data: versionRows } = await supabase
    .from("project_versions")
    .select("version_number, summary, created_at, snapshot")
    .eq("project_id", id)
    .order("version_number", { ascending: false })
    .limit(100);
  const initialVersions: VersionSummary[] = (versionRows ?? []).map(
    (row) => ({
      versionNumber: row.version_number as number,
      summary: row.summary as string,
      createdAt: row.created_at as string,
      fileCount: Array.isArray(row.snapshot) ? row.snapshot.length : 0,
    }),
  );

  if (files.length === 0) {
    return (
      <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col items-start justify-center px-4 py-16 sm:px-6">
        <Link
          href={`/dashboard/projects/${id}`}
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Back to project
        </Link>
        <h1 className="mt-6 text-3xl font-semibold tracking-tight">
          Nothing to preview yet
        </h1>
        <p className="mt-3 leading-relaxed text-muted-foreground">
          “{project.name}” has no generated files yet. Generate the website
          from its plan first — then this workspace shows a live preview
          beside the code, and you can edit both.
        </p>
        <Button asChild className="mt-6">
          <Link href={`/dashboard/projects/${id}`}>
            <Eye className="size-4" aria-hidden="true" />
            Go generate the website
          </Link>
        </Button>
      </main>
    );
  }

  return (
    <main className="flex h-dvh min-h-0 w-full flex-col">
      <WorkspaceLoader
        projectId={project.id}
        projectName={project.name}
        status={project.status}
        initialFiles={files}
        initialMessages={initialMessages}
        initialVersions={initialVersions}
      />
    </main>
  );
}

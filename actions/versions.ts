"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { languageForPath, sanitizePackageJson } from "@/lib/ai/files";
import { createClientOrNull } from "@/lib/supabase/server";
import { projectIdSchema } from "@/lib/validations/project";
import {
  parseVersionSnapshot,
  restoredVersionLabel,
  type VersionSummary,
} from "@/lib/workspace/versions";

export type RestoreVersionResult =
  | {
      ok: true;
      /** The restored file set (now the live files). */
      files: { path: string; content: string }[];
      /** New version created by the restore — history is never destroyed. */
      version: VersionSummary;
      notes: string[];
    }
  | { ok: false; error: string };

const versionNumberSchema = z.number().int().positive().max(100_000);

/**
 * Restore a previous version snapshot (Milestone 6).
 *
 * Owner-scoped like every mutation (RLS is the backstop): another
 * user's project or version is indistinguishable from a missing
 * one. The snapshot is re-validated with the generation schemas
 * before anything is written. Restoring replaces the live files
 * AND appends a new version labelled "Restored version N", so the
 * pre-restore state stays in history and can itself be restored.
 */
export async function restoreVersionAction(
  projectId: unknown,
  versionNumber: unknown,
): Promise<RestoreVersionResult> {
  const parsedId = projectIdSchema.safeParse(projectId);
  if (!parsedId.success) return { ok: false, error: "Invalid project id" };
  const parsedVersion = versionNumberSchema.safeParse(versionNumber);
  if (!parsedVersion.success) {
    return { ok: false, error: "Invalid version number" };
  }

  const supabase = await createClientOrNull();
  if (!supabase) {
    return {
      ok: false,
      error:
        "Wovenly isn't connected to its database yet, so versions can't be restored in this preview.",
    };
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { ok: false, error: "Please sign in again to continue." };

  const { data: project } = await supabase
    .from("projects")
    .select("id")
    .eq("id", parsedId.data)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!project) {
    return {
      ok: false,
      error: "Project not found, or you don't have access to it.",
    };
  }

  const { data: versionRow } = await supabase
    .from("project_versions")
    .select("version_number, snapshot")
    .eq("project_id", parsedId.data)
    .eq("version_number", parsedVersion.data)
    .maybeSingle();
  if (!versionRow) {
    return {
      ok: false,
      error: `Version ${parsedVersion.data} not found, or you don't have access to it.`,
    };
  }

  const snapshotFiles = parseVersionSnapshot(versionRow.snapshot);
  if (!snapshotFiles) {
    return {
      ok: false,
      error: `Version ${parsedVersion.data} is stored in a format Wovenly can't safely restore. Your current files are unchanged.`,
    };
  }
  // Dependency allowlist applies on restore too.
  const { files, notes } = sanitizePackageJson(snapshotFiles);

  // Replace the live file set: delete then insert (same as
  // generation). Zero-row checks keep silent no-ops impossible.
  const { error: deleteError } = await supabase
    .from("project_files")
    .delete()
    .eq("project_id", parsedId.data);
  if (deleteError) {
    return {
      ok: false,
      error: `Could not restore version ${parsedVersion.data}: ${deleteError.message}`,
    };
  }

  const now = new Date().toISOString();
  const { data: inserted, error: insertError } = await supabase
    .from("project_files")
    .insert(
      files.map((file) => ({
        project_id: parsedId.data,
        path: file.path,
        content: file.content,
        language: languageForPath(file.path),
        updated_at: now,
      })),
    )
    .select("path");
  if (insertError || !inserted || inserted.length !== files.length) {
    return {
      ok: false,
      error: `Restore failed while writing files${
        insertError ? `: ${insertError.message}` : ""
      }. Regenerate the website or restore another version to recover.`,
    };
  }

  const { data: updatedProject, error: projectError } = await supabase
    .from("projects")
    .update({ status: "ready", updated_at: now })
    .eq("id", parsedId.data)
    .eq("owner_id", user.id)
    .select("id");
  if (projectError || !updatedProject || updatedProject.length === 0) {
    notes.push(
      "Files were restored but the project timestamp could not be updated.",
    );
  }

  // Append the restore as a brand-new version — history is append-only.
  const { data: latest } = await supabase
    .from("project_versions")
    .select("version_number")
    .eq("project_id", parsedId.data)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const newVersionNumber = (latest?.version_number ?? 0) + 1;
  const summary = restoredVersionLabel(parsedVersion.data);
  const { data: newVersion, error: versionError } = await supabase
    .from("project_versions")
    .insert({
      project_id: parsedId.data,
      version_number: newVersionNumber,
      summary,
      snapshot: files,
      modified_paths: files.map((f) => f.path),
      created_by: user.id,
    })
    .select("version_number, summary, created_at")
    .maybeSingle();
  if (versionError || !newVersion) {
    notes.push(
      `Files were restored but the new version snapshot failed${
        versionError ? `: ${versionError.message}` : ""
      }.`,
    );
  }

  revalidatePath(`/dashboard/projects/${parsedId.data}`);
  revalidatePath(`/dashboard/projects/${parsedId.data}/workspace`);
  return {
    ok: true,
    files: files.map((f) => ({ path: f.path, content: f.content })),
    version: {
      versionNumber: newVersion?.version_number ?? newVersionNumber,
      summary: newVersion?.summary ?? summary,
      createdAt: newVersion?.created_at ?? now,
      fileCount: files.length,
    },
    notes,
  };
}

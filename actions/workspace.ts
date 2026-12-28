"use server";

import { revalidatePath } from "next/cache";
import { languageForPath, sanitizePackageJson } from "@/lib/ai/files";
import { createClientOrNull } from "@/lib/supabase/server";
import { projectIdSchema } from "@/lib/validations/project";
import { saveFilesSchema } from "@/lib/workspace/save-schema";

export type SaveFilesResult =
  | {
      ok: true;
      versionNumber: number;
      /** Final saved contents (package.json may have been sanitised). */
      saved: { path: string; content: string }[];
      notes: string[];
    }
  | { ok: false; error: string };

/**
 * Persist manual edits from the workspace editor.
 *
 * Owner-scoped like every other mutation (RLS is the backstop):
 * another user's project is indistinguishable from a missing one.
 * Only files that already exist in the project can be edited in
 * Milestone 4 — no creating/deleting files by hand yet. A full
 * version snapshot labelled "Manual edit" is stored, same as
 * generation snapshots.
 */
export async function saveProjectFilesAction(
  projectId: unknown,
  edits: unknown,
): Promise<SaveFilesResult> {
  const parsedId = projectIdSchema.safeParse(projectId);
  if (!parsedId.success) return { ok: false, error: "Invalid project id" };
  const parsedEdits = saveFilesSchema.safeParse(edits);
  if (!parsedEdits.success) {
    return {
      ok: false,
      error: parsedEdits.error.issues[0]?.message ?? "Invalid file edits.",
    };
  }

  const supabase = await createClientOrNull();
  if (!supabase) {
    return {
      ok: false,
      error:
        "Wovenly isn't connected to its database yet, so changes can't be saved in this preview.",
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

  const { data: existingRows, error: readError } = await supabase
    .from("project_files")
    .select("path, content")
    .eq("project_id", parsedId.data)
    .order("path", { ascending: true });
  if (readError) {
    return { ok: false, error: `Could not load project files: ${readError.message}` };
  }
  const existing = new Map(
    (existingRows ?? []).map((row) => [row.path as string, row.content as string]),
  );
  for (const edit of parsedEdits.data) {
    if (!existing.has(edit.path)) {
      return {
        ok: false,
        error: `"${edit.path}" isn't part of this project yet — creating new files by hand isn't supported yet.`,
      };
    }
  }

  // Dependency allowlist applies to manual package.json edits too.
  const { files: sanitized, notes } = sanitizePackageJson(parsedEdits.data);
  const saved = sanitized.map((f) => ({ path: f.path, content: f.content }));

  const now = new Date().toISOString();
  for (const file of saved) {
    const { data: updated, error } = await supabase
      .from("project_files")
      .update({
        content: file.content,
        language: languageForPath(file.path),
        updated_at: now,
      })
      .eq("project_id", parsedId.data)
      .eq("path", file.path)
      .select("path");
    if (error) {
      console.error("[wovenly] save file:", error.message); return { ok: false, error: `Could not save ${file.path}. Please try again.` };
    }
    if (!updated || updated.length === 0) {
      return {
        ok: false,
        error: `Could not save ${file.path}: file not found, or you don't have access to it.`,
      };
    }
  }

  await supabase
    .from("projects")
    .update({ updated_at: now })
    .eq("id", parsedId.data)
    .eq("owner_id", user.id);

  // Full snapshot of the post-edit file set, version increments.
  const snapshot = [...existing.entries()].map(([path, content]) => ({
    path,
    content: saved.find((f) => f.path === path)?.content ?? content,
  }));
  const { data: latest } = await supabase
    .from("project_versions")
    .select("version_number")
    .eq("project_id", parsedId.data)
    .order("version_number", { ascending: false })
    .limit(1)
    .maybeSingle();
  const versionNumber = (latest?.version_number ?? 0) + 1;
  const { error: versionError } = await supabase
    .from("project_versions")
    .insert({
      project_id: parsedId.data,
      version_number: versionNumber,
      summary: `Manual edit: ${saved.map((f) => f.path).join(", ")}`,
      snapshot,
      modified_paths: saved.map((f) => f.path),
      created_by: user.id,
    });
  if (versionError) {
    notes.push(
      "Files were saved, but the version snapshot could not be stored.",
    );
  }

  revalidatePath(`/dashboard/projects/${parsedId.data}`);
  revalidatePath(`/dashboard/projects/${parsedId.data}/workspace`);
  return { ok: true, versionNumber, saved, notes };
}

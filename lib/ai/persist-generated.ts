import { languageForPath, sanitizePackageJson, type GeneratedFile } from "./files";
import { recordConversation, recordUsage, type AiContext } from "./service";
import type { AiUsage } from "./gemini";
import { insertVersionSnapshot } from "@/lib/workspace/version-insert";
import { clearGenerationPartials } from "./generation-store";

/**
 * Persist a validated generated file set: claim the project (status
 * CAS), replace files, snapshot a version, mark ready, record
 * usage/conversation. Shared by single-shot /api/ai/generate and
 * file-by-file /api/ai/generate-complete so both save identically.
 */

export type PersistResult =
  | {
      ok: true;
      versionNumber: number;
      notes: string[];
      files: Array<{ path: string; size: number }>;
    }
  | { ok: false; status: number; error: string };

export async function setProjectStatus(
  ctx: AiContext,
  status: "generating" | "ready" | "error",
) {
  await ctx.supabase
    .from("projects")
    .update({ status, updated_at: new Date().toISOString() })
    .eq("id", ctx.project.id)
    .eq("owner_id", ctx.userId);
}

/** Claim via status CAS; false when another generation is running. */
export async function claimProjectForGeneration(
  ctx: AiContext,
): Promise<boolean> {
  const { data: claimed, error } = await ctx.supabase
    .from("projects")
    .update({ status: "generating", updated_at: new Date().toISOString() })
    .eq("id", ctx.project.id)
    .eq("owner_id", ctx.userId)
    .neq("status", "generating")
    .select("id");
  return !error && Boolean(claimed && claimed.length > 0);
}

export async function persistGeneratedFiles(input: {
  ctx: AiContext;
  summary: string;
  files: GeneratedFile[];
  usage: AiUsage | null;
  siteName: string;
  /** Claim already held (single-shot claims before generating). */
  alreadyClaimed?: boolean;
}): Promise<PersistResult> {
  const { ctx } = input;
  if (!input.alreadyClaimed && !(await claimProjectForGeneration(ctx))) {
    return {
      ok: false,
      status: 409,
      error:
        "This website is already generating. Wait for it to finish, then try again.",
    };
  }
  try {
    const { files, notes } = sanitizePackageJson(input.files);
    const { error: deleteError } = await ctx.supabase
      .from("project_files")
      .delete()
      .eq("project_id", ctx.project.id);
    if (deleteError) throw new Error(deleteError.message);

    const now = new Date().toISOString();
    const { error: insertError } = await ctx.supabase
      .from("project_files")
      .insert(
        files.map((file) => ({
          project_id: ctx.project.id,
          path: file.path,
          content: file.content,
          language: languageForPath(file.path),
          updated_at: now,
        })),
      );
    if (insertError) throw new Error(insertError.message);

    const stored = await insertVersionSnapshot(ctx.supabase, {
      projectId: ctx.project.id,
      summary: input.summary,
      snapshot: files,
      modifiedPaths: files.map((f) => f.path),
      createdBy: ctx.userId,
    });
    const versionNumber = stored?.versionNumber ?? 0;
    if (!stored) {
      notes.push("Files were saved, but the version snapshot could not be stored.");
    }

    await clearGenerationPartials(ctx);
    await setProjectStatus(ctx, "ready");
    await recordUsage(ctx, "generate", input.usage, true);
    await recordConversation(
      ctx,
      `Generate the website from the approved plan for "${input.siteName}".`,
      `${input.summary} (version ${versionNumber}, ${files.length} files)`,
      files.map((f) => ({ type: "CREATE_FILE", path: f.path })),
    );
    return {
      ok: true,
      versionNumber,
      notes,
      files: files.map((f) => ({ path: f.path, size: f.content.length })),
    };
  } catch {
    await setProjectStatus(ctx, "error");
    await recordUsage(ctx, "generate", input.usage, false);
    return {
      ok: false,
      status: 500,
      error: "Generation failed while saving files. Please try again.",
    };
  }
}

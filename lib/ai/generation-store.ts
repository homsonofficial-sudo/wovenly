import { languageForPath } from "./files";
import {
  FILE_SEQUENCE,
  type CompletedFile,
  type PartialFile,
} from "./file-sequence";
import type { AiContext } from "./service";

/**
 * Supabase mediator store for file-by-file generation.
 *
 * Completed files are upserted into project_files the moment they
 * validate (so output is pulled into the workspace incrementally,
 * not held in browser state), and recorded in generation_partials
 * as 'completed'. Truncated partials go ONLY to generation_partials
 * ('partial') so half-written code never breaks the live site.
 * The client pulls GET /api/ai/generation-state on mount to resume
 * after a refresh/failure.
 *
 * Migration 0004 creates generation_partials. Until Homson runs
 * it, every partials-table call fails soft (try/catch + error
 * check): completed files still land in project_files, state
 * falls back to those, and client sequence state keeps working.
 */

const AI_PATHS = FILE_SEQUENCE.filter((f) => !f.templated).map((f) => f.path);

async function touchProject(ctx: AiContext) {
  await ctx.supabase
    .from("projects")
    .update({ status: "generating", updated_at: new Date().toISOString() })
    .eq("id", ctx.project.id)
    .eq("owner_id", ctx.userId);
}

/** Persist a validated file immediately + mark it completed. */
export async function storeCompletedFile(
  ctx: AiContext,
  file: CompletedFile,
): Promise<void> {
  const now = new Date().toISOString();
  try {
    await ctx.supabase.from("project_files").upsert(
      {
        project_id: ctx.project.id,
        path: file.path,
        content: file.content,
        language: languageForPath(file.path),
        updated_at: now,
      },
      { onConflict: "project_id,path" },
    );
  } catch {
    // Client state still holds the file; generate-complete re-saves.
  }
  try {
    await ctx.supabase.from("generation_partials").upsert(
      {
        project_id: ctx.project.id,
        path: file.path,
        content: file.content,
        state: "completed",
        problem: null,
        updated_at: now,
      },
      { onConflict: "project_id,path" },
    );
  } catch {
    // Table missing until migration 0004 runs — fall back silently.
  }
  await touchProject(ctx);
}

/** Store a truncated partial for resume-continuation. */
export async function storePartialFile(
  ctx: AiContext,
  partial: PartialFile,
): Promise<void> {
  try {
    await ctx.supabase.from("generation_partials").upsert(
      {
        project_id: ctx.project.id,
        path: partial.path,
        content: partial.content.slice(0, 60_000),
        state: "partial",
        problem: partial.problem.slice(0, 2_000),
        updated_at: new Date().toISOString(),
      },
      { onConflict: "project_id,path" },
    );
  } catch {
    // Table missing until migration 0004 runs — client keeps partial.
  }
  await touchProject(ctx);
}

export interface StoredGenerationState {
  completed: CompletedFile[];
  partial: PartialFile | null;
  /** False when generation_partials is unavailable (pre-migration). */
  mediatorAvailable: boolean;
}

/** Pull stored sequence state; falls back to project_files. */
export async function loadGenerationState(
  ctx: AiContext,
): Promise<StoredGenerationState> {
  try {
    const { data, error } = await ctx.supabase
      .from("generation_partials")
      .select("path, content, state, problem")
      .eq("project_id", ctx.project.id)
      .in("path", AI_PATHS);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Array<{
      path: string;
      content: string;
      state: string;
      problem: string | null;
    }>;
    const completed = rows
      .filter((r) => r.state === "completed")
      .map((r) => ({ path: r.path, content: r.content }));
    const partialRow = rows.find((r) => r.state === "partial");
    return {
      completed,
      partial: partialRow
        ? {
            path: partialRow.path,
            content: partialRow.content,
            problem: partialRow.problem ?? "truncated",
          }
        : null,
      mediatorAvailable: true,
    };
  } catch {
    // Pre-migration fallback: only claim completed files when the
    // project is mid-generation, so an old finished site is not
    // mistaken for an interrupted sequence.
    if (ctx.project.status !== "generating") {
      return { completed: [], partial: null, mediatorAvailable: false };
    }
    const { data } = await ctx.supabase
      .from("project_files")
      .select("path, content")
      .eq("project_id", ctx.project.id)
      .in("path", AI_PATHS);
    return {
      completed: ((data ?? []) as CompletedFile[]).filter((f) =>
        AI_PATHS.includes(f.path),
      ),
      partial: null,
      mediatorAvailable: false,
    };
  }
}

/** Clear mediator rows (generation finished or fresh start). */
export async function clearGenerationPartials(
  ctx: AiContext,
): Promise<void> {
  try {
    await ctx.supabase
      .from("generation_partials")
      .delete()
      .eq("project_id", ctx.project.id);
  } catch {
    // Table missing until migration 0004 runs — nothing to clear.
  }
}

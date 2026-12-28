import { NextResponse } from "next/server";
import {
  buildEditPrompt,
  editSystemPrompt,
  validateEditOutput,
  type EditHistoryMessage,
} from "./edit";
import { languageForPath, type GeneratedFile } from "./files";
import { AiError, generateText } from "./gemini";
import {
  aiErrorResponse,
  aiFailureResponse,
  recordConversation,
  recordUsage,
  type AiContext,
} from "./service";
import { parseStoredPlan } from "@/lib/validations/plan";
import type { ModelChoiceId } from "./models";
import { insertVersionSnapshot } from "@/lib/workspace/version-insert";

/**
 * Shared pipeline for POST /api/ai/edit and /api/ai/repair (M5).
 *
 * A failed edit/repair never marks the project "error" and never
 * touches existing files: the previous version stays live and the
 * honest provider error is returned. Only a validated, merged edit
 * is persisted, as a new version snapshot.
 */
export async function runAiEdit(
  ctx: AiContext,
  input: {
    kind: "edit" | "repair";
    /** Instruction (edit) or preview error text (repair). */
    instruction: string;
    /** What is stored as the user message in chat history. */
    userContent: string;
    /** User's model choice (Auto falls back; specific model is strict). */
    model?: ModelChoiceId;
    /** Version snapshot label, e.g. `AI edit: make hero dark`. */
    versionLabel: string;
  },
): Promise<NextResponse> {
  const { data: fileRows } = await ctx.supabase
    .from("project_files")
    .select("path, content")
    .eq("project_id", ctx.project.id)
    .order("path", { ascending: true });
  const existing: GeneratedFile[] = (fileRows ?? []).map((row) => ({
    path: row.path as string,
    content: row.content as string,
  }));
  if (existing.length === 0) {
    return aiErrorResponse(
      400,
      "Generate the website first, then ask the AI to edit it.",
    );
  }

  // Recent chat history for context (same conversation recordConversation
  // appends to: the project's first conversation).
  const history: EditHistoryMessage[] = [];
  const { data: conversation } = await ctx.supabase
    .from("ai_conversations")
    .select("id")
    .eq("project_id", ctx.project.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  if (conversation) {
    const { data: messages } = await ctx.supabase
      .from("ai_messages")
      .select("role, content")
      .eq("conversation_id", conversation.id)
      .order("created_at", { ascending: false })
      .limit(8);
    for (const message of [...(messages ?? [])].reverse()) {
      if (message.role === "user" || message.role === "assistant") {
        history.push({
          role: message.role,
          content: message.content as string,
        });
      }
    }
  }

  const plan = parseStoredPlan(ctx.project.plan);

  try {
    const { data, usage, usedFallback, fallbackNotice } =
      await generateText({
        modelChoice: input.model,
      systemInstruction: editSystemPrompt({ mode: input.kind }),
      prompt: buildEditPrompt({
        projectName: ctx.project.name,
        planSummary: plan
          ? `${plan.siteName} — ${plan.tagline}. ${plan.summary}`
          : null,
        files: existing,
        history,
        instruction: input.instruction,
        mode: input.kind,
      }),
      // Compact profile for slow steps: fewer changed files,
      // ~12k-char output, concise CSS, smaller context.
      buildPrompt: ({ compact }) => ({
        systemInstruction: editSystemPrompt({ mode: input.kind, compact }),
        prompt: buildEditPrompt({
          projectName: ctx.project.name,
          planSummary: plan
            ? `${plan.siteName} — ${plan.tagline}. ${plan.summary}`
            : null,
          files: existing,
          history,
          instruction: input.instruction,
          mode: input.kind,
          compact,
        }),
      }),
      validate: (text) => validateEditOutput(text, existing),
      repairHint:
        "Respond again with ONLY the SUMMARY line, then each CHANGED file as ===FILE: path=== followed by its complete new content, ending with ===END===. No JSON, no markdown fences, no commentary, no unchanged files.",
      maxOutputTokens: 32768,
    });

    const changed = data.files.filter((f) =>
      data.changedPaths.includes(f.path),
    );
    const now = new Date().toISOString();
    // Upsert only changed/added files; untouched files stay as they are.
    const { error: upsertError } = await ctx.supabase
      .from("project_files")
      .upsert(
        changed.map((file) => ({
          project_id: ctx.project.id,
          path: file.path,
          content: file.content,
          language: languageForPath(file.path),
          updated_at: now,
        })),
        { onConflict: "project_id,path" },
      );
    if (upsertError) throw new Error(upsertError.message);

    const notes = [...data.notes];
    const stored = await insertVersionSnapshot(ctx.supabase, {
      projectId: ctx.project.id,
      summary: input.versionLabel,
      snapshot: data.files,
      modifiedPaths: data.changedPaths,
      createdBy: ctx.userId,
    });
    const versionNumber = stored?.versionNumber ?? 0;
    if (!stored) {
      notes.push(
        "The edit was saved, but the version snapshot could not be stored.",
      );
    }

    // Status stays/becomes ready; a successful edit proves files work
    // as far as validation can tell (preview errors get repair).
    await ctx.supabase
      .from("projects")
      .update({ status: "ready", updated_at: now })
      .eq("id", ctx.project.id)
      .eq("owner_id", ctx.userId);

    await recordUsage(ctx, input.kind, usage, true);
    await recordConversation(
      ctx,
      input.userContent,
      `${data.summary} (version ${versionNumber}, changed: ${data.changedPaths.join(", ")})`,
      data.changedPaths.map((path) => ({
        type: data.addedPaths.includes(path) ? "CREATE_FILE" : "UPDATE_FILE",
        path,
      })),
    );

    return NextResponse.json({
      ok: true,
      summary: data.summary,
      versionNumber,
      usedFallback,
      fallbackNotice,
      model: usage.model,
      requestedModel: input.model ?? "auto",
      notes,
      changedPaths: data.changedPaths,
      addedPaths: data.addedPaths,
      // Full contents of changed files so the workspace can update
      // editor + preview without a reload.
      files: changed,
    });
  } catch (error) {
    // Previous version intact: do NOT mark the project error.
    await recordUsage(
      ctx,
      input.kind,
      error instanceof AiError && error.model
        ? { model: error.model, inputTokens: null, outputTokens: null }
        : null,
      false,
    );
    if (error instanceof AiError) return aiFailureResponse(error);
    return aiErrorResponse(
      500,
`The ${input.kind} failed while saving files. Your previous version is unchanged — please try again.`,
    );
  }
}

import { NextResponse } from "next/server";
import { z } from "zod";
import { languageForPath, sanitizePackageJson } from "@/lib/ai/files";
import { generateText, AiError } from "@/lib/ai/gemini";
import { validateGeneratedFiles } from "@/lib/ai/parse-files";
import { generateSystemPrompt, generateUserPrompt } from "@/lib/ai/prompts";
import {
  aiErrorResponse,
  parseAiBody,
  aiFailureResponse,
  recordConversation,
  recordUsage,
  requireAiContext,
} from "@/lib/ai/service";
import { parseStoredPlan } from "@/lib/validations/plan";
import { modelChoiceSchema } from "@/lib/ai/models";
import { insertVersionSnapshot } from "@/lib/workspace/version-insert";

export const maxDuration = 60;

const bodySchema = z.object({
  projectId: z.string(),
  model: modelChoiceSchema.optional(),
});

export async function POST(request: Request) {
  const body = await parseAiBody(request);
  if (body === null) return aiErrorResponse(400, "Invalid request body.");
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return aiErrorResponse(400, "Invalid request body.");

  const result = await requireAiContext(parsed.data.projectId);
  if (!result.ok) return result.response;
  const { ctx } = result;

  const plan = parseStoredPlan(ctx.project.plan);
  if (!plan) {
    return aiErrorResponse(
      400,
      "Generate and approve a plan first, then generate the website.",
    );
  }
  const prompt = ctx.project.prompt?.trim() ?? "";

  const setStatus = async (status: "generating" | "ready" | "error") => {
    await ctx.supabase
      .from("projects")
      .update({ status, updated_at: new Date().toISOString() })
      .eq("id", ctx.project.id)
      .eq("owner_id", ctx.userId);
  };

  // Concurrency guard: claim the project with a status CAS so two
  // parallel generations cannot interleave file replacement.
  const { data: claimed, error: claimError } = await ctx.supabase
    .from("projects")
    .update({ status: "generating", updated_at: new Date().toISOString() })
    .eq("id", ctx.project.id)
    .eq("owner_id", ctx.userId)
    .neq("status", "generating")
    .select("id");
  if (claimError || !claimed || claimed.length === 0) {
    return aiErrorResponse(
      409,
      "This website is already generating. Wait for it to finish, then try again.",
    );
  }
  try {
    // Delimiter file format, not JSON: multi-file code inside one
    // JSON string breaks on escaping/truncation (see parse-files.ts).
    const { data, usage, usedFallback, fallbackNotice } =
      await generateText({
        modelChoice: parsed.data.model,
      systemInstruction: generateSystemPrompt(),
      prompt: generateUserPrompt({
        name: ctx.project.name,
        description: ctx.project.description,
        prompt: prompt.slice(0, 4000),
        plan,
      }),
      // Compact profile for slow steps (strict Nemotron, or Auto
      // reaching OpenRouter): 5 files / ~16k chars / no README.
      buildPrompt: ({ compact }) => ({
        systemInstruction: generateSystemPrompt({ compact }),
        prompt: generateUserPrompt({
          name: ctx.project.name,
          description: ctx.project.description,
          prompt: prompt.slice(0, 4000),
          plan,
          compact,
        }),
      }),
      validate: validateGeneratedFiles,
      repairHint:
        "Respond again with ONLY the SUMMARY line, then each file as ===FILE: path=== followed by its raw content, ending with ===END===. No JSON, no markdown fences, no commentary.",
      maxOutputTokens: 32768,
    });

    const { files, notes } = sanitizePackageJson(data.files);

    // Replace the file set: delete then insert. If the insert fails the
    // project is marked error and the failure is surfaced honestly.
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
      summary: data.summary,
      snapshot: files,
      modifiedPaths: files.map((f) => f.path),
      createdBy: ctx.userId,
    });
    const versionNumber = stored?.versionNumber ?? 0;
    if (!stored) {
      notes.push(
        "Files were saved, but the version snapshot could not be stored.",
      );
    }

    await setStatus("ready");
    await recordUsage(ctx, "generate", usage, true);
    await recordConversation(
      ctx,
      `Generate the website from the approved plan for "${plan.siteName}".`,
      `${data.summary} (version ${versionNumber}, ${files.length} files)`,
      files.map((f) => ({ type: "CREATE_FILE", path: f.path })),
    );

    return NextResponse.json({
      ok: true,
      summary: data.summary,
      versionNumber,
      usedFallback,
      fallbackNotice,
      model: usage.model,
      requestedModel: parsed.data.model ?? "auto",
      notes,
      files: files.map((f) => ({ path: f.path, size: f.content.length })),
    });
  } catch (error) {
    await setStatus("error");
    await recordUsage(
      ctx,
      "generate",
      error instanceof AiError && error.model
        ? { model: error.model, inputTokens: null, outputTokens: null }
        : null,
      false,
    );
    if (error instanceof AiError) return aiFailureResponse(error);
    return aiErrorResponse(
      500,
"Generation failed while saving files. Please try again.",
    );
  }
}

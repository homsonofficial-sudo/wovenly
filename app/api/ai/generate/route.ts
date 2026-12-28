import { NextResponse } from "next/server";
import { z } from "zod";
import { generateText, AiError } from "@/lib/ai/gemini";
import { validateGeneratedFiles } from "@/lib/ai/parse-files";
import { generateSystemPrompt, generateUserPrompt } from "@/lib/ai/prompts";
import {
  aiErrorResponse,
  parseAiBody,
  aiFailureResponse,
  recordUsage,
  requireAiContext,
} from "@/lib/ai/service";
import {
  claimProjectForGeneration,
  persistGeneratedFiles,
  setProjectStatus,
} from "@/lib/ai/persist-generated";
import { parseStoredPlan } from "@/lib/validations/plan";
import { modelChoiceSchema } from "@/lib/ai/models";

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

  if (!(await claimProjectForGeneration(ctx))) {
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

    const persisted = await persistGeneratedFiles({
      ctx,
      summary: data.summary,
      files: data.files,
      usage,
      siteName: plan.siteName,
      alreadyClaimed: true,
    });
    if (!persisted.ok) return aiErrorResponse(persisted.status, persisted.error);
    return NextResponse.json({
      ok: true,
      summary: data.summary,
      versionNumber: persisted.versionNumber,
      usedFallback,
      fallbackNotice,
      model: usage.model,
      requestedModel: parsed.data.model ?? "auto",
      notes: persisted.notes,
      files: persisted.files,
    });
  } catch (error) {
    await setProjectStatus(ctx, "error");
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

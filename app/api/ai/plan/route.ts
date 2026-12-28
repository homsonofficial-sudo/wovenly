import { NextResponse } from "next/server";
import { z } from "zod";
import { generateJson, AiError } from "@/lib/ai/gemini";
import { PLAN_SYSTEM_PROMPT, planUserPrompt } from "@/lib/ai/prompts";
import {
  aiErrorResponse,
  parseAiBody,
  aiFailureResponse,
  recordConversation,
  recordUsage,
  requireAiContext,
} from "@/lib/ai/service";
import { normalizePlanCandidate, planSchema } from "@/lib/validations/plan";
import { modelChoiceSchema } from "@/lib/ai/models";
import { isPromptDerivedName } from "@/lib/validations/project";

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

  const prompt = ctx.project.prompt?.trim();
  if (!prompt) {
    return aiErrorResponse(
      400,
      "Add a brief describing your website first, then generate a plan.",
    );
  }

  try {
    const { data: plan, usage, usedFallback, fallbackNotice } =
      await generateJson({
        modelChoice: parsed.data.model,
      systemInstruction: PLAN_SYSTEM_PROMPT,
      prompt: planUserPrompt({
        name: ctx.project.name,
        description: ctx.project.description,
        prompt: prompt.slice(0, 4000),
      }),
      schema: planSchema,
      preprocess: normalizePlanCandidate,
      maxOutputTokens: 8192,
    });

    const stampedPlan = { ...plan, generatedAt: new Date().toISOString() };
    const rename = isPromptDerivedName(ctx.project.name, ctx.project.prompt)
      ? plan.siteName.trim().slice(0, 120)
      : null;
    const { error } = await ctx.supabase
      .from("projects")
      .update({
        plan: stampedPlan,
        ...(rename && rename !== ctx.project.name ? { name: rename } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq("id", ctx.project.id)
      .eq("owner_id", ctx.userId);
    if (error) {
      await recordUsage(ctx, "plan", usage, false);
      return aiErrorResponse(
        500,
        "The plan was generated but couldn't be saved. Please try again.",
      );
    }
    await recordUsage(ctx, "plan", usage, true);
    await recordConversation(
      ctx,
      `Plan my website: ${prompt}`,
      `Plan ready for "${plan.siteName}" — ${plan.sections.length} sections.`,
    );
    return NextResponse.json({
      ok: true,
      plan: stampedPlan,
      usedFallback,
      fallbackNotice,
      model: usage.model,
      requestedModel: parsed.data.model ?? "auto",
    });
  } catch (error) {
    await recordUsage(
      ctx,
      "plan",
      error instanceof AiError && error.model
        ? { model: error.model, inputTokens: null, outputTokens: null }
        : null,
      false,
    );
    return aiFailureResponse(error);
  }
}

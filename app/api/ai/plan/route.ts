import { NextResponse } from "next/server";
import { z } from "zod";
import { generateJson, AiError } from "@/lib/ai/gemini";
import { PLAN_SYSTEM_PROMPT, planUserPrompt } from "@/lib/ai/prompts";
import {
  aiErrorResponse,
  aiFailureResponse,
  recordConversation,
  recordUsage,
  requireAiContext,
} from "@/lib/ai/service";
import { planSchema } from "@/lib/validations/plan";

export const maxDuration = 60;

const bodySchema = z.object({ projectId: z.string() });

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return aiErrorResponse(400, "Invalid request body.");
  }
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
    const { data: plan, usage, usedFallback } = await generateJson({
      systemInstruction: PLAN_SYSTEM_PROMPT,
      prompt: planUserPrompt({
        name: ctx.project.name,
        description: ctx.project.description,
        prompt: prompt.slice(0, 4000),
      }),
      schema: planSchema,
      maxOutputTokens: 4096,
      credentials: ctx.credentials,
    });

    const { error } = await ctx.supabase
      .from("projects")
      .update({ plan, updated_at: new Date().toISOString() })
      .eq("id", ctx.project.id)
      .eq("owner_id", ctx.userId);
    if (error) {
      await recordUsage(ctx, "plan", usage, false);
      return aiErrorResponse(
        500,
        `The plan was generated but couldn't be saved: ${error.message}`,
      );
    }
    await recordUsage(ctx, "plan", usage, true);
    await recordConversation(
      ctx,
      `Plan my website: ${prompt}`,
      `Plan ready for "${plan.siteName}" — ${plan.sections.length} sections.`,
    );
    return NextResponse.json({ ok: true, plan, usedFallback });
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

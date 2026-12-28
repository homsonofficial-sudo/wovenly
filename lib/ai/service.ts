import { NextResponse } from "next/server";
import { createClientOrNull } from "@/lib/supabase/server";
import { projectIdSchema } from "@/lib/validations/project";
import { AiError, type AiUsage } from "./gemini";
import {
  dailyLimitMessage,
  isOverDailyLimit,
  startOfUtcDay,
} from "./limits";

/**
 * Shared plumbing for /api/ai/* route handlers: auth, ownership,
 * daily usage cap (usage_records-backed), and usage/conversation
 * recording. Every AI route goes through here.
 */

export { PER_USER_DAILY_AI_LIMIT } from "./limits";

export interface AiProject {
  id: string;
  name: string;
  description: string | null;
  prompt: string | null;
  plan: unknown;
  status: string;
}

type Supabase = NonNullable<Awaited<ReturnType<typeof createClientOrNull>>>;

export interface AiContext {
  supabase: Supabase;
  userId: string;
  project: AiProject;
}

export function aiErrorResponse(status: number, error: string) {
  return NextResponse.json({ ok: false, error }, { status });
}

export function aiFailureResponse(error: unknown) {
  if (error instanceof AiError) {
    const status =
      error.kind === "not_configured"
        ? 503
        : error.kind === "quota"
          ? 429
          : error.kind === "timeout"
            ? 504
            : 502;
    return aiErrorResponse(status, error.message);
  }
  return aiErrorResponse(
    500,
    "Something went wrong while talking to the AI. Please try again.",
  );
}


/**
 * Authenticate, load the owned project, and enforce the daily cap.
 * Returns either the context or a ready-to-return error response.
 * Another user's project is a 404 (no existence leak).
 */
export async function requireAiContext(
  projectId: unknown,
): Promise<{ ok: true; ctx: AiContext } | { ok: false; response: NextResponse }> {
  const parsedId = projectIdSchema.safeParse(projectId);
  if (!parsedId.success)
    return { ok: false, response: aiErrorResponse(400, "Invalid project id.") };

  const supabase = await createClientOrNull();
  if (!supabase)
    return {
      ok: false,
      response: aiErrorResponse(
        503,
        "Wovenly isn't connected to its database yet in this preview.",
      ),
    };
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return {
      ok: false,
      response: aiErrorResponse(401, "Please sign in again to continue."),
    };

  const { data: project } = await supabase
    .from("projects")
    .select("id, name, description, prompt, plan, status")
    .eq("id", parsedId.data)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!project)
    return {
      ok: false,
      response: aiErrorResponse(404, "Project not found."),
    };

  // Fair-use cap: the platform Gemini quota is shared by all users,
  // so each user gets a small daily allowance (see lib/ai/limits.ts).
  const { count } = await supabase
    .from("usage_records")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", startOfUtcDay().toISOString());
  if (isOverDailyLimit(count ?? 0)) {
    return {
      ok: false,
      response: aiErrorResponse(429, dailyLimitMessage()),
    };
  }

  return {
    ok: true,
    ctx: {
      supabase,
      userId: user.id,
      project: project as AiProject,
    },
  };
}

export async function recordUsage(
  ctx: AiContext,
  kind: "plan" | "generate" | "edit" | "repair",
  usage: AiUsage | null,
  success: boolean,
) {
  await ctx.supabase.from("usage_records").insert({
    user_id: ctx.userId,
    project_id: ctx.project.id,
    kind,
    model: usage?.model ?? null,
    input_tokens: usage?.inputTokens ?? null,
    output_tokens: usage?.outputTokens ?? null,
    success,
  });
}

/** Append user+assistant messages to the project's AI conversation. */
export async function recordConversation(
  ctx: AiContext,
  userContent: string,
  assistantContent: string,
  operations?: unknown,
) {
  const { data: existing } = await ctx.supabase
    .from("ai_conversations")
    .select("id")
    .eq("project_id", ctx.project.id)
    .order("created_at", { ascending: true })
    .limit(1)
    .maybeSingle();
  let conversationId = existing?.id as string | undefined;
  if (!conversationId) {
    const { data: created } = await ctx.supabase
      .from("ai_conversations")
      .insert({ project_id: ctx.project.id, title: ctx.project.name })
      .select("id")
      .single();
    conversationId = created?.id as string | undefined;
  }
  if (!conversationId) return;
  await ctx.supabase.from("ai_messages").insert([
    { conversation_id: conversationId, role: "user", content: userContent },
    {
      conversation_id: conversationId,
      role: "assistant",
      content: assistantContent,
      operations: operations ?? null,
    },
  ]);
  await ctx.supabase
    .from("ai_conversations")
    .update({ updated_at: new Date().toISOString() })
    .eq("id", conversationId);
}

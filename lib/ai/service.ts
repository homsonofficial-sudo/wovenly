import { NextResponse } from "next/server";
import { createClientOrNull } from "@/lib/supabase/server";
import { projectIdSchema } from "@/lib/validations/project";
import { AiError, type AiUsage } from "./gemini";
import { checkAiCooldown } from "./cooldown";
import { HOURLY_AI_LIMIT, hourAgoIso, hourlyLimitExceeded } from "./hourly-limit";

/**
 * Shared plumbing for /api/ai/* route handlers: auth, ownership,
 * and usage/conversation recording. Every AI route goes through here.
 * No per-user daily cap (removed at owner's request). A generous
 * 60/hour anti-script guard (usage_records) protects shared free
 * provider quota; normal use never reaches it.
 */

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


/** Max JSON body for AI routes (instructions are capped at 2000 chars). */
export const MAX_AI_BODY_BYTES = 65_536;

/** Parse a JSON body with a size cap; null when invalid or oversized. */
export async function parseAiBody(
  request: Request,
  maxBytes: number = MAX_AI_BODY_BYTES,
): Promise<unknown> {
  const length = Number(request.headers.get("content-length") ?? 0);
  if (length > maxBytes) return null;
  try {
    const text = await request.text();
    if (text.length > maxBytes) return null;
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/**
 * Authenticate, load the owned project, and enforce the AI cooldown.
 * Returns either the context or a ready-to-return error response.
 * Another user's project is a 404 (no existence leak).
 */
export async function requireAiContext(
  projectId: unknown,
  options: { skipCooldown?: boolean; skipHourlyLimit?: boolean } = {},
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

  const waitMs = options.skipCooldown ? 0 : checkAiCooldown(user.id);
  if (waitMs > 0)
    return {
      ok: false,
      response: aiErrorResponse(
        429,
        "One AI request at a time — please wait a few seconds and try again.",
      ),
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


  if (options.skipHourlyLimit) {
    return { ok: true, ctx: { supabase, userId: user.id, project: project as AiProject } };
  }
  const { count: recentCount } = await supabase
    .from("usage_records")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", hourAgoIso());
  if (hourlyLimitExceeded(recentCount ?? 0)) {
    return {
      ok: false,
      response: aiErrorResponse(
        429,
        `You've made a lot of AI requests in the last hour (limit ${HOURLY_AI_LIMIT}/hour to protect the shared free quota). Please wait a bit and try again.`,
      ),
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

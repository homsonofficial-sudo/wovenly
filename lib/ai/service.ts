import { NextResponse } from "next/server";
import { createClientOrNull } from "@/lib/supabase/server";
import { projectIdSchema } from "@/lib/validations/project";
import {
  AiError,
  geminiModels,
  type AiCredentials,
  type AiUsage,
} from "./gemini";
import { decryptUserKey, ByokCryptoError } from "./crypto";

/**
 * Shared plumbing for /api/ai/* route handlers: auth, ownership,
 * daily usage cap (usage_records-backed), and usage/conversation
 * recording. Every AI route goes through here.
 */

/** Honest per-user daily cap across plan+generate, free-tier friendly. */
export const DAILY_AI_LIMIT = 40;
/** BYOK users spend their own quota, so the in-app cap is higher. */
export const DAILY_AI_LIMIT_BYOK = 200;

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
  credentials: AiCredentials;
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
 * Resolve which Gemini credentials to use for this user: their own
 * BYOK key when saved (decrypted server-side only), otherwise the
 * platform key with Flash-Lite quota fallback. BYOK never falls back
 * to the platform key silently.
 */
export async function resolveAiCredentials(
  supabase: Supabase,
  userId: string,
): Promise<
  | { ok: true; credentials: AiCredentials }
  | { ok: false; response: NextResponse }
> {
  const { data: row } = await supabase
    .from("user_ai_keys")
    .select("encrypted_key, model")
    .eq("user_id", userId)
    .eq("provider", "gemini")
    .maybeSingle();
  if (row?.encrypted_key) {
    try {
      const apiKey = decryptUserKey(row.encrypted_key as string);
      return {
        ok: true,
        credentials: {
          apiKey,
          primaryModel:
            (row.model as string | null)?.trim() || geminiModels().primary,
          fallbackModel: null,
          source: "byok",
        },
      };
    } catch (error) {
      return {
        ok: false,
        response: aiErrorResponse(
          503,
          error instanceof ByokCryptoError
            ? error.message
            : "Your saved API key couldn't be read. Please re-enter it in Settings.",
        ),
      };
    }
  }
  const { primary, fallback } = geminiModels();
  return {
    ok: true,
    credentials: {
      apiKey: process.env.GEMINI_API_KEY?.trim() ?? "",
      primaryModel: primary,
      fallbackModel: fallback,
      source: "platform",
    },
  };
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

  const resolved = await resolveAiCredentials(supabase, user.id);
  if (!resolved.ok) return resolved;
  const dailyLimit =
    resolved.credentials.source === "byok"
      ? DAILY_AI_LIMIT_BYOK
      : DAILY_AI_LIMIT;

  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);
  const { count } = await supabase
    .from("usage_records")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id)
    .gte("created_at", startOfDay.toISOString());
  if ((count ?? 0) >= dailyLimit) {
    return {
      ok: false,
      response: aiErrorResponse(
        429,
        `You've reached today's AI limit (${dailyLimit} plan/generation calls). It resets tomorrow.`,
      ),
    };
  }

  return {
    ok: true,
    ctx: {
      supabase,
      userId: user.id,
      project: project as AiProject,
      credentials: resolved.credentials,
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
    // usage_records has no metadata column; note credential source here.
    model: usage?.model ? `${usage.model} [${ctx.credentials.source}]` : null,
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

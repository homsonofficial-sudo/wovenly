"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { encryptUserKey, isByokConfigured, ByokCryptoError } from "@/lib/ai/crypto";
import { validateGeminiKey, AiError } from "@/lib/ai/gemini";
import { createClientOrNull } from "@/lib/supabase/server";

export type AiKeyActionResult =
  | { ok: true; message: string; last4?: string; model?: string }
  | { ok: false; error: string };

const saveSchema = z.object({
  apiKey: z
    .string()
    .trim()
    .min(20, "That doesn't look like a full Gemini API key")
    .max(200, "That key is too long"),
  model: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(
      /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/,
      "Model names may only contain letters, numbers, dots, dashes and underscores",
    ),
});

async function requireUser() {
  const supabase = await createClientOrNull();
  if (!supabase)
    return {
      ok: false,
      error: "Wovenly isn't connected to its database yet in this preview.",
    } as const;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return { ok: false, error: "Please sign in again to continue." } as const;
  return { ok: true, supabase, user } as const;
}

/**
 * Validate, encrypt and store the user's own Gemini key (BYOK).
 * The plaintext key is used for one validation call, encrypted with
 * AES-256-GCM, and never returned to the client or logged.
 */
export async function saveAiKeyAction(
  input: unknown,
): Promise<AiKeyActionResult> {
  const parsed = saveSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  if (!isByokConfigured()) {
    return {
      ok: false,
      error:
        "BYOK is not configured on the server yet (BYOK_ENCRYPTION_KEY is missing). Wovenly's shared AI quota still works meanwhile.",
    };
  }
  const ctx = await requireUser();
  if (!ctx.ok) return { ok: false, error: ctx.error };

  try {
    await validateGeminiKey(parsed.data.apiKey);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof AiError
          ? error.message
          : "That API key couldn't be verified. It was not saved.",
    };
  }

  let encrypted: string;
  try {
    encrypted = encryptUserKey(parsed.data.apiKey);
  } catch (error) {
    return {
      ok: false,
      error:
        error instanceof ByokCryptoError
          ? error.message
          : "Your key couldn't be encrypted, so it was not saved.",
    };
  }
  const last4 = parsed.data.apiKey.slice(-4);
  const { error } = await ctx.supabase.from("user_ai_keys").upsert(
    {
      user_id: ctx.user.id,
      provider: "gemini",
      encrypted_key: encrypted,
      key_last4: last4,
      model: parsed.data.model,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "user_id,provider" },
  );
  if (error)
    return { ok: false, error: `Could not save your key: ${error.message}` };
  revalidatePath("/dashboard/settings");
  return {
    ok: true,
    message: `Your Gemini key (••••${last4}) is saved and will be used for your generations.`,
    last4,
    model: parsed.data.model,
  };
}

export async function removeAiKeyAction(): Promise<AiKeyActionResult> {
  const ctx = await requireUser();
  if (!ctx.ok) return { ok: false, error: ctx.error };
  const { data, error } = await ctx.supabase
    .from("user_ai_keys")
    .delete()
    .eq("user_id", ctx.user.id)
    .eq("provider", "gemini")
    .select("id");
  if (error)
    return { ok: false, error: `Could not remove your key: ${error.message}` };
  if (!data || data.length === 0)
    return { ok: false, error: "No saved key found." };
  revalidatePath("/dashboard/settings");
  return {
    ok: true,
    message: "Your key was removed. Generations will use Wovenly's shared free quota again.",
  };
}

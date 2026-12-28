import { NextResponse } from "next/server";
import { createClientOrNull } from "@/lib/supabase/server";
import {
  MODEL_OPTIONS,
  isModelConfigured,
  isNvidiaChoice,
} from "@/lib/ai/models";
import { nvidiaModel, nvidiaModelForChoice } from "@/lib/ai/nvidia";

export const dynamic = "force-dynamic";

/**
 * Reports which AI models are configured (booleans + model names
 * only, never keys) so setup can be verified without burning quota,
 * and the model picker can disable unconfigured options.
 */
export async function GET() {
  // Signed-in only: provider configuration is not public info.
  const supabase = await createClientOrNull();
  const user = supabase
    ? (await supabase.auth.getUser()).data.user
    : null;
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Please sign in again to continue." },
      { status: 401 },
    );
  }
  const env = process.env;
  const geminiModel = env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const geminiFallbackModel =
    env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.5-flash-lite";
  const modelNames: Record<string, string | null> = {
    auto: null,
    "gemini-flash": geminiModel,
    "gemini-flash-lite": geminiFallbackModel,
  };
  for (const option of MODEL_OPTIONS) {
    if (isNvidiaChoice(option.id)) {
      modelNames[option.id] = nvidiaModelForChoice(option.id, env);
    }
  }
  return NextResponse.json({
    gemini: Boolean(env.GEMINI_API_KEY?.trim()),
    geminiModel,
    geminiFallbackModel,
    nvidia: Boolean(env.NVIDIA_API_KEY?.trim()),
    nvidiaModel: nvidiaModel(env),
    models: MODEL_OPTIONS.map((option) => ({
      id: option.id,
      label: option.label,
      description: option.description,
      model: modelNames[option.id],
      available: isModelConfigured(option.id, env),
    })),
  });
}

import { z } from "zod";

/**
 * User-selectable AI models (shared client/server catalog).
 *
 * "auto" runs the recommended fallback chain. A specific choice is
 * strict: only that model is tried, never another model. It gets
 * nearly the whole time budget for one long attempt; only fast
 * failures retry (up to 3 attempts). The UI says so in the picker
 * hint, and a strict failure names the chosen model instead of
 * silently switching.
 *
 * This module is client-safe: it holds labels/descriptions only,
 * never keys. Availability is checked server-side from env (see
 * isModelConfigured) and reported via GET /api/ai/status.
 */

export const MODEL_CHOICE_IDS = [
  "auto",
  "gemini-flash",
  "gemini-flash-lite",
  "nemotron-super",
  "glm-free",
] as const;

export type ModelChoiceId = (typeof MODEL_CHOICE_IDS)[number];

/** A concrete model in the chain (everything except "auto"). */
export type ConcreteModelId = Exclude<ModelChoiceId, "auto">;

export type ModelProvider = "gemini" | "nvidia" | "openrouter";

export interface ModelOption {
  id: ModelChoiceId;
  label: string;
  /** Null for "auto" (it spans every provider). */
  provider: ModelProvider | null;
  description: string;
}

export const MODEL_OPTIONS: readonly ModelOption[] = [
  {
    id: "auto",
    label: "Auto (recommended)",
    provider: null,
    description:
      "Best available free model, with automatic fallback if one is busy.",
  },
  {
    id: "gemini-flash",
    label: "Gemini 3.8 Flash",
    provider: "gemini",
    description: "Highest quality, but a small free daily quota (~20/day).",
  },
  {
    id: "gemini-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    provider: "gemini",
    description: "Fast, with a much larger free daily quota (~500/day).",
  },
  {
    id: "nemotron-super",
    label: "NVIDIA Nemotron 3.5 Lightning",
    provider: "nvidia",
    description: "Generous free limits, but slow on NVIDIA free endpoint.",
  },
  {
    id: "glm-free",
    label: "Flint 1.1 (free)",
    provider: "openrouter",
    description: "Capable free model via OpenRouter (~50 requests/day).",
  },
] as const;

/** Default chain order for concrete models. */
export const DEFAULT_MODEL_ORDER: readonly ConcreteModelId[] = [
  "gemini-flash",
  "gemini-flash-lite",
  "nemotron-super",
  "glm-free",
] as const;

export const DEFAULT_MODEL_CHOICE: ModelChoiceId = "auto";

/** localStorage key shared by the project panel and workspace chat. */
export const MODEL_STORAGE_KEY = "wovenly:model";

export const modelChoiceSchema = z.enum(MODEL_CHOICE_IDS);

export function isModelChoice(value: unknown): value is ModelChoiceId {
  return (
    typeof value === "string" &&
    (MODEL_CHOICE_IDS as readonly string[]).includes(value)
  );
}

export function modelOption(id: ModelChoiceId): ModelOption {
  return MODEL_OPTIONS.find((option) => option.id === id) ?? MODEL_OPTIONS[0];
}

export function modelLabel(id: ModelChoiceId): string {
  return modelOption(id).label;
}

/**
 * Concrete models to try for a choice. "auto" is the full default
 * fallback order; a specific choice is strict and returns only that
 * model (the chain retries it, never switches).
 */
export function orderedModelIds(
  choice: ModelChoiceId = DEFAULT_MODEL_CHOICE,
): ConcreteModelId[] {
  if (choice === "auto") return [...DEFAULT_MODEL_ORDER];
  return [choice];
}

/**
 * Whether a model's provider key is present in env. "auto" is
 * available when any provider is configured. Server-side only in
 * practice (env never reaches the browser), but pure for tests.
 */
export function isModelConfigured(
  id: ModelChoiceId,
  env: Record<string, string | undefined>,
): boolean {
  const has = (name: string) => Boolean(env[name]?.trim());
  switch (id) {
    case "auto":
      return (
        has("GEMINI_API_KEY") ||
        has("NVIDIA_API_KEY") ||
        has("OPENROUTER_API_KEY")
      );
    case "gemini-flash":
    case "gemini-flash-lite":
      return has("GEMINI_API_KEY");
    case "nemotron-super":
      return has("NVIDIA_API_KEY");
    case "glm-free":
      return has("OPENROUTER_API_KEY");
  }
}

/**
 * Human notice when an Auto fallback model actually answered. Null
 * for a specific (strict) choice — that model is the only one tried,
 * so there is never a fallback to explain — and when Auto's first
 * model served the request.
 */
export function fallbackNotice(input: {
  choice: ModelChoiceId;
  usedFallback: boolean;
  /** Catalog id of the step that answered, when known. */
  actualChoice?: ConcreteModelId | null;
  /** Raw provider model name that answered (usage record). */
  actualModel?: string | null;
  /** Why the first-choice model failed (sanitized, short). */
  reason?: string | null;
}): string | null {
  if (!input.usedFallback || input.choice !== "auto") return null;
  const actualLabel = input.actualChoice
    ? modelLabel(input.actualChoice)
    : null;
  const actual = actualLabel ?? "a fallback model";
  const why = input.reason ? ` (first choice ${input.reason})` : "";
  return `A fallback AI model was used: ${actual}${why}.`;
}

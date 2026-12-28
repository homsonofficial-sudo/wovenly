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
] as const;

export type ModelChoiceId = (typeof MODEL_CHOICE_IDS)[number];

/** A concrete model in the chain (everything except "auto"). */
export type ConcreteModelId = Exclude<ModelChoiceId, "auto">;

export interface ModelOption {
  id: ModelChoiceId;
  label: string;
  description: string;
}

export const MODEL_OPTIONS: readonly ModelOption[] = [
  {
    id: "auto",
    label: "Auto (recommended)",
    description:
      "Best available free model, with automatic fallback if one is busy.",
  },
  {
    id: "gemini-flash",
    label: "Gemini 3.8 Flash",
    description: "Highest quality, but a small free daily quota (~20/day).",
  },
  {
    id: "gemini-flash-lite",
    label: "Gemini 3.5 Flash-Lite",
    description: "Fast, with a much larger free daily quota (~500/day).",
  },
  {
    id: "nemotron-super",
    label: "NVIDIA Nemotron 3.5 Super (free)",
    description:
      "Large free model via OpenRouter — strong, but slower than Gemini.",
  },
] as const;

/** Default chain order for concrete models. */
export const DEFAULT_MODEL_ORDER: readonly ConcreteModelId[] = [
  "gemini-flash",
  "gemini-flash-lite",
  "nemotron-super",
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
 * Whether a concrete model needs the compact generation profile.
 * Nemotron Super streams at roughly 54 tok/s on the free OpenRouter
 * endpoint, so a full-size (32k-char) generation cannot finish
 * inside the route deadline; it gets a smaller prompt budget
 * (fewer files, ~16k chars, concise CSS, no README). Gemini models
 * are fast enough for the full profile. Applied per chain step, so
 * it covers both a strict Nemotron choice and Auto reaching the
 * OpenRouter step.
 */
export function usesCompactProfile(id: ConcreteModelId): boolean {
  return id === "nemotron-super";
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
 * Whether the API key for a choice is present in env: Gemini models
 * need GEMINI_API_KEY, Nemotron Super needs OPENROUTER_API_KEY, and
 * Auto works with either. Server-side only in practice (env never
 * reaches the browser), but pure for tests.
 */
export function isModelConfigured(
  id: ModelChoiceId,
  env: Record<string, string | undefined>,
): boolean {
  const gemini = Boolean(env.GEMINI_API_KEY?.trim());
  const openRouter = Boolean(env.OPENROUTER_API_KEY?.trim());
  if (id === "auto") return gemini || openRouter;
  if (id === "nemotron-super") return openRouter;
  return gemini;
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
  /** Raw model name that answered (usage record). */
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

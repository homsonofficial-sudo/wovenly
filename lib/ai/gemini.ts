import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import {
  createOpenRouterClient,
  isOpenRouterConfigured,
  openRouterModel,
} from "./openrouter";

/**
 * Server-only Gemini service layer.
 *
 * GEMINI_API_KEY is read here and nowhere else; it is never sent to the
 * browser, logged, or included in error messages. Free-tier fallback
 * chain: Gemini primary (GEMINI_MODEL, default gemini-3.8-flash,
 * ~20 req/day) -> Gemini fallback (GEMINI_FALLBACK_MODEL, default
 * gemini-3.5-flash-lite, ~500 req/day) -> OpenRouter free models
 * (OPENROUTER_MODEL, default openrouter/free, ~50 req/day) when
 * OPENROUTER_API_KEY is set. Quota/overload/timeout advances the chain.
 * Invalid JSON/schema output gets one repair retry per provider with
 * the validation error fed back, then the failure is surfaced honestly.
 */

export type AiErrorKind =
  | "not_configured"
  | "quota"
  | "timeout"
  | "invalid_output"
  | "upstream";

export class AiError extends Error {
  kind: AiErrorKind;
  model?: string;
  constructor(kind: AiErrorKind, message: string, model?: string) {
    super(message);
    this.kind = kind;
    this.model = model;
  }
}

export interface AiUsage {
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
}

export interface GeminiCallResult {
  text: string;
  usage: AiUsage;
}

/** Minimal client surface so tests can inject a mock. */
export interface GeminiClient {
  generate(params: {
    model: string;
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
    signal: AbortSignal;
  }): Promise<GeminiCallResult>;
}

export function geminiModels(env: Record<string, string | undefined> = process.env) {
  return {
    primary: env.GEMINI_MODEL?.trim() || "gemini-3.8-flash",
    fallback: env.GEMINI_FALLBACK_MODEL?.trim() || "gemini-3.5-flash-lite",
  };
}

export function isAiConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.GEMINI_API_KEY?.trim()) || isOpenRouterConfigured(env);
}

export function createGeminiClient(apiKey: string): GeminiClient {
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generate({ model, systemInstruction, prompt, maxOutputTokens, signal }) {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          temperature: 0.7,
          maxOutputTokens,
          abortSignal: signal,
        },
      });
      return {
        text: response.text ?? "",
        usage: {
          model,
          inputTokens: response.usageMetadata?.promptTokenCount ?? null,
          outputTokens: response.usageMetadata?.candidatesTokenCount ?? null,
        },
      };
    },
  };
}

export function isQuotaError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: number; code?: number; message?: string };
  if (e.status === 429 || e.code === 429) return true;
  const message = (e.message ?? "").toLowerCase();
  return (
    message.includes("429") ||
    message.includes("resource_exhausted") ||
    message.includes("quota") ||
    message.includes("rate limit")
  );
}

/** 503/UNAVAILABLE = model overloaded (common on free tier) — fallback-worthy. */
export function isOverloadedError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { status?: number; code?: number; message?: string };
  if (e.status === 503 || e.code === 503) return true;
  const message = (e.message ?? "").toLowerCase();
  return (
    message.includes('"code":503') ||
    message.includes("unavailable") ||
    message.includes("high demand") ||
    message.includes("overloaded")
  );
}

export function isTimeoutError(error: unknown): boolean {
  const name = (error as { name?: string })?.name ?? "";
  return name === "AbortError" || name === "TimeoutError";
}

/** Map an unknown SDK error to a safe, honest AiError (never leaks the key). */
export function mapGeminiError(error: unknown, model: string): AiError {
  if (error instanceof AiError) return error;
  if (isQuotaError(error)) {
    return new AiError(
      "quota",
      "The free AI quota for today is used up. Please try again tomorrow, or check the model settings in docs/03-gemini-setup.md.",
      model,
    );
  }
  if (isTimeoutError(error)) {
    return new AiError(
      "timeout",
      "The AI took too long to respond. Please try again.",
      model,
    );
  }
  // Surface Google's own (key-free) error detail so misconfiguration —
  // wrong model name, invalid/restricted key, API not enabled — is
  // diagnosable from the UI instead of a generic failure.
  const raw =
    error instanceof Error ? error.message : String(error ?? "unknown error");
  const detail = raw
    .replace(/AIza[0-9A-Za-z_-]+/g, "[key]")
    .replace(/sk-or-[0-9A-Za-z_-]+/g, "[key]")
    .replace(/Bearer\s+[^\s]+/gi, "Bearer [key]")
    .replace(/key=[^&\s]+/gi, "key=[key]")
    .slice(0, 300);
  console.error(`[wovenly-ai] upstream error model=${model}: ${detail}`);
  return new AiError(
    "upstream",
    `The AI service returned an error (${model}): ${detail}`,
    model,
  );
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  let candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    return JSON.parse(candidate);
  } catch {
    // Models sometimes wrap JSON in prose or add trailing commas.
    const start = candidate.indexOf("{");
    const end = candidate.lastIndexOf("}");
    if (start >= 0 && end > start) candidate = candidate.slice(start, end + 1);
    candidate = candidate.replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(candidate);
  }
}

// Timeout budget: routes cap at maxDuration=60s on Vercel, so the
// timeout path through the whole chain must fit inside it —
// 15s primary + 20s Gemini fallback + 20s OpenRouter = 55s worst case.
// Primary gets the shortest leash: an overloaded free-tier model queues
// for a long time before answering, so fail fast and fall back.
const PRIMARY_TIMEOUT_MS = 15_000;
const FALLBACK_TIMEOUT_MS = 20_000;
const OPENROUTER_TIMEOUT_MS = 20_000;
/** Hard cap on model calls per request (chain steps + repair retries). */
const MAX_CALLS = 5;
/** Overall deadline so repair retries can't push past the route limit. */
const DEADLINE_MS = 55_000;

async function callWithTimeout(
  client: GeminiClient,
  params: Parameters<GeminiClient["generate"]>[0],
  timeoutMs: number,
): Promise<GeminiCallResult> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await client.generate({ ...params, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export interface GenerateJsonOptions<T> {
  systemInstruction: string;
  prompt: string;
  schema: z.ZodType<T>;
  maxOutputTokens: number;
  /** Injectable for tests; defaults to the real SDK client. */
  client?: GeminiClient;
  /** Injectable for tests; defaults to the real OpenRouter client. */
  openRouterClient?: GeminiClient;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

export type AiProvider = "gemini" | "openrouter";

interface ChainStep {
  provider: AiProvider;
  model: string;
  timeoutMs: number;
  client: GeminiClient;
}

function isRetryable(error: unknown): boolean {
  return isQuotaError(error) || isOverloadedError(error) || isTimeoutError(error);
}

/**
 * Final failure after the chain is exhausted. Quota-only failures keep
 * the quota copy; anything else says plainly that every free provider
 * is busy/at its limit, with sanitized upstream detail for diagnosis.
 */
function finalChainError(
  errors: unknown[],
  model: string,
  providersTried: number,
): AiError {
  const last = errors[errors.length - 1];
  if (errors.every((e) => isQuotaError(e))) {
    return mapGeminiError(last, model);
  }
  if (providersTried > 1 && isRetryable(last)) {
    const mapped = mapGeminiError(last, model);
    return new AiError(
      mapped.kind,
      `All free AI providers are busy or at their limit right now. Please try again in a few minutes. (${mapped.message})`,
      model,
    );
  }
  return mapGeminiError(last, model);
}

/**
 * Generate + validate structured JSON.
 * - No provider key configured -> AiError not_configured (no network call).
 * - Chain: Gemini primary -> Gemini fallback -> OpenRouter free (if key
 *   set; skipped silently otherwise). Quota/503-overload/timeout on one
 *   step advances to the next.
 * - Invalid JSON/schema -> one repair retry on the same provider feeding
 *   the validation error back; still invalid -> advance to next provider
 *   with the original prompt. At most MAX_CALLS model calls total.
 */
export async function generateJson<T>(
  options: GenerateJsonOptions<T>,
): Promise<{
  data: T;
  usage: AiUsage;
  usedFallback: boolean;
  provider: AiProvider;
}> {
  const env = options.env ?? process.env;
  const geminiKey = env.GEMINI_API_KEY?.trim() ?? "";
  const openRouterKey = env.OPENROUTER_API_KEY?.trim() ?? "";
  const { primary, fallback } = geminiModels(env);

  const steps: ChainStep[] = [];
  if (options.client || geminiKey) {
    const client = options.client ?? createGeminiClient(geminiKey);
    steps.push({
      provider: "gemini",
      model: primary,
      timeoutMs: PRIMARY_TIMEOUT_MS,
      client,
    });
    if (fallback !== primary) {
      steps.push({
        provider: "gemini",
        model: fallback,
        timeoutMs: FALLBACK_TIMEOUT_MS,
        client,
      });
    }
  }
  if (options.openRouterClient || openRouterKey) {
    steps.push({
      provider: "openrouter",
      model: openRouterModel(env),
      timeoutMs: OPENROUTER_TIMEOUT_MS,
      client: options.openRouterClient ?? createOpenRouterClient(openRouterKey),
    });
  }
  if (steps.length === 0) {
    throw new AiError(
      "not_configured",
      "AI generation isn't configured yet — the Gemini API key is missing on the server (see docs/03-gemini-setup.md).",
    );
  }

  const startedAt = Date.now();
  const errors: unknown[] = [];
  let stepIndex = 0;
  let repairedOnStep = false;
  let prompt = options.prompt;

  for (let call = 0; call < MAX_CALLS; call++) {
    const step = steps[stepIndex];
    let timeoutMs = options.timeoutMs ?? step.timeoutMs;
    if (!options.timeoutMs) {
      const remaining = DEADLINE_MS - (Date.now() - startedAt);
      if (remaining <= 1_000) {
        throw finalChainError(
          [...errors, Object.assign(new Error("deadline"), { name: "AbortError" })],
          step.model,
          stepIndex + 1,
        );
      }
      timeoutMs = Math.min(timeoutMs, remaining);
    }

    let result: GeminiCallResult;
    try {
      result = await callWithTimeout(
        step.client,
        {
          model: step.model,
          systemInstruction: options.systemInstruction,
          prompt,
          maxOutputTokens: options.maxOutputTokens,
          signal: new AbortController().signal,
        },
        timeoutMs,
      );
    } catch (error) {
      errors.push(error);
      if (isRetryable(error) && stepIndex < steps.length - 1) {
        stepIndex++;
        repairedOnStep = false;
        prompt = options.prompt;
        continue;
      }
      throw finalChainError(errors, step.model, stepIndex + 1);
    }

    let parsed: unknown;
    try {
      parsed = extractJson(result.text);
    } catch {
      parsed = undefined;
    }
    const validated =
      parsed === undefined ? null : options.schema.safeParse(parsed);
    if (validated?.success) {
      return {
        data: validated.data,
        usage: result.usage,
        usedFallback: stepIndex > 0,
        provider: step.provider,
      };
    }

    const problem =
      parsed === undefined
        ? "the response was not valid JSON"
        : validated && !validated.success
          ? validated.error.issues
              .slice(0, 5)
              .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
              .join("; ")
          : "the response did not match the required schema";

    if (!repairedOnStep && call < MAX_CALLS - 1) {
      repairedOnStep = true;
      prompt = `${options.prompt}\n\nYour previous response was rejected because ${problem}. Respond again with ONLY the corrected JSON object, exactly matching the required shape.`;
      continue;
    }
    if (stepIndex < steps.length - 1 && call < MAX_CALLS - 1) {
      stepIndex++;
      repairedOnStep = false;
      prompt = options.prompt;
      continue;
    }
    throw new AiError(
      "invalid_output",
      `The AI returned output Wovenly couldn't use (${problem}). Nothing was saved — please try again.`,
      step.model,
    );
  }
  // Unreachable (loop always returns or throws), keeps TypeScript honest.
  throw new AiError(
    "invalid_output",
    "The AI returned unusable output.",
    steps[stepIndex].model,
  );
}

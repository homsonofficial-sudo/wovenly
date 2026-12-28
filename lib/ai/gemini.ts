import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";

/**
 * Server-only Gemini service layer.
 *
 * GEMINI_API_KEY is read here and nowhere else; it is never sent to the
 * browser, logged, or included in error messages. Free-tier strategy:
 * primary model (GEMINI_MODEL, default gemini-3.8-flash, ~20 req/day);
 * on quota errors, one retry on the fallback model
 * (GEMINI_FALLBACK_MODEL, default gemini-3.5-flash-lite, ~500 req/day).
 * Invalid JSON/schema output gets one repair retry with the validation
 * error fed back, then the failure is surfaced honestly.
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
  return Boolean(env.GEMINI_API_KEY?.trim());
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
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

// Primary gets a short leash: an overloaded free-tier model queues for a
// long time before answering, so fail fast and fall back to Flash-Lite.
const PRIMARY_TIMEOUT_MS = 20_000;
const FALLBACK_TIMEOUT_MS = 35_000;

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
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
}

/**
 * Generate + validate structured JSON.
 * - Missing key -> AiError not_configured (before any network call).
 * - Quota error on primary -> one attempt on fallback model.
 * - Invalid JSON/schema -> one repair retry feeding the error back.
 */
export async function generateJson<T>(
  options: GenerateJsonOptions<T>,
): Promise<{ data: T; usage: AiUsage; usedFallback: boolean }> {
  const env = options.env ?? process.env;
  const apiKey = env.GEMINI_API_KEY?.trim() ?? "";
  const { primary, fallback } = geminiModels(env);
  if (!options.client && !apiKey) {
    throw new AiError(
      "not_configured",
      "AI generation isn't configured yet — the Gemini API key is missing on the server (see docs/03-gemini-setup.md).",
    );
  }
  const client = options.client ?? createGeminiClient(apiKey);
  const timeoutOverride = options.timeoutMs;

  let model = primary;
  let usedFallback = false;
  let prompt = options.prompt;
  let lastUsage: AiUsage = { model, inputTokens: null, outputTokens: null };

  // Up to 3 calls: primary, optional fallback on quota, optional repair.
  for (let attempt = 0; attempt < 3; attempt++) {
    let result: GeminiCallResult;
    try {
      result = await callWithTimeout(
        client,
        {
          model,
          systemInstruction: options.systemInstruction,
          prompt,
          maxOutputTokens: options.maxOutputTokens,
          signal: new AbortController().signal,
        },
        timeoutOverride ??
          (usedFallback ? FALLBACK_TIMEOUT_MS : PRIMARY_TIMEOUT_MS),
      );
    } catch (error) {
      if ((isQuotaError(error) || isOverloadedError(error) || isTimeoutError(error)) && !usedFallback && model !== fallback) {
        model = fallback;
        usedFallback = true;
        continue;
      }
      throw mapGeminiError(error, model);
    }
    lastUsage = result.usage;

    let parsed: unknown;
    try {
      parsed = extractJson(result.text);
    } catch {
      parsed = undefined;
    }
    const validated =
      parsed === undefined
        ? null
        : options.schema.safeParse(parsed);
    if (validated?.success) {
      return { data: validated.data, usage: lastUsage, usedFallback };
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

    if (attempt === 2) {
      throw new AiError(
        "invalid_output",
        `The AI returned output Wovenly couldn't use (${problem}). Nothing was saved — please try again.`,
        model,
      );
    }
    prompt = `${options.prompt}\n\nYour previous response was rejected because ${problem}. Respond again with ONLY the corrected JSON object, exactly matching the required shape.`;
  }
  // Unreachable, but keeps TypeScript honest.
  throw new AiError("invalid_output", "The AI returned unusable output.", model);
}

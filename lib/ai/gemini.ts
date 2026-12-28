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
  const name = (error as { name?: string })?.name ?? "";
  if (name === "AbortError" || name === "TimeoutError") {
    return new AiError(
      "timeout",
      "The AI took too long to respond. Please try again.",
      model,
    );
  }
  return new AiError(
    "upstream",
    "The AI service returned an error. Please try again in a moment.",
    model,
  );
}

function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  return JSON.parse(candidate);
}

const DEFAULT_TIMEOUT_MS = 55_000;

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

export interface AiCredentials {
  apiKey: string;
  primaryModel: string;
  /** Null disables quota fallback (BYOK: never silently use another key/model). */
  fallbackModel: string | null;
  source: "byok" | "platform";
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
  /** Resolved BYOK/platform credentials; defaults to platform env key. */
  credentials?: AiCredentials;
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
  const credentials: AiCredentials =
    options.credentials ??
    (() => {
      const { primary, fallback } = geminiModels(env);
      return {
        apiKey: env.GEMINI_API_KEY?.trim() ?? "",
        primaryModel: primary,
        fallbackModel: fallback,
        source: "platform" as const,
      };
    })();
  if (!options.client && !credentials.apiKey) {
    throw new AiError(
      "not_configured",
      "AI generation isn't configured yet — the Gemini API key is missing on the server (see docs/03-gemini-setup.md). You can also add your own key in Settings.",
    );
  }
  const client = options.client ?? createGeminiClient(credentials.apiKey);
  const primary = credentials.primaryModel;
  const fallback = credentials.fallbackModel;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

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
        timeoutMs,
      );
    } catch (error) {
      if (
        isQuotaError(error) &&
        !usedFallback &&
        fallback &&
        model !== fallback
      ) {
        model = fallback;
        usedFallback = true;
        continue;
      }
      if (isQuotaError(error) && credentials.source === "byok") {
        throw new AiError(
          "quota",
          "Your own Gemini API key has hit its quota/rate limit. Wait for it to reset, check your AI Studio limits, or remove your key in Settings to use Wovenly's shared free quota.",
          model,
        );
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

/**
 * Validate a user-supplied Gemini key with one minimal API call
 * (list models). Throws AiError with an honest message on failure;
 * never echoes the key.
 */
export async function validateGeminiKey(
  apiKey: string,
  client?: { listModels: () => Promise<void> },
): Promise<void> {
  try {
    if (client) {
      await client.listModels();
      return;
    }
    const ai = new GoogleGenAI({ apiKey });
    const pager = await ai.models.list({ config: { pageSize: 1 } });
    await pager[Symbol.asyncIterator]().next();
  } catch (error) {
    if (isQuotaError(error)) {
      throw new AiError(
        "quota",
        "That key is valid but currently rate-limited/quota-exhausted, so it couldn't be verified. Try saving again in a little while.",
      );
    }
    throw new AiError(
      "upstream",
      "That API key was rejected by Gemini. Check you copied the full key from Google AI Studio and try again.",
    );
  }
}

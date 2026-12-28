import { GoogleGenAI } from "@google/genai";
import type { z } from "zod";
import {
  createNvidiaClient,
  isNvidiaConfigured,
  nvidiaModel,
} from "./nvidia";
import {
  createOpenRouterClient,
  isOpenRouterConfigured,
  openRouterModel,
} from "./openrouter";
import {
  DEFAULT_MODEL_CHOICE,
  fallbackNotice,
  modelLabel,
  orderedModelIds,
  type ConcreteModelId,
  type ModelChoiceId,
} from "./models";

/**
 * Server-only Gemini service layer.
 *
 * GEMINI_API_KEY is read here and nowhere else; it is never sent to the
 * browser, logged, or included in error messages. Free-tier fallback
 * chain: Gemini primary (GEMINI_MODEL, default gemini-3.8-flash,
 * ~20 req/day) -> Gemini fallback (GEMINI_FALLBACK_MODEL, default
 * gemini-3.5-flash-lite, ~500 req/day) -> NVIDIA Nemotron via NIM
 * free endpoints (NVIDIA_MODEL, default
 * nvidia/nemotron-3.5-lightning-30b-a3b, ~40 req/min ceiling) when
 * NVIDIA_API_KEY is set -> OpenRouter free models (OPENROUTER_MODEL,
 * default recursive/flint-v1.1:free with provider-side free-model
 * fallbacks in Auto mode, ~50 req/day) when OPENROUTER_API_KEY is set.
 * Auto: quota/overload/timeout advances the chain; invalid output
 * gets one repair retry per provider. A specific user choice is
 * strict: only that model, never another model. Its first attempt
 * gets nearly the whole deadline (slow free endpoints can stream
 * useful output for ~50s); only fast failures retry, up to 3
 * attempts total (repair retries count as attempts).
 * Planning uses JSON (generateJson); website generation uses plain
 * text in a delimiter file format (generateText + lib/ai/parse-files)
 * because multi-file code inside one JSON string breaks on escaping
 * and truncation, especially on fallback models.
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

export type AiFormat = "json" | "text";

/** Minimal client surface so tests can inject a mock. */
export interface GeminiClient {
  generate(params: {
    model: string;
    systemInstruction: string;
    prompt: string;
    maxOutputTokens: number;
    /** "json" forces JSON output mode; "text" leaves output plain. */
    format: AiFormat;
    signal: AbortSignal;
    /**
     * False for a strict user choice: providers with their own
     * model-fallback routing (OpenRouter `models` array) must try
     * only the requested model. Defaults to true (Auto).
     */
    allowProviderFallback?: boolean;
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
  return (
    Boolean(env.GEMINI_API_KEY?.trim()) ||
    isNvidiaConfigured(env) ||
    isOpenRouterConfigured(env)
  );
}

/**
 * Extract text from a Gemini response. An empty response (safety block,
 * MAX_TOKENS spent on thinking, overloaded model returning nothing) is
 * thrown as a 503-style error so the chain treats it as retryable
 * overload and advances to the next provider, instead of surfacing as
 * invalid output. finishReason/blockReason are included for diagnosis.
 */
export function geminiResponseText(response: {
  text?: string;
  candidates?: Array<{ finishReason?: string }>;
  promptFeedback?: { blockReason?: string };
}): string {
  const text = response.text ?? "";
  if (text.trim()) return text;
  const reason =
    response.candidates?.[0]?.finishReason ??
    response.promptFeedback?.blockReason ??
    "unknown";
  throw Object.assign(
    new Error(
      `Gemini returned an empty response (finishReason: ${sanitizeForLog(String(reason)).slice(0, 80)})`,
    ),
    { status: 503 },
  );
}

export function createGeminiClient(apiKey: string): GeminiClient {
  const ai = new GoogleGenAI({ apiKey });
  return {
    async generate({
      model,
      systemInstruction,
      prompt,
      maxOutputTokens,
      format,
      signal,
    }) {
      const response = await ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction,
          // Only force JSON mode for planning; generation is plain
          // text in a delimiter file format (no JSON escaping).
          ...(format === "json"
            ? { responseMimeType: "application/json" }
            : {}),
          temperature: 0.7,
          maxOutputTokens,
          abortSignal: signal,
        },
      });
      return {
        text: geminiResponseText(response),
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

/** Strip anything key-shaped before logging or surfacing text. */
export function sanitizeForLog(text: string): string {
  return text
    .replace(/AIza[0-9A-Za-z_-]+/g, "[key]")
    .replace(/sk-or-[0-9A-Za-z_-]+/g, "[key]")
    .replace(/nvapi-[0-9A-Za-z_-]+/g, "[key]")
    .replace(/Bearer\s+[^\s]+/gi, "Bearer [key]")
    .replace(/key=[^&\s]+/gi, "key=[key]");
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
  const detail = sanitizeForLog(raw).slice(0, 300);
  console.error(`[wovenly-ai] upstream error model=${model}: ${detail}`);
  return new AiError(
    "upstream",
    "The AI service returned an error. Please try again in a moment.",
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

// Timeout budgets by format: routes cap at maxDuration=60s on Vercel,
// so the timeout path through the whole chain must fit inside it.
// Planning (json, small output): 12s primary + 15s Gemini fallback +
// 12s NVIDIA + 12s OpenRouter = 51s, deadline 55s. Primary gets a
// short leash: an overloaded free-tier model queues for a long time
// before answering, so fail fast and fall back.
// Generation (text, tens of thousands of chars of files): primary 8s
// (Gemini 503s fast when overloaded, fail fast) + Flash-Lite 20s +
// NVIDIA Nemotron 15s + OpenRouter 12s, deadline 57s inside the 60s
// route limit. The deadline truncates later steps, so overload
// retries/repair retries can never push past it.
export interface TimeoutProfile {
  primaryMs: number;
  fallbackMs: number;
  nvidiaMs: number;
  openRouterMs: number;
  deadlineMs: number;
}

export function timeoutProfile(format: AiFormat): TimeoutProfile {
  return format === "text"
    ? {
        primaryMs: 8_000,
        fallbackMs: 20_000,
        nvidiaMs: 15_000,
        openRouterMs: 12_000,
        deadlineMs: 57_000,
      }
    : {
        primaryMs: 12_000,
        fallbackMs: 15_000,
        nvidiaMs: 12_000,
        openRouterMs: 12_000,
        deadlineMs: 55_000,
      };
}

/**
 * Hard cap on model calls per request (4 chain steps + repair
 * retries + Gemini overload retries). The chain deadline is the
 * real budget guard; this only stops pathological fast-error loops.
 */
const MAX_CALLS = 8;
/** Strict user choice: same model only, at most this many attempts. */
const STRICT_MAX_ATTEMPTS = 3;
const STRICT_RETRY_BACKOFF_MS = 2_000;
/**
 * Strict first-attempt leash. Live NVIDIA logs (2026-12-28) showed
 * Nemotron Lightning streaming 7,344 chars in a 35s plan attempt
 * (~210 chars/s) before being cut off, then 2,445 chars in the 18s
 * retry — the model was working, just slow. Splitting the deadline
 * across attempts therefore wastes the partial generation. Give a
 * strict attempt nearly the whole deadline instead (50s of the 55s
 * plan deadline, 52s of the 57s text deadline, leaving ~5s for
 * persistence/response), and only retry failures that came back
 * fast (see STRICT_FAST_FAILURE_MS), where a fresh attempt still
 * has a realistic budget.
 */
const STRICT_ATTEMPT_MS: Record<AiFormat, number> = {
  json: 50_000,
  text: 52_000,
};
/** Strict failures slower than this are not retried. */
const STRICT_FAST_FAILURE_MS = 10_000;

/**
 * Timeout for one strict attempt given the deadline time left.
 * The first attempt (full deadline remaining) gets 50s/52s; a retry
 * after a fast failure gets the same cap truncated to what remains.
 */
export function strictAttemptTimeoutMs(
  format: AiFormat,
  remainingMs: number,
): number {
  return Math.max(0, Math.min(STRICT_ATTEMPT_MS[format], remainingMs));
}

/**
 * Whether a strict failure may retry the same model: attempts left,
 * the failure came back fast (<10s — quota/overload/empty/invalid
 * rather than a long generation cut off mid-stream), and some
 * deadline remains for backoff + another attempt.
 */
export function shouldRetryStrictFailure(input: {
  attemptsMade: number;
  elapsedMs: number;
  remainingMs: number;
}): boolean {
  return (
    input.attemptsMade < STRICT_MAX_ATTEMPTS &&
    input.elapsedMs < STRICT_FAST_FAILURE_MS &&
    input.remainingMs > 1_000
  );
}
/** A repair/advance retry needs at least this much deadline left. */
const MIN_RETRY_REMAINING_MS = 5_000;
/**
 * Gemini 503 overload is often a transient spike (both Flash and
 * Flash-Lite returned 503 live), so retry the same Gemini step once
 * after a short backoff before advancing the chain. The backoff
 * counts against the overall deadline, and the retry only happens
 * with >12s of deadline left, so the generation profile still fits
 * the 60s route limit (deadline cap truncates later steps).
 */
const OVERLOAD_RETRY_BACKOFF_MS = 3_000;
const OVERLOAD_RETRY_MIN_REMAINING_MS = 12_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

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

export interface GenerateOptions {
  /**
   * User's model choice. "auto" (default) falls back across models;
   * a specific model is strict — only it is tried, with nearly the
   * whole deadline for the first attempt and retries only after
   * fast failures (up to 3 attempts).
   */
  modelChoice?: ModelChoiceId;
  systemInstruction: string;
  prompt: string;
  maxOutputTokens: number;
  /** Injectable for tests; defaults to the real SDK client. */
  client?: GeminiClient;
  /** Injectable for tests; defaults to the real NVIDIA NIM client. */
  nvidiaClient?: GeminiClient;
  /** Injectable for tests; defaults to the real OpenRouter client. */
  openRouterClient?: GeminiClient;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  /**
   * Injectable for tests: retry backoff for Gemini overload (Auto)
   * and strict same-model retries. Defaults per path.
   */
  overloadRetryDelayMs?: number;
}

export interface GenerateJsonOptions<T> extends GenerateOptions {
  schema: z.ZodType<T>;
  /** Optional safe normalization applied after JSON parsing and before schema validation. */
  preprocess?: (value: unknown) => unknown;
}

export type ValidationResult<T> =
  | { ok: true; data: T }
  | { ok: false; problem: string };

export interface GenerateTextOptions<T> extends GenerateOptions {
  /** Parse + validate raw model text; problem feeds the repair retry. */
  validate: (text: string) => ValidationResult<T>;
  /** Format reminder appended to the repair retry prompt. */
  repairHint?: string;
}

export type AiProvider = "gemini" | "nvidia" | "openrouter";

export interface GenerateResult<T> {
  data: T;
  usage: AiUsage;
  usedFallback: boolean;
  provider: AiProvider;
  /** What the user asked for ("auto" when unspecified). */
  requestedModel: ModelChoiceId;
  /** Catalog id of the model that actually answered. */
  actualModelChoice: ConcreteModelId;
  /** Auto-only notice when a fallback answered; null in strict mode. */
  fallbackNotice: string | null;
}

interface ChainStep {
  choiceId: ConcreteModelId;
  provider: AiProvider;
  model: string;
  timeoutMs: number;
  client: GeminiClient;
}

export type StepFailureKind =
  | "quota"
  | "timeout"
  | "overloaded"
  | "empty_response"
  | "invalid_output"
  | "upstream";

/** One provider step's failure, kept for the final error summary. */
export interface StepFailure {
  provider: AiProvider;
  model: string;
  kind: StepFailureKind;
  /** Short sanitized detail (~80 chars max), never key-shaped. */
  detail: string;
  elapsedMs: number;
}

function shortDetail(text: string): string {
  return sanitizeForLog(text).replace(/\s+/g, " ").trim().slice(0, 300);
}

function classifyStepFailure(
  step: ChainStep,
  error: unknown,
  elapsedMs: number,
): StepFailure {
  const raw =
    error instanceof Error ? error.message : String(error ?? "unknown error");
  const kind: StepFailureKind = /empty response/i.test(raw)
    ? "empty_response"
    : isQuotaError(error)
      ? "quota"
      : isTimeoutError(error)
        ? "timeout"
        : isOverloadedError(error)
          ? "overloaded"
          : "upstream";
  return {
    provider: step.provider,
    model: step.model,
    kind,
    detail: shortDetail(raw),
    elapsedMs,
  };
}

function formatElapsed(elapsedMs: number): string {
  return elapsedMs >= 1_000
    ? `${Math.round(elapsedMs / 1_000)}s`
    : `${elapsedMs}ms`;
}

/**
 * Compact per-step summary, e.g. "gemini-3.8-flash: quota;
 * gemini-3.5-flash-lite: timeout after 35s; recursive/flint-v1.1:free: empty
 * response". Without this, only the last provider's failure was
 * visible live and earlier steps (quota? timeout? overload?) were
 * undiagnosable.
 */
export function formatStepFailures(failures: StepFailure[]): string {
  return failures
    .map((f) => {
      switch (f.kind) {
        case "quota":
          return `${f.model}: quota`;
        case "timeout":
          return `${f.model}: timeout after ${formatElapsed(f.elapsedMs)}`;
        case "empty_response":
          return `${f.model}: empty response`;
        case "overloaded":
          return `${f.model}: overloaded (503 high demand)`;
        case "invalid_output":
          return `${f.model}: invalid output`;
        default:
          return `${f.model}: unavailable`;
      }
    })
    .join("; ");
}

/** Plain-words reason for user-facing fallback notices. */
export function friendlyFailureReason(kind: StepFailureKind): string {
  switch (kind) {
    case "quota": return "out of free quota";
    case "timeout": return "timed out";
    case "overloaded": return "overloaded";
    case "empty_response": return "returned nothing";
    case "invalid_output": return "returned unusable output";
    default: return "unavailable";
  }
}

function isRetryableFailure(failure: StepFailure): boolean {
  return (
    failure.kind === "quota" ||
    failure.kind === "timeout" ||
    failure.kind === "overloaded" ||
    failure.kind === "empty_response"
  );
}

/**
 * Final failure after the chain is exhausted. Quota-only failures keep
 * the quota copy; anything else says plainly that every free provider
 * is busy/at their limit. When more than one provider was tried, the
 * message (and server log) carries a per-step failure summary so it
 * is visible why each provider failed, not just the last one.
 * Single-provider failures keep their previous message unchanged.
 */
/** Server-side only: full per-step detail for Vercel logs (sanitized). */
function logFailureDetails(scope: string, failures: StepFailure[]): void {
  for (const f of failures) {
    console.error(
      `[wovenly-ai] ${scope} step provider=${f.provider} model=${f.model} kind=${f.kind} elapsedMs=${f.elapsedMs} detail=${sanitizeForLog(f.detail).slice(0, 500)}`,
    );
  }
}

function finalChainError(
  failures: StepFailure[],
  lastError: unknown,
  model: string,
): AiError {
  const summary = failures.length > 1 ? formatStepFailures(failures) : null;
  if (summary) {
    console.error(`[wovenly-ai] chain failed: ${summary}`);
  }
  logFailureDetails("chain", failures);
  if (failures.length > 0 && failures.every((f) => f.kind === "quota")) {
    const mapped = mapGeminiError(lastError, model);
    return summary
      ? new AiError(mapped.kind, `${mapped.message} (${summary})`, model)
      : mapped;
  }
  const lastFailure = failures[failures.length - 1];
  if (summary && lastFailure && isRetryableFailure(lastFailure)) {
    const mapped = mapGeminiError(lastError, model);
    return new AiError(
      mapped.kind,
      `All free AI providers are busy or at their limit right now. Please try again in a few minutes. (${summary})`,
      model,
    );
  }
  const mapped = mapGeminiError(lastError, model);
  return summary
    ? new AiError(mapped.kind, `${mapped.message} (${summary})`, model)
    : mapped;
}

/**
 * Final failure for a strict user choice: only the chosen model was
 * tried, so name it, the attempts actually made, and the plain-words
 * reason — never claim another model was or will be used.
 */
function finalStrictError(
  choice: ConcreteModelId,
  failures: StepFailure[],
  attempts: number,
  model: string,
): AiError {
  const summary = failures.length > 0 ? formatStepFailures(failures) : null;
  if (summary) {
    console.error(`[wovenly-ai] strict choice failed: ${summary}`);
  }
  logFailureDetails("strict", failures);
  const last = failures[failures.length - 1];
  const kind: AiErrorKind =
    last?.kind === "quota"
      ? "quota"
      : last?.kind === "timeout"
        ? "timeout"
        : last?.kind === "invalid_output"
          ? "invalid_output"
          : "upstream";
  const reason = last ? friendlyFailureReason(last.kind) : "unavailable";
  const noun = attempts === 1 ? "attempt" : "attempts";
  return new AiError(
    kind,
    `${modelLabel(choice)} couldn't answer after ${attempts} ${noun} (${reason}). Pick Auto or another model, or try again.`,
    model,
  );
}

/**
 * Shared provider chain for JSON (planning) and text (generation).
 * - No provider key configured -> AiError not_configured (no network call).
 * - Auto chain: Gemini primary -> Gemini fallback -> NVIDIA Nemotron
 *   (if key set) -> OpenRouter free (if key set; each skipped silently
 *   when unconfigured). Any provider error advances to the next step;
 *   a Gemini 503 overload first retries the same step once after ~3s
 *   backoff (deadline permitting), then advances. Invalid output ->
 *   one repair retry on the same provider, then advance with the
 *   original prompt. At most MAX_CALLS model calls total.
 * - Strict choice (specific model): only that step exists. The
 *   first attempt gets nearly the whole deadline (50s plan / 52s
 *   text) because slow free models stream useful output that a
 *   shorter leash cuts off mid-generation. A failure retries the
 *   SAME model after ~2s backoff only when it came back fast
 *   (<10s: quota/overload/empty/upstream/invalid output) and
 *   deadline remains, up to STRICT_MAX_ATTEMPTS calls total — a
 *   repair retry for invalid output counts as one of those
 *   attempts. A long attempt that times out is final: the error
 *   reports 1 attempt.
 */
async function runAiChain<T>(
  options: GenerateOptions & {
    format: AiFormat;
    validate: (text: string) => ValidationResult<T>;
    repairSuffix: (problem: string) => string;
  },
): Promise<GenerateResult<T>> {
  const env = options.env ?? process.env;
  const geminiKey = env.GEMINI_API_KEY?.trim() ?? "";
  const nvidiaKey = env.NVIDIA_API_KEY?.trim() ?? "";
  const openRouterKey = env.OPENROUTER_API_KEY?.trim() ?? "";
  const { primary, fallback } = geminiModels(env);
  const timeouts = timeoutProfile(options.format);

  const modelChoice = options.modelChoice ?? DEFAULT_MODEL_CHOICE;
  const available: ChainStep[] = [];
  if (options.client || geminiKey) {
    const client = options.client ?? createGeminiClient(geminiKey);
    available.push({
      choiceId: "gemini-flash",
      provider: "gemini",
      model: primary,
      timeoutMs: timeouts.primaryMs,
      client,
    });
    available.push({
      choiceId: "gemini-flash-lite",
      provider: "gemini",
      model: fallback,
      timeoutMs: timeouts.fallbackMs,
      client,
    });
  }
  if (options.nvidiaClient || nvidiaKey) {
    available.push({
      choiceId: "nemotron-super",
      provider: "nvidia",
      model: nvidiaModel(env),
      timeoutMs: timeouts.nvidiaMs,
      client: options.nvidiaClient ?? createNvidiaClient(nvidiaKey),
    });
  }
  if (options.openRouterClient || openRouterKey) {
    available.push({
      choiceId: "glm-free",
      provider: "openrouter",
      model: openRouterModel(env),
      timeoutMs: timeouts.openRouterMs,
      client: options.openRouterClient ?? createOpenRouterClient(openRouterKey),
    });
  }
  if (
    modelChoice !== "auto" &&
    !available.some((step) => step.choiceId === modelChoice)
  ) {
    throw new AiError(
      "not_configured",
      `${modelLabel(modelChoice)} isn't configured on the server yet — its provider API key is missing (see docs/03-gemini-setup.md). Pick Auto or another model.`,
    );
  }
  const strict = modelChoice !== "auto";
  // Auto: every configured model in default order. Strict: only the
  // chosen model (orderedModelIds returns just it). Dedupe identical
  // provider+model steps (env can point both Gemini slots at the
  // same model).
  const steps: ChainStep[] = [];
  for (const choiceId of orderedModelIds(modelChoice)) {
    const step = available.find((s) => s.choiceId === choiceId);
    if (!step) continue;
    if (
      steps.some(
        (s) => s.provider === step.provider && s.model === step.model,
      )
    ) {
      continue;
    }
    steps.push(step);
  }
  if (steps.length === 0) {
    throw new AiError(
      "not_configured",
      "AI generation isn't configured yet — no AI provider key (Gemini, NVIDIA or OpenRouter) is set on the server (see docs/03-gemini-setup.md).",
    );
  }

  const startedAt = Date.now();
  const failures: StepFailure[] = [];
  let lastError: unknown = null;
  let stepIndex = 0;
  let repairedOnStep = false;
  const overloadRetriedSteps = new Set<number>();
  let prompt = options.prompt;
  let lastInvalidText = "";
  let lastProblem = "";
  const maxCalls = strict ? STRICT_MAX_ATTEMPTS : MAX_CALLS;
  let attemptsMade = 0;
  /**
   * Strict retry gate: same model again after ~2s, only when the
   * failure was fast (<10s), an attempt remains, and some deadline
   * is left. A long attempt (e.g. a 50s timeout mid-stream) is
   * final — retrying would just repeat the cut-off generation with
   * a shorter leash. Returns false when no retry is allowed.
   */
  const strictRetryBackoff = async (
    lastElapsedMs: number,
  ): Promise<boolean> => {
    if (!strict) return false;
    const remainingMs = timeouts.deadlineMs - (Date.now() - startedAt);
    if (
      !shouldRetryStrictFailure({
        attemptsMade,
        elapsedMs: lastElapsedMs,
        remainingMs,
      })
    ) {
      return false;
    }
    const delayMs =
      options.overloadRetryDelayMs ?? STRICT_RETRY_BACKOFF_MS;
    await sleep(Math.min(delayMs, Math.max(0, remainingMs - 1_000)));
    return true;
  };

  for (let call = 0; call < maxCalls; call++) {
    const step = steps[stepIndex];
    let timeoutMs = options.timeoutMs ?? step.timeoutMs;
    if (!options.timeoutMs) {
      const remaining = timeouts.deadlineMs - (Date.now() - startedAt);
      if (remaining <= 1_000) {
        const deadlineError = Object.assign(
          new Error("chain deadline reached"),
          { name: "AbortError" },
        );
        if (strict) {
          throw finalStrictError(
            modelChoice as ConcreteModelId,
            failures,
            attemptsMade,
            step.model,
          );
        }
        failures.push(
          classifyStepFailure(step, deadlineError, Date.now() - startedAt),
        );
        throw finalChainError(failures, deadlineError, step.model);
      }
      // Strict: nearly the whole deadline for this attempt (50s
      // plan / 52s text on the first try; a retry after a fast
      // failure gets the same cap truncated to what remains).
      // Auto: the step's fail-fast slot, truncated to the deadline.
      timeoutMs = strict
        ? strictAttemptTimeoutMs(options.format, remaining)
        : Math.min(timeoutMs, remaining);
    }

    let result: GeminiCallResult;
    const callStartedAt = Date.now();
    attemptsMade++;
    try {
      result = await callWithTimeout(
        step.client,
        {
          model: step.model,
          systemInstruction: options.systemInstruction,
          prompt,
          maxOutputTokens: options.maxOutputTokens,
          format: options.format,
          signal: new AbortController().signal,
          allowProviderFallback: !strict,
        },
        timeoutMs,
      );
    } catch (error) {
      lastError = error;
      failures.push(
        classifyStepFailure(step, error, Date.now() - callStartedAt),
      );
      if (strict) {
        // Strict choice: retry the SAME model only on a fast
        // failure (quota/overload/empty/upstream), never switch; a
        // long timeout is final.
        if (await strictRetryBackoff(Date.now() - callStartedAt)) continue;
        throw finalStrictError(
          modelChoice as ConcreteModelId,
          failures,
          attemptsMade,
          step.model,
        );
      }
      const remainingMs = timeouts.deadlineMs - (Date.now() - startedAt);
      if (
        step.provider === "gemini" &&
        isOverloadedError(error) &&
        !isQuotaError(error) &&
        !isTimeoutError(error) &&
        !overloadRetriedSteps.has(stepIndex) &&
        call < MAX_CALLS - 1 &&
        remainingMs > OVERLOAD_RETRY_MIN_REMAINING_MS
      ) {
        overloadRetriedSteps.add(stepIndex);
        await sleep(
          Math.min(
            options.overloadRetryDelayMs ?? OVERLOAD_RETRY_BACKOFF_MS,
            remainingMs - OVERLOAD_RETRY_MIN_REMAINING_MS,
          ),
        );
        continue;
      }
      // Auto: any provider error advances the chain when steps
      // remain — 401 (rotated key), 404 (renamed free model) and 400
      // fall back like quota/overload/timeout. Diagnostics keep the
      // real reason.
      if (stepIndex < steps.length - 1 && call < MAX_CALLS - 1) {
        stepIndex++;
        repairedOnStep = false;
        prompt = options.prompt;
        continue;
      }
      throw finalChainError(failures, lastError, step.model);
    }

    if (!result.text.trim()) {
      // Empty response (reasoning tokens ate the budget, safety block,
      // overloaded free model): retryable. Auto advances the chain;
      // strict retries the same model. Never a repair retry on
      // nothing.
      const emptyError = Object.assign(
        new Error(`${step.model} returned an empty response`),
        { status: 503 },
      );
      lastError = emptyError;
      failures.push(
        classifyStepFailure(step, emptyError, Date.now() - callStartedAt),
      );
      if (strict) {
        if (await strictRetryBackoff(Date.now() - callStartedAt)) continue;
        throw finalStrictError(
          modelChoice as ConcreteModelId,
          failures,
          attemptsMade,
          step.model,
        );
      }
      if (stepIndex < steps.length - 1 && call < MAX_CALLS - 1) {
        stepIndex++;
        repairedOnStep = false;
        prompt = options.prompt;
        continue;
      }
      throw finalChainError(failures, lastError, step.model);
    }

    const validated = options.validate(result.text);
    if (validated.ok) {
      const usedFallback = !strict && stepIndex > 0;
      return {
        data: validated.data,
        usage: result.usage,
        usedFallback,
        provider: step.provider,
        requestedModel: modelChoice,
        actualModelChoice: step.choiceId,
        fallbackNotice: fallbackNotice({
          choice: modelChoice,
          usedFallback,
          actualChoice: step.choiceId,
          actualModel: result.usage.model,
          reason: failures[0]
            ? friendlyFailureReason(failures[0].kind)
            : null,
        }),
      };
    }
    lastInvalidText = result.text;
    lastProblem = validated.problem;
    const invalidFailure: StepFailure = {
      provider: step.provider,
      model: step.model,
      kind: "invalid_output",
      detail: shortDetail(validated.problem),
      elapsedMs: Date.now() - callStartedAt,
    };

    const retryRemainingMs =
      timeouts.deadlineMs - (Date.now() - startedAt);
    if (strict) {
      // Repair retry on the SAME model, only if the invalid output
      // came back fast; it counts as one of the 3 attempts. Prompt
      // is rebuilt from the original each time so repair
      // instructions never nest.
      failures.push(invalidFailure);
      if (await strictRetryBackoff(invalidFailure.elapsedMs)) {
        prompt = `${options.prompt}\n\nYour previous response was rejected because ${validated.problem}. ${options.repairSuffix(validated.problem)}`;
        continue;
      }
      console.error(
        `[wovenly-ai] invalid_output model=${step.model} problem=${lastProblem} ` +
          `length=${lastInvalidText.length} ` +
          `head=${JSON.stringify(sanitizeForLog(lastInvalidText.slice(0, 200)))} ` +
          `tail=${JSON.stringify(sanitizeForLog(lastInvalidText.slice(-200)))}`,
      );
      throw finalStrictError(
        modelChoice as ConcreteModelId,
        failures,
        attemptsMade,
        step.model,
      );
    }
    if (
      !repairedOnStep &&
      call < MAX_CALLS - 1 &&
      retryRemainingMs > MIN_RETRY_REMAINING_MS
    ) {
      repairedOnStep = true;
      prompt = `${options.prompt}\n\nYour previous response was rejected because ${validated.problem}. ${options.repairSuffix(validated.problem)}`;
      continue;
    }
    if (
      stepIndex < steps.length - 1 &&
      call < MAX_CALLS - 1 &&
      retryRemainingMs > MIN_RETRY_REMAINING_MS
    ) {
      failures.push(invalidFailure);
      stepIndex++;
      repairedOnStep = false;
      prompt = options.prompt;
      continue;
    }
    // Diagnostics (server logs only): a short sanitized head/tail of
    // the unusable output so format failures are debuggable without
    // storing or surfacing the full generated content.
    const invalidSummary =
      failures.length > 0
        ? formatStepFailures([...failures, invalidFailure])
        : null;
    if (invalidSummary) {
      console.error(`[wovenly-ai] chain failed: ${invalidSummary}`);
    }
    console.error(
      `[wovenly-ai] invalid_output model=${step.model} problem=${lastProblem} ` +
        `length=${lastInvalidText.length} ` +
        `head=${JSON.stringify(sanitizeForLog(lastInvalidText.slice(0, 200)))} ` +
        `tail=${JSON.stringify(sanitizeForLog(lastInvalidText.slice(-200)))}`,
    );
    throw new AiError(
      "invalid_output",
      "The AI returned output Wovenly couldn't use. Nothing was saved — please try again, or pick a different model.",
      step.model,
    );
  }
  // Unreachable (loop always returns or throws), keeps TypeScript honest.
  if (strict) {
    throw finalStrictError(
      modelChoice as ConcreteModelId,
      failures,
      attemptsMade,
      steps[stepIndex].model,
    );
  }
  throw new AiError(
    "invalid_output",
    "The AI returned unusable output.",
    steps[stepIndex].model,
  );
}

/** Generate + validate structured JSON (planning). Forces JSON mode. */
export async function generateJson<T>(
  options: GenerateJsonOptions<T>,
): Promise<GenerateResult<T>> {
  return runAiChain({
    ...options,
    format: "json",
    validate: (text) => {
      let parsed: unknown;
      try {
        parsed = extractJson(text);
      } catch {
        return { ok: false, problem: "the response was not valid JSON" };
      }
      const candidate = options.preprocess
        ? options.preprocess(parsed)
        : parsed;
      const validated = options.schema.safeParse(candidate);
      if (validated.success) return { ok: true, data: validated.data };
      return {
        ok: false,
        problem: validated.error.issues
          .slice(0, 5)
          .map((i) => `${i.path.join(".") || "root"}: ${i.message}`)
          .join("; "),
      };
    },
    repairSuffix: () =>
      "Respond again with ONLY the corrected JSON object, exactly matching the required shape.",
  });
}

/**
 * Generate plain text and validate it with the caller's parser
 * (website generation: delimiter file format, no JSON mode anywhere
 * in the chain).
 */
export async function generateText<T>(
  options: GenerateTextOptions<T>,
): Promise<GenerateResult<T>> {
  return runAiChain({
    ...options,
    format: "text",
    repairSuffix: () =>
      options.repairHint ??
      "Respond again in exactly the required format, with no extra commentary.",
  });
}

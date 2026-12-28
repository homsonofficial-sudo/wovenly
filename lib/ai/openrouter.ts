import type { GeminiCallResult, GeminiClient } from "./gemini";

/**
 * Server-only OpenRouter client — fourth fallback in the AI chain.
 *
 * OPENROUTER_API_KEY is read from env by the caller and passed in here;
 * it is never sent to the browser, logged, or included in errors.
 * Default model is a specific strong free coding model, NOT the
 * "openrouter/free" router — live, the router returned empty
 * responses. In Auto mode the request also sends OpenRouter's
 * `models` array so OpenRouter itself falls back through other free
 * models when the primary is unavailable/overloaded; a strict user
 * choice disables that (models: [chosen] only). The roster rotates, so
 * OPENROUTER_MODEL can override the primary without a code change.
 */

export const OPENROUTER_DEFAULT_MODEL = "recursive/flint-v1.1:free";

/** Provider-side fallback models, tried by OpenRouter in order. */
export const OPENROUTER_FALLBACK_MODELS = [
  "prime-intellect/intellect-4:free",
  "z-ai/glm-5.3:free",
  "google/gemma-4-31b-it:free",
] as const;

/** Primary model first, then fallbacks, deduped. */
export function openRouterModels(primaryModel: string): string[] {
  // OpenRouter rejects models arrays longer than 3 (verified live).
  return [...new Set([primaryModel, ...OPENROUTER_FALLBACK_MODELS])].slice(0, 3);
}

export function openRouterModel(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.OPENROUTER_MODEL?.trim() || OPENROUTER_DEFAULT_MODEL;
}

export function isOpenRouterConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.OPENROUTER_API_KEY?.trim());
}

interface OpenRouterResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
      // Reasoning models may return thinking here instead of content.
      // Never used as content — only noted when content is empty.
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { code?: number | string; message?: string };
}

/** Error carrying HTTP status so the chain's quota/overload mapping works. */
export class OpenRouterError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "OpenRouterError";
    this.status = status;
  }
}

type FetchFn = typeof fetch;

export function createOpenRouterClient(
  apiKey: string,
  fetchFn: FetchFn = fetch,
): GeminiClient {
  return {
    async generate({
      model,
      systemInstruction,
      prompt,
      maxOutputTokens,
      format,
      signal,
      allowProviderFallback = true,
    }) {
      const response = await fetchFn(
        "https://openrouter.ai/api/v1/chat/completions",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            // OpenRouter attribution headers (optional, no user data).
            "HTTP-Referer": "https://wovenly-gamma.vercel.app",
            "X-Title": "Wovenly",
          },
          body: JSON.stringify({
            model,
            // Provider-side fallback (Auto only): if the primary free
            // model is down/overloaded, OpenRouter tries these in
            // order. Strict choice: only the chosen model, ever.
            models: allowProviderFallback ? openRouterModels(model) : [model],
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: prompt },
            ],
            // Cap output tokens: free models often reject or return
            // empty on very large max_tokens (generation asks 32768).
            max_tokens: Math.min(maxOutputTokens, 8_000),
            temperature: 0.7,
            // No reasoning:{exclude:true}: suspected of causing empty
            // content on some free endpoints live. The 8k max_tokens
            // cap bounds reasoning burn instead.
            // JSON mode only for planning. Website generation is plain
            // text in a delimiter file format — forcing json_object
            // there is exactly what broke multi-file code output.
            ...(format === "json"
              ? { response_format: { type: "json_object" } }
              : {}),
          }),
          signal,
        },
      );

      let body: OpenRouterResponse | null = null;
      try {
        body = (await response.json()) as OpenRouterResponse;
      } catch {
        body = null;
      }

      if (!response.ok || body?.error) {
        const status =
          typeof body?.error?.code === "number"
            ? body.error.code
            : response.status;
        const message =
          body?.error?.message ??
          `OpenRouter request failed with HTTP ${response.status}`;
        throw new OpenRouterError(status, message);
      }

      const message = body?.choices?.[0]?.message;
      const text = message?.content ?? "";
      if (!text.trim()) {
        // Empty content (reasoning consumed the budget, model
        // overloaded): 503 so the chain treats it as retryable
        // overload, not invalid output. Reasoning text is NOT content.
        // Include sanitized diagnostics (no content/reasoning dump)
        // so live empties are debuggable from the error alone.
        const reasoningLen = message?.reasoning?.length ?? 0;
        const reasoningContentLen = message?.reasoning_content?.length ?? 0;
        const diag = [
          `http=${response.status}`,
          `model=${body?.model?.trim() || model}`,
          `finish_reason=${body?.choices?.[0]?.finish_reason ?? "none"}`,
          `choices=${body?.choices?.length ?? 0}`,
          `prompt_tokens=${body?.usage?.prompt_tokens ?? "?"}`,
          `completion_tokens=${body?.usage?.completion_tokens ?? "?"}`,
          `reasoning=${reasoningLen > 0 ? `${reasoningLen} chars` : "absent"}`,
          `reasoning_content=${reasoningContentLen > 0 ? `${reasoningContentLen} chars` : "absent"}`,
        ].join(", ");
        throw new OpenRouterError(
          503,
          `OpenRouter returned an empty response (${diag})`,
        );
      }
      const result: GeminiCallResult = {
        text,
        usage: {
          // Record the actual model OpenRouter used, when reported.
          model: body?.model?.trim() || model,
          inputTokens: body?.usage?.prompt_tokens ?? null,
          outputTokens: body?.usage?.completion_tokens ?? null,
        },
      };
      return result;
    },
  };
}

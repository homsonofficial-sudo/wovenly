import type { GeminiCallResult, GeminiClient } from "./gemini";

/**
 * Server-only OpenRouter client — third fallback in the AI chain.
 *
 * OPENROUTER_API_KEY is read from env by the caller and passed in here;
 * it is never sent to the browser, logged, or included in errors.
 * Default model "openrouter/free" is OpenRouter's free-models router,
 * which picks an available `:free` model per request.
 */

export function openRouterModel(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.OPENROUTER_MODEL?.trim() || "openrouter/free";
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
    async generate({ model, systemInstruction, prompt, maxOutputTokens, format, signal }) {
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
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: prompt },
            ],
            // Cap output tokens: free models often reject or return
            // empty on very large max_tokens (generation asks 32768).
            max_tokens: Math.min(maxOutputTokens, 16_000),
            temperature: 0.7,
            // Keep reasoning tokens from eating the output budget on
            // reasoning-capable free models; harmless if unsupported.
            reasoning: { exclude: true },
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
        throw new OpenRouterError(
          503,
          "OpenRouter returned an empty response" +
            (body?.choices?.[0]?.finish_reason
              ? ` (finish_reason: ${body.choices[0].finish_reason})`
              : ""),
        );
      }
      const result: GeminiCallResult = {
        text,
        usage: {
          // Record the actual model the free router picked, when reported.
          model: body?.model?.trim() || model,
          inputTokens: body?.usage?.prompt_tokens ?? null,
          outputTokens: body?.usage?.completion_tokens ?? null,
        },
      };
      return result;
    },
  };
}

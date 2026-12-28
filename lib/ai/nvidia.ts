import type { GeminiCallResult, GeminiClient } from "./gemini";

/**
 * Server-only NVIDIA NIM client — third fallback in the AI chain,
 * before OpenRouter.
 *
 * NVIDIA_API_KEY is read from env by the caller and passed in here;
 * it is never sent to the browser, logged, or included in errors.
 * NVIDIA's hosted NIM endpoints (integrate.api.nvidia.com/v1) are
 * OpenAI-compatible and free for Developer Program members (phone
 * verification, no card), with a published ceiling around
 * 40 requests/minute and up to 10,000 requests/day per account
 * (varies by model, throttling possible) — far more headroom than
 * the Gemini/OpenRouter free tiers, which is why this step sits
 * ahead of OpenRouter. Default model is Nemotron 3.5 Lightning
 * (fast); NVIDIA_MODEL can point at a bigger free Nemotron, e.g.
 * nvidia/nemotron-3-ultra-550b-a55b for quality over speed.
 */

export const NVIDIA_DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";

export function nvidiaModel(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.NVIDIA_MODEL?.trim() || NVIDIA_DEFAULT_MODEL;
}

export function isNvidiaConfigured(
  env: Record<string, string | undefined> = process.env,
): boolean {
  return Boolean(env.NVIDIA_API_KEY?.trim());
}

interface NvidiaResponse {
  model?: string;
  choices?: Array<{
    message?: {
      content?: string | null;
      // Reasoning variants may return thinking here instead of
      // content. Never used as content — only noted when empty.
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { code?: number | string; message?: string } | string;
}

/** Error carrying HTTP status so the chain's quota/overload mapping works. */
export class NvidiaError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "NvidiaError";
    this.status = status;
  }
}

type FetchFn = typeof fetch;

export function createNvidiaClient(
  apiKey: string,
  fetchFn: FetchFn = fetch,
): GeminiClient {
  return {
    async generate({ model, systemInstruction, prompt, maxOutputTokens, format, signal }) {
      const post = (withJsonMode: boolean) =>
        fetchFn("https://integrate.api.nvidia.com/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            model,
            messages: [
              { role: "system", content: systemInstruction },
              { role: "user", content: prompt },
            ],
            // Cap output tokens like the OpenRouter step: generation
            // asks 32768, free endpoints often reject or return empty
            // on very large max_tokens.
            max_tokens: Math.min(maxOutputTokens, 8_000),
            temperature: 0.7,
            // Nemotron 3.5 is a reasoning model: with thinking on it
            // timed out at 25s on a code edit live (2026-12-28).
            // Disable thinking for code emission speed; output is
            // validated/repaired by the chain either way.
            chat_template_kwargs: { enable_thinking: false },
            // JSON mode only for planning; generation is plain text
            // in a delimiter file format. NIM supports json_object
            // on many models but not all — a 400 on the JSON-mode
            // request retries once without it (prompt already
            // demands JSON, and output is validated either way).
            ...(withJsonMode
              ? { response_format: { type: "json_object" } }
              : {}),
          }),
          signal,
        });

      let response = await post(format === "json");
      if (format === "json" && response.status === 400) {
        response = await post(false);
      }

      let body: NvidiaResponse | null = null;
      try {
        body = (await response.json()) as NvidiaResponse;
      } catch {
        body = null;
      }

      if (!response.ok || body?.error) {
        const errObj =
          body?.error && typeof body.error === "object" ? body.error : null;
        const status =
          typeof errObj?.code === "number" ? errObj.code : response.status;
        const message =
          errObj?.message ??
          (typeof body?.error === "string" ? body.error : null) ??
          `NVIDIA NIM request failed with HTTP ${response.status}`;
        throw new NvidiaError(status, message);
      }

      const message = body?.choices?.[0]?.message;
      const text = message?.content ?? "";
      if (!text.trim()) {
        // Empty content (reasoning consumed the budget, endpoint
        // overloaded): 503 so the chain treats it as retryable
        // overload, not invalid output. Reasoning text is NOT
        // content. Sanitized diagnostics (no content dump) so live
        // empties are debuggable from the error alone.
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
        throw new NvidiaError(
          503,
          `NVIDIA NIM returned an empty response (${diag})`,
        );
      }
      const result: GeminiCallResult = {
        text,
        usage: {
          model: body?.model?.trim() || model,
          inputTokens: body?.usage?.prompt_tokens ?? null,
          outputTokens: body?.usage?.completion_tokens ?? null,
        },
      };
      return result;
    },
  };
}

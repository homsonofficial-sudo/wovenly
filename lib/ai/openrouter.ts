import type { GeminiCallResult, GeminiClient } from "./gemini";

/**
 * Server-only OpenRouter client — one free model:
 * nvidia/nemotron-3.5-super-vl:free (NVIDIA Nemotron 3.5 Super VL,
 * hosted by NVIDIA via OpenRouter; ~54 tok/s, 98% uptime on the
 * OpenRouter providers page, 2026-12-28). Third step in Auto mode
 * (short slot) and a strict picker choice (long attempt).
 *
 * OPENROUTER_API_KEY is read from env by the caller and passed in
 * here; it is never sent to the browser, logged, or included in
 * errors. OPENROUTER_MODEL can override the model without a code
 * change (free roster rotates). No provider-side `models` fallback
 * array: exactly one model is ever requested, so strict choice and
 * Auto diagnostics stay honest.
 *
 * Requests STREAM (stream: true): slow free endpoints answer
 * incrementally, and streaming lets the chain see partial output
 * (contentChars in abort diagnostics) instead of a silent timeout.
 * We accumulate delta.content only; reasoning is ignored.
 */

export const OPENROUTER_DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl:free";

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

interface OpenRouterChunk {
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string | null;
      // Reasoning variants stream thinking here. Never used as
      // content — only its length is noted when content is empty.
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    // Non-streaming shape, handled defensively if stream is ignored.
    message?: {
      content?: string | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    finish_reason?: string | null;
  }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  error?: { code?: number | string; message?: string } | string;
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

/** Remove inline <think>...</think> reasoning blocks some models emit in content. */
export function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trimStart();
}

function errorFromBody(
  body: OpenRouterChunk | null,
  httpStatus: number,
): OpenRouterError {
  const errObj =
    body?.error && typeof body.error === "object" ? body.error : null;
  const status = typeof errObj?.code === "number" ? errObj.code : httpStatus;
  const message =
    errObj?.message ??
    (typeof body?.error === "string" ? body.error : null) ??
    `OpenRouter request failed with HTTP ${httpStatus}`;
  return new OpenRouterError(status, message);
}

export function createOpenRouterClient(
  apiKey: string,
  fetchFn: FetchFn = fetch,
): GeminiClient {
  return {
    async generate({ model, systemInstruction, prompt, maxOutputTokens, format, signal, onChunk }) {
      const post = (withExtras: boolean) =>
        fetchFn("https://openrouter.ai/api/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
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
            max_tokens: Math.min(maxOutputTokens, 8_000),
            temperature: 0.7,
            stream: true,
            ...(withExtras
              ? {
                  stream_options: { include_usage: true },
                  reasoning: { effort: "minimal", exclude: true },
                  // JSON mode only for planning; generation is plain
                  // text in a delimiter file format — forcing
                  // json_object there breaks multi-file code output.
                  ...(format === "json"
                    ? { response_format: { type: "json_object" } }
                    : {}),
                }
              : {}),
          }),
          signal,
        });

      let response = await post(true);
      if (response.status === 400 || response.status === 422) {
        // Some models reject stream_options / response_format.
        // Retry once bare (the prompt already demands the format,
        // and output is validated either way). Drain the first
        // body so the connection can be reused.
        await response.body?.cancel().catch(() => undefined);
        response = await post(false);
      }

      if (!response.ok) {
        let body: OpenRouterChunk | null = null;
        try {
          body = (await response.json()) as OpenRouterChunk;
        } catch {
          body = null;
        }
        throw errorFromBody(body, response.status);
      }

      // Parse the SSE stream: "data: {json}" lines terminated by
      // "data: [DONE]". Reads may split lines/chunks anywhere, so
      // buffer partial lines across reads. AbortSignal errors from
      // the reader propagate with their name intact (chain maps
      // them to timeout) plus how much content had arrived.
      let text = "";
      let reasoningChars = 0;
      let finishReason: string | null = null;
      let responseModel = "";
      let promptTokens: number | null = null;
      let completionTokens: number | null = null;
      let chunkCount = 0;

      const handleChunk = (chunk: OpenRouterChunk) => {
        if (chunk.error) throw errorFromBody(chunk, 503);
        chunkCount++;
        if (chunk.model?.trim()) responseModel = chunk.model.trim();
        if (chunk.usage) {
          promptTokens = chunk.usage.prompt_tokens ?? promptTokens;
          completionTokens =
            chunk.usage.completion_tokens ?? completionTokens;
        }
        const choice = chunk.choices?.[0];
        if (!choice) return;
        if (choice.finish_reason) finishReason = choice.finish_reason;
        const delta = choice.delta ?? choice.message;
        if (delta?.content) { text += delta.content; onChunk?.(delta.content); }
        reasoningChars +=
          (delta?.reasoning?.length ?? 0) +
          (delta?.reasoning_content?.length ?? 0);
      };

      const handleLine = (line: string) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith(":")) return;
        const payload = trimmed.startsWith("data:")
          ? trimmed.slice(5).trim()
          : trimmed;
        if (!payload || payload === "[DONE]") return;
        let chunk: OpenRouterChunk;
        try {
          chunk = JSON.parse(payload) as OpenRouterChunk;
        } catch {
          return; // keep-alive / non-JSON noise; content is validated later
        }
        handleChunk(chunk);
      };

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        // Stream was ignored and a plain JSON body returned.
        handleChunk((await response.json()) as OpenRouterChunk);
      } else if (response.body) {
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            let newline = buffer.indexOf("\n");
            while (newline >= 0) {
              handleLine(buffer.slice(0, newline));
              buffer = buffer.slice(newline + 1);
              newline = buffer.indexOf("\n");
            }
          }
        } catch (error) {
          if (error instanceof OpenRouterError) throw error;
          const name = (error as { name?: string })?.name ?? "Error";
          throw Object.assign(
            new Error(
              `OpenRouter stream aborted (contentChars=${text.length}, reasoningChars=${reasoningChars}, chunks=${chunkCount})`,
            ),
            { name },
          );
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
      } else {
        // No readable stream (shouldn't happen with fetch): read the
        // whole body as SSE/JSON text.
        const raw = await response.text();
        for (const line of raw.split("\n")) handleLine(line);
      }

      const rawContentChars = text.length;
      text = stripThinkBlocks(text);
      if (!text.trim()) {
        // Empty content (reasoning consumed the budget, free model
        // overloaded/quota-drained): 503 so the chain treats it as
        // retryable overload, not invalid output. Reasoning text is
        // NOT content. Sanitized diagnostics (no content dump) so
        // live empties are debuggable from the error alone.
        const diag = [
          `http=${response.status}`,
          `model=${responseModel || model}`,
          `finish_reason=${finishReason ?? "none"}`,
          `chunks=${chunkCount}`,
          `prompt_tokens=${promptTokens ?? "?"}`,
          `completion_tokens=${completionTokens ?? "?"}`,
          `contentChars=${rawContentChars}`,
          `reasoningChars=${reasoningChars}`,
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
          model: responseModel || model,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
        },
      };
      return result;
    },
  };
}

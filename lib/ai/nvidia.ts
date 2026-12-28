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
 *
 * Requests STREAM (stream: true) like NVIDIA's official sample:
 * non-streaming calls timed out live at 18-35s even for small
 * plans (2026-12-28), while the playground (streaming) answered.
 * We accumulate delta.content only; reasoning is ignored.
 */

export const NVIDIA_DEFAULT_MODEL = "nvidia/nemotron-3.5-lightning-30b-a3b";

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

interface NvidiaChunk {
  model?: string;
  choices?: Array<{
    delta?: {
      content?: string | null;
      // Reasoning variants stream thinking here. Never used as
      // content — only its length is noted when content is empty.
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
    // Non-streaming shape, handled defensively if NIM ignores stream.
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
export class NvidiaError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "NvidiaError";
    this.status = status;
  }
}

type FetchFn = typeof fetch;

/**
 * Remove inline <think>...</think> reasoning blocks some models emit
 * in content, plus orphan closing tags or unclosed trailing <think>
 * blocks from truncated streams.
 */
export function stripThinkBlocks(text: string): string {
  let cleaned = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const orphanClose = cleaned.search(/<\/think>/i);
  if (orphanClose >= 0) {
    cleaned = cleaned.slice(cleaned.toLowerCase().lastIndexOf("</think>") + 8);
  }
  const unclosedOpen = cleaned.search(/<think>/i);
  if (unclosedOpen >= 0) {
    cleaned = cleaned.slice(0, unclosedOpen);
  }
  return cleaned.trimStart();
}

function errorFromBody(body: NvidiaChunk | null, httpStatus: number): NvidiaError {
  const errObj =
    body?.error && typeof body.error === "object" ? body.error : null;
  const status =
    typeof errObj?.code === "number" ? errObj.code : httpStatus;
  const message =
    errObj?.message ??
    (typeof body?.error === "string" ? body.error : null) ??
    `NVIDIA NIM request failed with HTTP ${httpStatus}`;
  return new NvidiaError(status, message);
}

export function createNvidiaClient(
  apiKey: string,
  fetchFn: FetchFn = fetch,
): GeminiClient {
  return {
    async generate({ model, systemInstruction, prompt, format, signal }) {
      const post = (withExtras: boolean) =>
        fetchFn("https://integrate.api.nvidia.com/v1/chat/completions", {
          method: "POST",
          headers: {
            Authorization: `Bearer ${apiKey}`,
            "Content-Type": "application/json",
            Accept: "text/event-stream",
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
            max_tokens: 16_384,
            temperature: 0.7,
            top_p: 0.95,
            stream: true,
            ...(withExtras
              ? {
                  stream_options: { include_usage: true },
                  // Cap reasoning tokens: unbounded thinking at ~16 tok/s
                  // on the free endpoint timed out live (2026-12-28).
                  // Keep these top-level in the raw HTTP body
                  // (extra_body is SDK-only).
                  chat_template_kwargs: { enable_thinking: true },
                  reasoning_budget: 512,
                  // JSON mode only for planning; generation is plain
                  // text in a delimiter file format. NIM supports
                  // json_object on many models but not all.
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
        // Some models reject stream_options / chat_template_kwargs /
        // reasoning_budget /
        // response_format. Retry once bare (prompt already demands
        // the format, and output is validated either way). Drain the
        // first body so the connection can be reused.
        await response.body?.cancel().catch(() => undefined);
        response = await post(false);
      }

      if (!response.ok) {
        let body: NvidiaChunk | null = null;
        try {
          body = (await response.json()) as NvidiaChunk;
        } catch {
          body = null;
        }
        throw errorFromBody(body, response.status);
      }

      // Parse the SSE stream: "data: {json}" lines terminated by
      // "data: [DONE]". Reads may split lines/chunks anywhere, so
      // buffer partial lines across reads. AbortSignal errors from
      // the reader propagate as-is (chain maps them to timeout).
      let text = "";
      let reasoningChars = 0;
      let finishReason: string | null = null;
      let responseModel = "";
      let promptTokens: number | null = null;
      let completionTokens: number | null = null;
      let chunkCount = 0;

      const handleChunk = (chunk: NvidiaChunk) => {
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
        if (delta?.content) text += delta.content;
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
        let chunk: NvidiaChunk;
        try {
          chunk = JSON.parse(payload) as NvidiaChunk;
        } catch {
          return; // keep-alive / non-JSON noise; content is validated later
        }
        handleChunk(chunk);
      };

      const contentType = response.headers.get("content-type") ?? "";
      if (contentType.includes("application/json")) {
        // NIM ignored stream:true and returned a plain JSON body.
        handleChunk((await response.json()) as NvidiaChunk);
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
          if (error instanceof NvidiaError) throw error;
          // Preserve AbortError name (chain maps it to timeout) but
          // record how much actually arrived before the abort.
          const name = (error as { name?: string })?.name ?? "Error";
          throw Object.assign(
            new Error(
              `NVIDIA NIM stream aborted (contentChars=${text.length}, reasoningChars=${reasoningChars}, chunks=${chunkCount})`,
            ),
            { name },
          );
        }
        buffer += decoder.decode();
        if (buffer.trim()) handleLine(buffer);
      } else {
        // No readable stream (shouldn't happen with fetch): fall back
        // to reading the whole body as SSE/JSON text.
        const raw = await response.text();
        for (const line of raw.split("\n")) handleLine(line);
      }

      const rawContentChars = text.length;
      text = stripThinkBlocks(text);
      if (!text.trim()) {
        // Empty content (reasoning consumed the budget, endpoint
        // overloaded): 503 so the chain treats it as retryable
        // overload, not invalid output. Reasoning text is NOT
        // content. Sanitized diagnostics (no content dump) so live
        // empties are debuggable from the error alone.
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
        throw new NvidiaError(
          503,
          `NVIDIA NIM returned an empty response (${diag})`,
        );
      }
      if (finishReason !== "stop") {
        // Log non-stop completions (e.g. length/none) server-side so
        // truncated JSON or missing [DONE] is diagnosable if
        // validation subsequently rejects this response.
        console.warn(
          `[wovenly-ai] nvidia stream incomplete model=${responseModel || model} ` +
            `finish_reason=${finishReason ?? "none"} chunks=${chunkCount} ` +
            `prompt_tokens=${promptTokens ?? "?"} completion_tokens=${completionTokens ?? "?"} ` +
            `contentChars=${rawContentChars} strippedChars=${text.length} reasoningChars=${reasoningChars}`,
        );
      }
      const result: GeminiCallResult = {
        text,
        usage: {
          model: responseModel || model,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
        },
      };
      return result;
    },
  };
}

import type { AiFormat, GeminiCallResult, GeminiClient } from "./gemini";
import {
  NVIDIA_MODEL_ID_BY_CHOICE,
  type NvidiaChoiceId,
} from "./models";

/**
 * Server-only NVIDIA NIM client — direct to NVIDIA's official
 * hosted endpoint, free models from build.nvidia.com: GLM 5.3
 * Flash, MiniMax M3.1 Flash, Laguna XS 2.1, Kimi K3.1 Pro and
 * Nemotron 3.5 Super VL. Nemotron is the third step in Auto mode
 * (short slot); every NVIDIA model is also a strict picker choice
 * (long attempt, file-by-file streaming generation). The client
 * takes the per-choice model id from the chain step, so one
 * NVIDIA_API_KEY serves all of them.
 *
 * NVIDIA_API_KEY is read from env by the caller and passed in
 * here; it is never sent to the browser, logged, or included in
 * errors. NVIDIA_MODEL can override the Nemotron model without a
 * code change. Exactly one model is ever requested per call, so
 * strict choice and Auto diagnostics stay honest.
 *
 * Requests STREAM (stream: true) per NVIDIA's official sample:
 * slow free endpoints answer incrementally, streaming lets the
 * chain see partial output (contentChars in abort diagnostics)
 * instead of a silent timeout, and onChunk forwards tokens to
 * the browser live during file-by-file generation. We accumulate
 * delta.content only; reasoning_content is ignored. Thinking is
 * ON with a small reasoning_budget: thinking-off returned empty
 * content on this model family, uncapped thinking ate the whole
 * time budget (both observed live 2026-12-28).
 */

export const NVIDIA_DEFAULT_MODEL = "nvidia/nemotron-3.5-super-vl-120b-a12b";

export function nvidiaModel(
  env: Record<string, string | undefined> = process.env,
): string {
  return env.NVIDIA_MODEL?.trim() || NVIDIA_DEFAULT_MODEL;
}

/**
 * NIM model id for a picker choice. Nemotron keeps its
 * NVIDIA_MODEL env override; the other choices always use their
 * catalog id so a stale override can never silently swap them.
 */
export function nvidiaModelForChoice(
  choice: NvidiaChoiceId,
  env: Record<string, string | undefined> = process.env,
): string {
  if (choice === "nemotron-super") return nvidiaModel(env);
  return NVIDIA_MODEL_ID_BY_CHOICE[choice];
}

/**
 * Optional request extras per model. GLM/Kimi get NO reasoning
 * extras at all (bare): reasoning_effort/reasoning_budget/
 * enable_thinking coincided with zero-token hangs live
 * (2026-12-28) — the endpoint accepted the request and sent
 * nothing until the 60s Vercel kill. Nemotron keeps thinking on
 * with a small reasoning_budget (thinking-off returned empty
 * content, uncapped thinking timed out — observed live
 * 2026-12-28). Any model rejecting these extras gets one bare
 * retry (see client), so unsupported fields can never hard-fail
 * a request.
 */
export function nvidiaRequestExtras(
  model: string,
  format: AiFormat,
): Record<string, unknown> {
  const bareReasoning =
    model.startsWith("z-ai/glm-") || model.startsWith("moonshotai/kimi-");
  return {
    stream_options: { include_usage: true },
    ...(bareReasoning
      ? {}
      : {
          chat_template_kwargs: { enable_thinking: true },
          ...(model.startsWith("nvidia/nemotron-")
            ? { reasoning_budget: 512 }
            : {}),
        }),
    // JSON mode only for planning; generation is plain text in a
    // delimiter file format — forcing json_object there breaks
    // multi-file code output.
    ...(format === "json" ? { response_format: { type: "json_object" } } : {}),
  };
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
export class NvidiaError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "NvidiaError";
    this.status = status;
  }
}

type FetchFn = typeof fetch;

/** Remove inline <think>...</think> reasoning blocks some models emit in content. */
export function stripThinkBlocks(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trimStart();
}

function errorFromBody(
  body: NvidiaChunk | null,
  httpStatus: number,
): NvidiaError {
  const errObj =
    body?.error && typeof body.error === "object" ? body.error : null;
  const status = typeof errObj?.code === "number" ? errObj.code : httpStatus;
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
    async generate({ model, systemInstruction, prompt, maxOutputTokens, format, signal, onChunk }) {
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
            // Cap output tokens: free models often reject or return
            // empty on very large max_tokens (generation asks 32768).
            max_tokens: Math.min(maxOutputTokens, 8_000),
            temperature: 0.7,
            top_p: 0.95,
            stream: true,
            ...(withExtras ? nvidiaRequestExtras(model, format) : {}),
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
      // the reader propagate with their name intact (chain maps
      // them to timeout) plus how much content had arrived.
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
        // Stream was ignored and a plain JSON body returned.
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
        throw new NvidiaError(
          503,
          `NVIDIA NIM returned an empty response (${diag})`,
        );
      }
      const result: GeminiCallResult = {
        text,
        usage: {
          // Record the actual model NVIDIA used, when reported.
          model: responseModel || model,
          inputTokens: promptTokens,
          outputTokens: completionTokens,
        },
      };
      return result;
    },
  };
}

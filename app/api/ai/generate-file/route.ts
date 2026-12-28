import { generateText, AiError } from "@/lib/ai/gemini";
import {
  appendContinuation,
  continuationPrompt,
  sequenceFile,
  singleFileSystemPrompt,
  singleFileUserPrompt,
  SSE_HEARTBEAT_COMMENT,
  SSE_HEARTBEAT_MS,
} from "@/lib/ai/file-sequence";
import {
  extractSingleFileContent,
  generateFileBodySchema,
  isSalvageablePartial,
  specificFileError,
  validateContinuedFile,
  validateSingleFile,
} from "@/lib/ai/single-file";
import {
  aiErrorResponse,
  parseAiBody,
  recordUsage,
  requireAiContext,
} from "@/lib/ai/service";
import { parseStoredPlan } from "@/lib/validations/plan";
import {
  storeCompletedFile,
  storePartialFile,
} from "@/lib/ai/generation-store";

export const maxDuration = 60;

/**
 * Route time budget: first attempt capped at 35s so a truncated
 * file still leaves room for ONE continuation salvage request in
 * the same route; continuation needs at least ~12s to be worth
 * starting, and everything must land by ~55s (60s route limit).
 */
const FIRST_ATTEMPT_CAP_MS = 35_000;
const ROUTE_DEADLINE_MS = 55_000;
const CONTINUATION_MIN_REMAINING_MS = 12_000;

/**
 * POST /api/ai/generate-file — generate ONE file, streaming tokens
 * to the browser as SSE so the user watches code arrive live.
 * File-by-file keeps each request far under the 60s route limit
 * even on slow free models (Nemotron Super ~54 tok/s). Strict
 * model choice is honored by the shared chain; Auto falls back
 * per file, and a "reset" event tells the client to clear its
 * pane on a new attempt.
 *
 * Continuation salvage: when the streamed file fails validation
 * as truncated/unbalanced (or times out mid-stream) but a partial
 * over 200 chars exists, ONE continuation request asks the same
 * model to continue exactly from the cut-off point; its chunks
 * append to the pane (no reset) and partial+continuation is
 * re-validated as one file. If the route deadline does not allow
 * the continuation, the partial is returned in the error event so
 * the client keeps it and Resume sends it back as
 * continuationPartial instead of regenerating the file.
 * Mediator store: each validated file is upserted into
 * project_files immediately and recorded in generation_partials;
 * truncated partials are stored there too (never in project_files).
 * GET /api/ai/generation-state pulls this back so the client can
 * resume after a refresh. /generate-complete validates the whole
 * set, snapshots a version, and clears the mediator rows.
 */
export async function POST(request: Request) {
  const startedAt = Date.now();
  const body = await parseAiBody(request, 32_768);
  if (body === null) return aiErrorResponse(400, "Invalid request body.");
  const parsed = generateFileBodySchema.safeParse(body);
  if (!parsed.success) return aiErrorResponse(400, "Invalid request body.");

  const spec = sequenceFile(parsed.data.filePath);
  if (!spec || spec.templated) {
    return aiErrorResponse(400, "That file is not AI-generated.");
  }

  // Sequence requests come back-to-back; the anti-hammer cooldown
  // would 429 small files. Hourly guard still applies.
  const result = await requireAiContext(parsed.data.projectId, {
    skipCooldown: true,
  });
  if (!result.ok) return result.response;
  const { ctx } = result;

  const plan = parseStoredPlan(ctx.project.plan);
  if (!plan) {
    return aiErrorResponse(
      400,
      "Generate and approve a plan first, then generate the website.",
    );
  }

  const incomingPartial = parsed.data.continuationPartial?.content ?? null;
  const incomingProblem = parsed.data.continuationPartial?.problem;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (event: unknown) => {
        try {
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify(event)}\n\n`),
          );
        } catch {
          // Client disconnected; generation result is discarded.
        }
      };
      // Heartbeat comment every 10s: keeps the SSE connection
      // visibly alive while a slow model sends zero tokens, so
      // the client/proxies don't treat it as dead (and a real
      // error event can still be delivered before the 60s kill).
      const heartbeat = setInterval(() => {
        try {
          controller.enqueue(encoder.encode(SSE_HEARTBEAT_COMMENT));
        } catch {
          // Client disconnected.
        }
      }, SSE_HEARTBEAT_MS);
      let firstAttempt = true;
      // Raw text of the current attempt (reset on retry/fallback),
      // captured so a truncated stream can be salvaged.
      let attemptText = "";
      let lastProblem: string | null = null;
      const validate = (text: string) => {
        const validated = incomingPartial
          ? validateContinuedFile(spec.path, incomingPartial, text)
          : validateSingleFile(spec.path, text);
        if (!validated.ok) lastProblem = validated.problem;
        return validated;
      };
      try {
        const { data, usage, fallbackNotice } = await generateText({
          modelChoice: parsed.data.model,
          systemInstruction: singleFileSystemPrompt(spec),
          prompt: incomingPartial
            ? continuationPrompt({
                file: spec,
                partial: incomingPartial,
                problem: incomingProblem,
              })
            : singleFileUserPrompt({
                file: spec,
                name: ctx.project.name,
                description: ctx.project.description,
                prompt: (ctx.project.prompt ?? "").trim().slice(0, 4000),
                plan,
                previousFiles: parsed.data.previousFiles,
                appContent:
                  spec.path === "src/styles.css"
                    ? parsed.data.appContent
                    : undefined,
              }),
          validate,
          repairHint: incomingPartial
            ? `Output ONLY the remaining code continuing ${spec.path} from the cut-off point. No repetition, no fences, no commentary.`
            : `Respond again with ONLY the raw content of ${spec.path}, under ${spec.maxChars.toLocaleString("en-US")} characters. No fences, no commentary, no markers.`,
          maxOutputTokens: spec.maxOutputTokens,
          // Reserve route time for a continuation salvage; a
          // resume-continuation request gets the full leash.
          attemptTimeoutCapMs: incomingPartial
            ? undefined
            : FIRST_ATTEMPT_CAP_MS,
          onAttemptStart: () => {
            if (!firstAttempt) send({ type: "reset" });
            firstAttempt = false;
            attemptText = "";
          },
          onChunk: (text) => {
            attemptText += text;
            send({ type: "chunk", text });
          },
        });
        await recordUsage(ctx, "generate", usage, true);
        await storeCompletedFile(ctx, data);
        send({
          type: "done",
          file: data,
          model: usage.model,
          fallbackNotice,
        });
      } catch (error) {
        // Partial assembled so far: incoming partial + whatever
        // this attempt streamed (continuation or fresh file).
        let partial = incomingPartial
          ? attemptText.trim()
            ? appendContinuation(incomingPartial, attemptText)
            : incomingPartial
          : extractSingleFileContent(attemptText);
        let problem =
          lastProblem ??
          (error instanceof AiError && error.kind === "timeout"
            ? `${spec.path} looks truncated (timed out mid-stream)`
            : null);
        const salvageable =
          problem !== null && isSalvageablePartial(problem, partial);
        const remainingMs = ROUTE_DEADLINE_MS - (Date.now() - startedAt);

        // ONE continuation salvage in this route when the deadline
        // allows. Chunks append to the pane — no reset event.
        if (
          salvageable &&
          !incomingPartial &&
          remainingMs > CONTINUATION_MIN_REMAINING_MS
        ) {
          let continuationText = "";
          let continuationProblem: string | null = null;
          try {
            const salvaged = await generateText({
              modelChoice: parsed.data.model,
              systemInstruction: singleFileSystemPrompt(spec),
              prompt: continuationPrompt({
                file: spec,
                partial,
                problem: problem ?? undefined,
              }),
              validate: (text) => {
                const validated = validateContinuedFile(
                  spec.path,
                  partial,
                  text,
                );
                if (!validated.ok) continuationProblem = validated.problem;
                return validated;
              },
              repairHint: `Output ONLY the remaining code continuing ${spec.path} from the cut-off point. No repetition, no fences, no commentary.`,
              maxOutputTokens: spec.maxOutputTokens,
              timeoutMs: Math.min(40_000, remainingMs - 3_000),
              maxAttempts: 1,
              onAttemptStart: () => {
                // Append, never reset: the pane keeps the partial.
              },
              onChunk: (text) => {
                continuationText += text;
                send({ type: "chunk", text });
              },
            });
            await recordUsage(ctx, "generate", salvaged.usage, true);
            await storeCompletedFile(ctx, salvaged.data);
            send({
              type: "done",
              file: salvaged.data,
              model: salvaged.usage.model,
              fallbackNotice: salvaged.fallbackNotice,
            });
            return;
          } catch (continuationError) {
            // Keep the longer partial for resume-continuation.
            if (continuationText.trim()) {
              partial = appendContinuation(partial, continuationText);
            }
            problem = continuationProblem ?? problem;
            await recordUsage(
              ctx,
              "generate",
              continuationError instanceof AiError &&
                continuationError.model
                ? {
                    model: continuationError.model,
                    inputTokens: null,
                    outputTokens: null,
                  }
                : error instanceof AiError && error.model
                  ? { model: error.model, inputTokens: null, outputTokens: null }
                  : null,
              false,
            );
            await storePartialFile(ctx, {
              path: spec.path,
              content: partial,
              problem: problem ?? "truncated",
            });
            send({
              type: "error",
              error: `${specificFileError(spec.path, problem ?? "truncated")} — resume to continue from the partial file.`,
              partial: { path: spec.path, content: partial, problem },
              kind: error instanceof AiError ? error.kind : undefined,
            });
            return;
          }
        }

        await recordUsage(
          ctx,
          "generate",
          error instanceof AiError && error.model
            ? { model: error.model, inputTokens: null, outputTokens: null }
            : null,
          false,
        );
        if (salvageable && problem) {
          // Deadline did not allow an in-route continuation (or this
          // was already a resume): hand the partial back so Resume
          // continues it in a fresh request.
          await storePartialFile(ctx, {
            path: spec.path,
            content: partial,
            problem,
          });
          send({
            type: "error",
            error: `${specificFileError(spec.path, problem)} — resume to continue from the partial file.`,
            partial: { path: spec.path, content: partial, problem },
            kind: error instanceof AiError ? error.kind : undefined,
          });
        } else if (
          error instanceof AiError &&
          error.kind === "invalid_output" &&
          lastProblem
        ) {
          send({
            type: "error",
            error: `${specificFileError(spec.path, lastProblem)}. Pick Auto or another model, or try again.`,
            kind: error.kind,
          });
        } else {
          send({
            type: "error",
            error:
              error instanceof AiError
                ? error.message
                : "Generation failed. Please try again.",
            kind: error instanceof AiError ? error.kind : undefined,
          });
        }
      } finally {
        clearInterval(heartbeat);
        try {
          controller.close();
        } catch {
          // already closed by disconnect
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}

import { generateText, AiError } from "@/lib/ai/gemini";
import {
  sequenceFile,
  singleFileSystemPrompt,
  singleFileUserPrompt,
} from "@/lib/ai/file-sequence";
import { generateFileBodySchema, validateSingleFile } from "@/lib/ai/single-file";
import {
  aiErrorResponse,
  parseAiBody,
  recordUsage,
  requireAiContext,
} from "@/lib/ai/service";
import { parseStoredPlan } from "@/lib/validations/plan";

export const maxDuration = 60;

/**
 * POST /api/ai/generate-file — generate ONE file, streaming tokens
 * to the browser as SSE so the user watches code arrive live.
 * File-by-file keeps each request far under the 60s route limit
 * even on slow free models (Nemotron Super ~54 tok/s): the largest
 * file (App.tsx, ~6k chars) streams in ~30s. Strict model choice
 * is honored by the shared chain; Auto falls back per file, and a
 * "reset" event tells the client to clear its pane on a new attempt.
 * Completed files live in client state until /generate-complete
 * validates and persists the whole set.
 */
export async function POST(request: Request) {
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
      let firstAttempt = true;
      try {
        const { data, usage, fallbackNotice } = await generateText({
          modelChoice: parsed.data.model,
          systemInstruction: singleFileSystemPrompt(spec),
          prompt: singleFileUserPrompt({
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
          validate: (text) => validateSingleFile(spec.path, text),
          repairHint: `Respond again with ONLY the raw content of ${spec.path}, under ${spec.maxChars.toLocaleString("en-US")} characters. No fences, no commentary, no markers.`,
          maxOutputTokens: spec.maxOutputTokens,
          onAttemptStart: () => {
            if (!firstAttempt) send({ type: "reset" });
            firstAttempt = false;
          },
          onChunk: (text) => send({ type: "chunk", text }),
        });
        await recordUsage(ctx, "generate", usage, true);
        send({
          type: "done",
          file: data,
          model: usage.model,
          fallbackNotice,
        });
      } catch (error) {
        await recordUsage(
          ctx,
          "generate",
          error instanceof AiError && error.model
            ? { model: error.model, inputTokens: null, outputTokens: null }
            : null,
          false,
        );
        send({
          type: "error",
          error:
            error instanceof AiError
              ? error.message
              : "Generation failed. Please try again.",
        });
      } finally {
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

import { NextResponse } from "next/server";
import { persistGeneratedFiles } from "@/lib/ai/persist-generated";
import {
  generateCompleteBodySchema,
  validateCompleteFiles,
} from "@/lib/ai/single-file";
import {
  aiErrorResponse,
  parseAiBody,
  requireAiContext,
} from "@/lib/ai/service";
import { parseStoredPlan } from "@/lib/validations/plan";

export const maxDuration = 60;

/**
 * POST /api/ai/generate-complete — final step of file-by-file
 * generation. The client assembled the files from streamed
 * /generate-file responses; here the whole set is re-validated with
 * the exact single-shot schema (paths, caps, required files,
 * duplicates), package.json is sanitised, and files + version are
 * persisted. Client-supplied content is never trusted.
 */
export async function POST(request: Request) {
  // File set is ~10-16k chars; 128k cap leaves headroom, still bounded.
  const body = await parseAiBody(request, 131_072);
  if (body === null) return aiErrorResponse(400, "Invalid request body.");
  const parsed = generateCompleteBodySchema.safeParse(body);
  if (!parsed.success) return aiErrorResponse(400, "Invalid request body.");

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

  const validated = validateCompleteFiles({
    summary: parsed.data.summary,
    files: parsed.data.files,
    siteName: plan.siteName,
  });
  if (!validated.ok) {
    return aiErrorResponse(
      400,
      `The generated files didn't validate (${validated.problem}). Please regenerate.`,
    );
  }

  const persisted = await persistGeneratedFiles({
    ctx,
    summary: validated.data.summary,
    files: validated.data.files,
    usage: null, // per-file usage already recorded by /generate-file
    siteName: plan.siteName,
    // Mediator already set status=generating per completed file;
    // that sequence is the claim, so don't CAS-claim again.
    alreadyClaimed: true,
  });
  if (!persisted.ok) return aiErrorResponse(persisted.status, persisted.error);

  return NextResponse.json({
    ok: true,
    summary: validated.data.summary,
    versionNumber: persisted.versionNumber,
    usedFallback: false,
    fallbackNotice: null,
    model: parsed.data.model ?? "nemotron-super",
    requestedModel: parsed.data.model ?? "nemotron-super",
    notes: persisted.notes,
    files: persisted.files,
  });
}

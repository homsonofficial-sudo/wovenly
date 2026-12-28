import { NextResponse } from "next/server";
import {
  clearGenerationPartials,
  loadGenerationState,
} from "@/lib/ai/generation-store";
import { aiErrorResponse, requireAiContext } from "@/lib/ai/service";

/**
 * GET /api/ai/generation-state?projectId= — pull mediator-stored
 * file-by-file progress (completed files + truncated partial) so
 * the AI panel can offer Resume after a refresh/failure.
 * DELETE — clear stored progress before a fresh generation run.
 * Auth + owner-scoped via requireAiContext (404 no leak); no AI
 * call is made, so cooldown/hourly AI guards do not apply.
 */
export async function GET(request: Request) {
  const projectId = new URL(request.url).searchParams.get("projectId");
  const result = await requireAiContext(projectId, {
    skipCooldown: true,
    skipHourlyLimit: true,
  });
  if (!result.ok) return result.response;
  const state = await loadGenerationState(result.ctx);
  return NextResponse.json({ ok: true, ...state });
}

export async function DELETE(request: Request) {
  const projectId = new URL(request.url).searchParams.get("projectId");
  const result = await requireAiContext(projectId, {
    skipCooldown: true,
    skipHourlyLimit: true,
  });
  if (!result.ok) return result.response;
  await clearGenerationPartials(result.ctx);
  return NextResponse.json({ ok: true });
}

export function POST() {
  return aiErrorResponse(405, "Method not allowed.");
}

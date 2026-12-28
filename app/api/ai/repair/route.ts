import { z } from "zod";
import { repairErrorSchema } from "@/lib/ai/edit";
import { runAiEdit } from "@/lib/ai/edit-route";
import { aiErrorResponse, requireAiContext } from "@/lib/ai/service";

export const maxDuration = 60;

const bodySchema = z.object({
  projectId: z.string(),
  errorMessage: repairErrorSchema,
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return aiErrorResponse(400, "Invalid request body.");
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return aiErrorResponse(
      400,
      parsed.error.issues[0]?.message ?? "Invalid request body.",
    );
  }

  const result = await requireAiContext(parsed.data.projectId);
  if (!result.ok) return result.response;

  const errorMessage = parsed.data.errorMessage;
  return runAiEdit(result.ctx, {
    kind: "repair",
    instruction: errorMessage,
    userContent: `Fix this preview error: ${errorMessage.slice(0, 500)}`,
    versionLabel: `AI repair: ${errorMessage.slice(0, 110)}`,
  });
}

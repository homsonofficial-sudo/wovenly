import { z } from "zod";
import { editInstructionSchema } from "@/lib/ai/edit";
import { runAiEdit } from "@/lib/ai/edit-route";
import { modelChoiceSchema } from "@/lib/ai/models";
import { aiErrorResponse, parseAiBody, requireAiContext } from "@/lib/ai/service";

export const maxDuration = 60;

const bodySchema = z.object({
  projectId: z.string(),
  instruction: editInstructionSchema,
  model: modelChoiceSchema.optional(),
});

export async function POST(request: Request) {
  const body = await parseAiBody(request);
  if (body === null) return aiErrorResponse(400, "Invalid request body.");
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return aiErrorResponse(
      400,
      parsed.error.issues[0]?.message ?? "Invalid request body.",
    );
  }

  const result = await requireAiContext(parsed.data.projectId);
  if (!result.ok) return result.response;

  const instruction = parsed.data.instruction;
  return runAiEdit(result.ctx, {
    kind: "edit",
    instruction,
    userContent: instruction,
    model: parsed.data.model,
    versionLabel: `AI edit: ${instruction.slice(0, 120)}`,
  });
}

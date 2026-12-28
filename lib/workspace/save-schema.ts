import { z } from "zod";
import { generatedFileSchema, MAX_FILES } from "../ai/files";

/**
 * Validation for manual workspace edits. Reuses the generated-file
 * schema (path allowlist + size cap) so a manual edit can never
 * write outside src/ + public/ + the allowed root files.
 */
export const saveFilesSchema = z
  .array(generatedFileSchema)
  .min(1, "No changes to save.")
  .max(MAX_FILES)
  .superRefine((files, ctx) => {
    const paths = files.map((f) => f.path);
    if (new Set(paths).size !== paths.length) {
      ctx.addIssue({
        code: "custom",
        message: "duplicate file paths are not allowed",
      });
    }
  });

export type SaveFileEdit = z.infer<typeof generatedFileSchema>;

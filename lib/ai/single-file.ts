import { z } from "zod";
import {
  generatedFileSchema,
  generatedFilesSchema,
  truncationProblem,
  type GeneratedFile,
} from "./files";
import { syntaxProblem, syntaxProblemForFiles } from "./syntax-check";
import {
  appendContinuation,
  sequenceFile,
  SALVAGE_MIN_PARTIAL_CHARS,
  type CompletedFile,
} from "./file-sequence";

/**
 * Server-side validation for file-by-file generation: one streamed
 * file at a time, then the complete set at the end (same schema as
 * single-shot generation, so both paths persist identical shapes).
 */

export type SingleFileResult =
  | { ok: true; data: CompletedFile }
  | { ok: false; problem: string };

/** Strip fences / delimiter markers a model may wrap one file in. */
export function extractSingleFileContent(text: string): string {
  let content = text.replace(/\r\n?/g, "\n").trim();
  const fenced = content.match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```$/);
  if (fenced) content = fenced[1].trim();
  content = content
    .replace(/^SUMMARY:.*\n/i, "")
    .replace(/^===\s*FILE:[^=]*===\s*\n?/i, "")
    .replace(/\n===\s*END\s*===\s*$/i, "")
    .trim();
  return content;
}

export function validateSingleFile(
  path: string,
  text: string,
): SingleFileResult {
  const spec = sequenceFile(path);
  if (!spec || spec.templated) {
    return { ok: false, problem: `${path} is not an AI-generated file` };
  }
  const content = extractSingleFileContent(text);
  if (!content) return { ok: false, problem: "the response was empty" };
  // Allow modest overshoot over the prompt budget; the hard cap is
  // what keeps one request inside the route deadline on retry.
  if (content.length > spec.maxChars * 1.6) {
    return {
      ok: false,
      problem: `${path} is ${content.length} chars, over the ${spec.maxChars}-char budget — write it much more concisely`,
    };
  }
  // Truncation guard (shared with the full-set schema): streamed
  // models can stop mid-file — e.g. main.tsx ending right after
  // <React.StrictMode> — so entry files must prove completeness
  // (createRoot/.render/closed StrictMode, </html>, closing })
  // before anything is saved.
  const problem = truncationProblem(path, content);
  if (problem) return { ok: false, problem };
  // Real parse check: a complete-looking .tsx can still carry a JSX
  // syntax error the heuristics miss; reject it here (salvageable)
  // so continuation/repair regenerates instead of the preview
  // blowing up on saved broken code.
  const syntax = syntaxProblem(path, content);
  if (syntax) return { ok: false, problem: syntax };
  const parsed = generatedFileSchema.safeParse({ path, content });
  if (!parsed.success) {
    return {
      ok: false,
      problem: parsed.error.issues.map((i) => i.message).join("; "),
    };
  }
  return { ok: true, data: { path, content: parsed.data.content } };
}

/**
 * Whether a validation problem is worth salvaging by continuation:
 * the model was cut off (truncated/unbalanced/empty-ish) rather
 * than writing the wrong thing entirely.
 */
export function isSalvageableProblem(problem: string): boolean {
  return /truncated|unbalanced|does not end cleanly|response was empty|default-export|is missing|syntax error/i.test(
    problem,
  );
}

export function isSalvageablePartial(
  problem: string,
  partial: string,
): boolean {
  return (
    partial.trim().length > SALVAGE_MIN_PARTIAL_CHARS &&
    isSalvageableProblem(problem)
  );
}

/** Validate partial + continuation as one file. */
export function validateContinuedFile(
  path: string,
  partial: string,
  continuation: string,
): SingleFileResult {
  return validateSingleFile(path, appendContinuation(partial, continuation));
}

/**
 * Specific user-facing error for a failed file — never the generic
 * "returned unusable output" when we know exactly what was wrong,
 * e.g. "src/App.tsx was truncated (unbalanced braces 14/9)".
 */
export function specificFileError(path: string, problem: string): string {
  const clean = problem.split(" — ")[0].trim();
  const paren = clean.match(/\(([^)]+)\)/);
  if (/truncated|unbalanced|does not end cleanly/i.test(clean)) {
    return paren
      ? `${path} was truncated (${paren[1]})`
      : `${path} was truncated`;
  }
  if (/response was empty/i.test(clean)) {
    return `${path} came back empty`;
  }
  if (/syntax error/i.test(clean)) {
    // clean already reads "src/App.tsx has a syntax error at line N: …"
    return clean.startsWith(path) ? clean : `${path} ${clean}`;
  }
  return `${path} couldn't be used: ${clean}`;
}

export const generateFileBodySchema = z.object({
  projectId: z.string(),
  model: z.enum(["auto", "gemini-flash", "gemini-flash-lite", "nemotron-super"]).optional(),
  filePath: z.string().max(200),
  previousFiles: z
    .array(
      z.object({
        path: z.string().max(200),
        summary: z.string().max(1_000),
      }),
    )
    .max(8)
    .optional(),
  // Full App.tsx content is only needed to style it accurately.
  appContent: z.string().max(12_000).optional(),
  // Resume-continuation: truncated partial from a previous request
  // that ran out of route deadline; the model continues it instead
  // of regenerating the file.
  continuationPartial: z
    .object({
      content: z.string().min(1).max(12_000),
      problem: z.string().max(500).optional(),
    })
    .optional(),
});

export const generateCompleteBodySchema = z.object({
  projectId: z.string(),
  model: z.enum(["auto", "gemini-flash", "gemini-flash-lite", "nemotron-super"]).optional(),
  summary: z.string().trim().min(1).max(600).optional(),
  files: z
    .array(z.object({ path: z.string(), content: z.string() }))
    .min(3)
    .max(24),
});

export type CompleteValidation =
  | { ok: true; data: { summary: string; files: GeneratedFile[] } }
  | { ok: false; problem: string };

/** Validate the client-assembled file set exactly like single-shot output. */
export function validateCompleteFiles(input: {
  summary?: string;
  files: Array<{ path: string; content: string }>;
  siteName: string;
}): CompleteValidation {
  const validated = generatedFilesSchema.safeParse({
    summary: input.summary ?? `Generated website for ${input.siteName}.`,
    files: input.files,
  });
  if (validated.success) {
    const syntax = syntaxProblemForFiles(validated.data.files);
    if (syntax) return { ok: false, problem: syntax };
    return { ok: true, data: validated.data };
  }
  return {
    ok: false,
    problem: validated.error.issues
      .slice(0, 5)
      .map((i) => i.message)
      .join("; "),
  };
}

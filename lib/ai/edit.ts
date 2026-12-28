import { z } from "zod";
import {
  generatedFileSchema,
  MAX_FILES,
  MAX_TOTAL_CHARS,
  sanitizePackageJson,
  type GeneratedFile,
} from "./files";
import { parseGeneratedFiles } from "./parse-files";
import { syntaxProblemForFiles } from "./syntax-check";

/**
 * Milestone 5: AI editing + repair.
 *
 * The model receives the current files (size-budgeted) plus the user's
 * instruction and must return ONLY the files it changed or added, in
 * the same delimiter format as generation. Omitted files are kept
 * exactly as they are — there are no deletions in M5, so a model that
 * "forgets" a file can never destroy it. The merged result is
 * validated as a whole (required files, caps, dependency allowlist)
 * before anything is persisted.
 */

export const editInstructionSchema = z
  .string()
  .trim()
  .min(3, "Describe the change in a few words first.")
  .max(2000, "Keep the instruction under 2,000 characters.");

export const repairErrorSchema = z
  .string()
  .trim()
  .min(3, "No preview error was provided.")
  .max(4000);

/** Max files one edit may return; edits are targeted, not regenerations. */
export const MAX_EDIT_FILES = 8;
/** Total chars of current-file context sent to the model. */
export const EDIT_CONTEXT_BUDGET = 48_000;
/** Compact profile (slow free models): smaller context + output. */
export const COMPACT_EDIT_CONTEXT_BUDGET = 24_000;
export const COMPACT_MAX_EDIT_FILES = 3;
export const COMPACT_MAX_EDIT_CHARS = 12_000;

const editFilesSchema = z
  .object({
    summary: z.string().trim().min(1).max(600),
    files: z.array(generatedFileSchema).min(1).max(MAX_EDIT_FILES),
  })
  .superRefine((value, ctx) => {
    const paths = value.files.map((f) => f.path);
    if (new Set(paths).size !== paths.length) {
      ctx.addIssue({
        code: "custom",
        message: "duplicate file paths are not allowed",
      });
    }
  });

function formatRules(compact: boolean): string {
  return `Respond in EXACTLY this plain-text format (no JSON, no markdown fences, no commentary before or after):

SUMMARY: one line describing the change you made (max 600 chars)
===FILE: src/App.tsx===
<complete new content of that file>
===END===

Format rules (strict):
- First line is "SUMMARY: " followed by the one-line summary.
- Return ONLY files you changed or newly added. Do NOT return unchanged files — omitted files are kept exactly as they are.
- Each returned file must contain its COMPLETE new content (not a diff or snippet), starting with a line "===FILE: <path>===".
- Never put a line starting with "===FILE:" or "===END===" inside file content.
- End the response with a line "===END===" and nothing after it.
- Maximum ${compact ? COMPACT_MAX_EDIT_FILES : MAX_EDIT_FILES} files per edit.${compact ? `
- HARD SIZE BUDGET: total returned content under ${COMPACT_MAX_EDIT_CHARS.toLocaleString("en-US")} characters so the response finishes streaming in time. Change as few files as possible, write concise CSS (shared classes, grouped selectors, no comments or repetition), and do not return README.md unless the user explicitly asked for it.` : ""}

File rules (strict):
- Paths only under src/ or public/, plus index.html, package.json, README.md.
- package.json dependencies may ONLY be: react, react-dom, lucide-react.
- Plain CSS (src/styles.css). No Tailwind, no CSS frameworks, no external images or fonts from CDNs except a Google Fonts @import in CSS. Icons from lucide-react.
- TypeScript strict-safe: type props, no implicit any, no unused imports.
- Preserve everything the user did not ask to change: copy, sections, colors, layout and behaviour of untouched parts stay identical.`;
}

/**
 * Edit/repair system prompt. Compact profile (slow free models):
 * fewer changed files, ~12k-char output budget, concise CSS — the
 * changed-files-only rule is unchanged either way.
 */
export function editSystemPrompt(input: {
  mode: "edit" | "repair";
  compact?: boolean;
}): string {
  const compact = input.compact ?? false;
  if (input.mode === "repair") {
    return `You are Wovenly's website repair assistant. The user's generated website shows an error in its live preview. Find the cause in the files provided and fix it with the smallest possible change.

${formatRules(compact)}

Repair rules:
- Fix only what causes the error. Do not restyle, rename, or rewrite working parts.
- Common causes: a missing or wrong import, an undefined component/variable, a JSX syntax error, a CSS class mismatch, or a lucide-react icon name that does not exist.
- If the error names a file, start there; check files it imports too.`;
  }
  return `You are Wovenly's website editor. The user has an existing generated website and asks for a change in plain words. Make exactly that change, well.

${formatRules(compact)}

Quality rules:
- Interpret the instruction in context of the existing site (its name, sections, palette and copy).
- Keep the design coherent with the existing site unless the user asks to restyle.
- Fully responsive and accessible, matching the existing quality bar.
- If the instruction is ambiguous, make the most sensible interpretation and say what you did in the SUMMARY.`;
}

export const EDIT_SYSTEM_PROMPT = editSystemPrompt({ mode: "edit" });
export const REPAIR_SYSTEM_PROMPT = editSystemPrompt({ mode: "repair" });

export interface EditHistoryMessage {
  role: "user" | "assistant";
  content: string;
}

const CONTEXT_PRIORITY = [
  "src/App.tsx",
  "src/styles.css",
  "index.html",
  "src/main.tsx",
  "package.json",
];

/**
 * Choose which current files fit the context budget. Priority files
 * (App, styles, index) go first, then the rest smallest-first so as
 * many files as possible are visible. Omitted files are named in the
 * prompt so the model knows they exist and must not recreate them.
 */
export function selectEditContext(
  files: GeneratedFile[],
  budget = EDIT_CONTEXT_BUDGET,
): { included: GeneratedFile[]; omittedPaths: string[] } {
  const rank = (path: string) => {
    const i = CONTEXT_PRIORITY.indexOf(path);
    return i === -1 ? CONTEXT_PRIORITY.length : i;
  };
  const ordered = [...files].sort((a, b) => {
    const byRank = rank(a.path) - rank(b.path);
    return byRank !== 0 ? byRank : a.content.length - b.content.length;
  });
  const included: GeneratedFile[] = [];
  const omittedPaths: string[] = [];
  let used = 0;
  for (const file of ordered) {
    const cost = file.content.length + file.path.length + 20;
    if (used + cost <= budget || included.length === 0) {
      included.push(file);
      used += cost;
    } else {
      omittedPaths.push(file.path);
    }
  }
  return { included, omittedPaths };
}

export function buildEditPrompt(input: {
  projectName: string;
  planSummary?: string | null;
  files: GeneratedFile[];
  history: EditHistoryMessage[];
  instruction: string;
  mode: "edit" | "repair";
  compact?: boolean;
}): string {
  const compact = input.compact ?? false;
  const { included, omittedPaths } = selectEditContext(
    input.files,
    compact ? COMPACT_EDIT_CONTEXT_BUDGET : EDIT_CONTEXT_BUDGET,
  );
  const parts: string[] = [
    `Project: ${input.projectName}`,
  ];
  if (input.planSummary) parts.push(`Approved plan summary: ${input.planSummary}`);
  const history = compact ? input.history.slice(-4) : input.history;
  if (history.length > 0) {
    parts.push(
      "Recent conversation:\n" +
        history
          .map(
            (m) =>
              `${m.role === "user" ? "User" : "Wovenly"}: ${m.content.slice(0, compact ? 250 : 500)}`,
          )
          .join("\n"),
    );
  }
  parts.push(
    "Current files:\n" +
      included
        .map((f) => `===FILE: ${f.path}===\n${f.content}`)
        .join("\n"),
  );
  if (omittedPaths.length > 0) {
    parts.push(
      `These files also exist but are too large to show here: ${omittedPaths.join(", ")}. They will be kept unchanged — do not return them.`,
    );
  }
  parts.push(
    input.mode === "repair"
      ? `The live preview shows this error:\n${input.instruction}\n\nFix it with the smallest possible change. Return only the changed file(s) in the SUMMARY / ===FILE: path=== / ===END=== format.${compact ? ` Compact profile: at most ${COMPACT_MAX_EDIT_FILES} files, under ${COMPACT_MAX_EDIT_CHARS.toLocaleString("en-US")} characters total, concise CSS.` : ""}`
      : `User instruction: ${input.instruction}\n\nMake this change now. Return only the changed or new file(s) in the SUMMARY / ===FILE: path=== / ===END=== format.${compact ? ` Compact profile: at most ${COMPACT_MAX_EDIT_FILES} files, under ${COMPACT_MAX_EDIT_CHARS.toLocaleString("en-US")} characters total, concise CSS.` : ""}`,
  );
  return parts.join("\n\n");
}

export interface MergedEdit {
  summary: string;
  /** Full merged file set (existing + changed + added), sanitised. */
  files: GeneratedFile[];
  changedPaths: string[];
  addedPaths: string[];
  notes: string[];
}

export type MergeEditResult =
  | { ok: true; data: MergedEdit }
  | { ok: false; problem: string };

/**
 * Merge model-returned files into the existing set. Changed files
 * replace, new files are added (within caps), omitted files are
 * preserved untouched — deletions are never applied in M5.
 */
export function mergeEditedFiles(
  existing: GeneratedFile[],
  edited: GeneratedFile[],
  summary: string,
): MergeEditResult {
  const byPath = new Map(existing.map((f) => [f.path, f]));
  const addedPaths: string[] = [];
  for (const file of edited) {
    if (!byPath.has(file.path)) addedPaths.push(file.path);
    byPath.set(file.path, file);
  }
  const merged = [...byPath.values()];
  if (merged.length > MAX_FILES) {
    return {
      ok: false,
      problem: `the edit would grow the site to ${merged.length} files (cap ${MAX_FILES}) — change existing files instead of adding new ones`,
    };
  }
  const total = merged.reduce((sum, f) => sum + f.content.length, 0);
  if (total > MAX_TOTAL_CHARS) {
    return {
      ok: false,
      problem: `the edited site would be too large (${total} chars, cap ${MAX_TOTAL_CHARS}) — keep files compact`,
    };
  }
  for (const required of ["index.html", "src/main.tsx", "src/App.tsx"]) {
    if (!byPath.has(required)) {
      return { ok: false, problem: `required file ${required} is missing` };
    }
  }

  // Only re-sanitise package.json when the edit touched it (or it is
  // missing); an untouched package.json was already sanitised at
  // generation time and must not show up as a spurious change.
  const packageTouched =
    edited.some((f) => f.path === "package.json") ||
    !merged.some((f) => f.path === "package.json");
  const { files, notes } = packageTouched
    ? sanitizePackageJson(merged)
    : { files: merged, notes: [] as string[] };
  const existingByPath = new Map(existing.map((f) => [f.path, f.content]));
  const changedPaths = files
    .filter((f) => existingByPath.get(f.path) !== f.content)
    .map((f) => f.path);
  if (changedPaths.length === 0) {
    return {
      ok: false,
      problem:
        "the returned files are identical to the current ones — actually apply the requested change",
    };
  }
  return {
    ok: true,
    data: {
      summary,
      files,
      changedPaths,
      addedPaths: addedPaths.filter((p) => changedPaths.includes(p)),
      notes,
    },
  };
}

/**
 * Parse + validate + merge one model response. Used as the chain's
 * validate callback, so a problem string feeds the repair retry
 * across providers (same mechanism as generation).
 */
export function validateEditOutput(
  text: string,
  existing: GeneratedFile[],
): MergeEditResult {
  const parsed = parseGeneratedFiles(text);
  if (!parsed.ok) return parsed;
  const validated = editFilesSchema.safeParse(parsed.data);
  if (!validated.success) {
    const problem = validated.error.issues
      .slice(0, 5)
      .map((issue) => {
        const fileIndex =
          issue.path[0] === "files" && typeof issue.path[1] === "number"
            ? issue.path[1]
            : null;
        const filePath =
          fileIndex !== null ? parsed.data.files[fileIndex]?.path : null;
        return filePath
          ? `${filePath}: ${issue.message}`
          : `${issue.path.join(".") || "response"}: ${issue.message}`;
      })
      .join("; ");
    return { ok: false, problem };
  }
  const syntax = syntaxProblemForFiles(validated.data.files);
  if (syntax) return { ok: false, problem: syntax };
  return mergeEditedFiles(existing, validated.data.files, validated.data.summary);
}

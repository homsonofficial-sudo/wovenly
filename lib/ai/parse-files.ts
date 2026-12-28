import {
  generatedFilesSchema,
  type GeneratedFiles,
} from "./files";
import { syntaxProblemForFiles } from "./syntax-check";

/**
 * Parser for the delimiter file format used by website generation:
 *
 *   SUMMARY: one line summary
 *   ===FILE: index.html===
 *   <raw file content, no escaping>
 *   ===FILE: src/App.tsx===
 *   <raw file content>
 *   ===END===
 *
 * Multi-file code inside one JSON string proved fragile live (escaping
 * and truncation failures, especially on fallback models), so generation
 * uses this format instead. Parsing is tolerant of the ways models
 * deviate: a markdown fence around the whole response, prose before the
 * SUMMARY/first file marker, a missing ===END===, CRLF line endings,
 * and a missing SUMMARY line. The parsed result then goes through the
 * exact same validation as before (generatedFilesSchema: path
 * allowlist, size caps, required files, duplicates).
 */

export type ParseGeneratedFilesResult =
  | { ok: true; data: GeneratedFiles }
  | { ok: false; problem: string };

const FILE_MARKER = /^===\s*FILE:\s*(.+?)\s*===\s*$/gm;
const END_MARKER = /^===\s*END\s*===\s*$/m;
const SUMMARY_LINE = /^SUMMARY:\s*(.+)$/m;

function stripWholeResponseFence(text: string): string {
  const trimmed = text.trim();
  const lines = trimmed.split("\n");
  if (
    lines.length >= 2 &&
    /^```[a-zA-Z]*\s*$/.test(lines[0].trim()) &&
    lines[lines.length - 1].trim() === "```"
  ) {
    return lines.slice(1, -1).join("\n");
  }
  return text;
}

export function parseGeneratedFiles(
  text: string,
): ParseGeneratedFilesResult {
  const normalized = stripWholeResponseFence(text.replace(/\r\n?/g, "\n"));

  const markers = [...normalized.matchAll(FILE_MARKER)];
  if (markers.length === 0) {
    return {
      ok: false,
      problem:
        "no ===FILE: path=== blocks were found in the response (expected the delimiter file format, not JSON or prose)",
    };
  }

  const beforeFirstFile = normalized.slice(0, markers[0].index);
  const summaryMatch = beforeFirstFile.match(SUMMARY_LINE);
  const summary = summaryMatch
    ? summaryMatch[1].trim().slice(0, 600)
    : "Generated website.";

  const files = markers.map((marker, i) => {
    const path = marker[1].trim().replace(/^["'`]|["'`]$/g, "");
    const contentStart = marker.index + marker[0].length;
    const contentEnd =
      i + 1 < markers.length ? markers[i + 1].index : normalized.length;
    let content = normalized.slice(contentStart, contentEnd);
    // Anything after ===END=== is prose/commentary, not file content.
    const endMatch = content.match(END_MARKER);
    if (endMatch && endMatch.index !== undefined) {
      content = content.slice(0, endMatch.index);
    }
    content = content.replace(/^\n+/, "").replace(/\s+$/, "");
    return { path, content };
  });

  return { ok: true, data: { summary, files } };
}

/**
 * Parse + validate against generatedFilesSchema. Returns a specific,
 * human-readable problem string suitable for the repair retry prompt
 * and the honest error shown to the user.
 */
export function validateGeneratedFiles(
  text: string,
): ParseGeneratedFilesResult {
  const parsed = parseGeneratedFiles(text);
  if (!parsed.ok) return parsed;
  const validated = generatedFilesSchema.safeParse(parsed.data);
  if (validated.success) {
    // Schema heuristics can't see JSX syntax errors; parse for real
    // so the repair retry fixes them instead of saving broken code.
    const syntax = syntaxProblemForFiles(validated.data.files);
    if (syntax) return { ok: false, problem: syntax };
    return { ok: true, data: validated.data };
  }
  const problem = validated.error.issues
    .slice(0, 5)
    .map((issue) => {
      const where = issue.path.join(".");
      // files.2.path -> name the offending file when we can.
      const fileIndex =
        issue.path[0] === "files" && typeof issue.path[1] === "number"
          ? issue.path[1]
          : null;
      const filePath =
        fileIndex !== null ? parsed.data.files[fileIndex]?.path : null;
      return filePath
        ? `${filePath}: ${issue.message}`
        : `${where || "response"}: ${issue.message}`;
    })
    .join("; ");
  return { ok: false, problem };
}

import type { WebsitePlan } from "@/lib/validations/plan";
import { isNvidiaChoice, type ModelChoiceId } from "./models";

/**
 * File-by-file streaming generation (client-safe, pure).
 *
 * Slow free models (Nemotron Super ~54 tok/s) cannot emit a whole
 * site inside Vercel's 60s route limit, so generation is split:
 * one request per file, each streaming tokens to the browser live,
 * each comfortably under the limit. The client orchestrates the
 * sequence and keeps completed files, so a mid-sequence failure
 * resumes from the failed file instead of starting over.
 * index.html, src/main.tsx and package.json are deterministic, so
 * they are templated locally and never AI-generated — only
 * src/App.tsx and src/styles.css cost an AI request.
 */

export interface SequenceFile {
  path: string;
  /** Hard prompt budget for this file's content. */
  maxChars: number;
  /** Output-token ceiling for the per-file request. */
  maxOutputTokens: number;
  /** Templated locally; no AI request. */
  templated?: boolean;
  instruction: string;
}

export const FILE_SEQUENCE: readonly SequenceFile[] = [
  {
    path: "index.html",
    maxChars: 1_200,
    maxOutputTokens: 0,
    templated: true,
    instruction: "Templated by Wovenly (title from the plan site name).",
  },
  {
    path: "src/main.tsx",
    maxChars: 600,
    maxOutputTokens: 0,
    templated: true,
    instruction: "Templated by Wovenly (React root entry point).",
  },
  {
    path: "src/App.tsx",
    maxChars: 9_000,
    maxOutputTokens: 4_000,
    instruction:
      "The whole site in one component file: every planned section with real specific copy, sticky header with anchor nav + mobile menu, 1-2 simple React-state interactions (tabs/accordion/form success state). Icons from lucide-react only. Class names must match the stylesheet you will write next (semantic kebab-case). TypeScript strict-safe, no unused imports, no external images.",
  },
  {
    path: "src/styles.css",
    maxChars: 6_000,
    maxOutputTokens: 3_000,
    instruction:
      "Plain CSS for the App.tsx class names already written: CSS variables from the plan palette, concise grouped selectors, no comments, responsive mobile-first media queries, hover/focus states, smooth scroll. Google Fonts @import allowed. No Tailwind or frameworks.",
  },
  {
    path: "package.json",
    maxChars: 600,
    maxOutputTokens: 0,
    templated: true,
    instruction: "Templated by Wovenly (react, react-dom, lucide-react only).",
  },
] as const;

export function sequenceFile(path: string): SequenceFile | undefined {
  return FILE_SEQUENCE.find((f) => f.path === path);
}

/**
 * NVIDIA NIM choices generate file by file (slow free endpoints,
 * strict + auto-resume); Gemini/Auto stay single-shot.
 */
export function usesFileByFile(choice: ModelChoiceId): boolean {
  return isNvidiaChoice(choice);
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Deterministic HTML shell; title/description come from the plan. */
export function templatedIndexHtml(plan: {
  siteName: string;
  tagline?: string;
}): string {
  const title = escapeHtml(plan.siteName.trim() || "My Website");
  const description = escapeHtml(
    (plan.tagline ?? "").trim() || plan.siteName.trim() || "My Website",
  );
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta name="description" content="${description}" />
    <title>${title}</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
`;
}

/** Deterministic React entry point — never worth an AI request. */
export function templatedMainTsx(): string {
  return `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
`;
}

export function templatedPackageJson(siteName: string): string {
  const name =
    siteName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || "wovenly-site";
  return (
    JSON.stringify(
      {
        name,
        private: true,
        version: "1.0.0",
        type: "module",
        scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
        dependencies: {
          react: "^19.0.0",
          "react-dom": "^19.0.0",
          "lucide-react": "^0.469.0",
        },
      },
      null,
      2,
    ) + "\n"
  );
}

/**
 * Content for a templated sequence file, or null when the file is
 * AI-generated. The client completes templated files instantly —
 * no AI request, no truncation risk.
 */
export function templatedFileContent(
  path: string,
  plan: { siteName: string; tagline?: string } | null,
): string | null {
  switch (path) {
    case "index.html":
      return templatedIndexHtml(plan ?? { siteName: "My Website" });
    case "src/main.tsx":
      return templatedMainTsx();
    case "package.json":
      return templatedPackageJson(plan?.siteName ?? "wovenly-site");
    default:
      return null;
  }
}

/* ---------------- client sequence state (pure) ---------------- */

export interface CompletedFile {
  path: string;
  content: string;
}

export interface PartialFile {
  path: string;
  content: string;
  problem: string;
}

export interface SequenceState {
  completed: CompletedFile[];
  /** Truncated partial kept for resume-continuation, or null. */
  partial: PartialFile | null;
  /** Path currently streaming, or null between files / when done. */
  currentPath: string | null;
  /** Live streamed text for currentPath. */
  streamingText: string;
  /** Path that failed (resumable), or null. */
  failedPath: string | null;
  error: string | null;
}

export const initialSequenceState: SequenceState = {
  completed: [],
  partial: null,
  currentPath: null,
  streamingText: "",
  failedPath: null,
  error: null,
};

/** Files not yet completed, in sequence order (resume point first). */
export function remainingFiles(state: SequenceState): SequenceFile[] {
  const done = new Set(state.completed.map((f) => f.path));
  return FILE_SEQUENCE.filter((f) => !done.has(f.path));
}

export function isSequenceComplete(state: SequenceState): boolean {
  return remainingFiles(state).length === 0;
}

export function sequenceStartFile(
  state: SequenceState,
  path: string,
  initialText = "",
): SequenceState {
  return {
    ...state,
    currentPath: path,
    streamingText: initialText,
    partial: state.partial?.path === path ? state.partial : null,
    failedPath: null,
    error: null,
  };
}

export function sequenceAppendChunk(
  state: SequenceState,
  text: string,
): SequenceState {
  return { ...state, streamingText: state.streamingText + text };
}

/** A retry/fallback attempt restarted: clear the live pane. */
export function sequenceResetStream(state: SequenceState): SequenceState {
  return { ...state, streamingText: "" };
}

export function sequenceCompleteFile(
  state: SequenceState,
  file: CompletedFile,
): SequenceState {
  return {
    ...state,
    completed: [
      ...state.completed.filter((f) => f.path !== file.path),
      file,
    ],
    currentPath: null,
    streamingText: "",
    partial: null,
    failedPath: null,
    error: null,
  };
}

export function sequenceFailFile(
  state: SequenceState,
  path: string,
  error: string,
  partial?: PartialFile | null,
): SequenceState {
  // Completed files are kept so retry resumes from `path`; a
  // truncated partial is kept too so resume continues it instead
  // of regenerating the whole file.
  return {
    ...state,
    currentPath: null,
    failedPath: path,
    error,
    partial: partial ?? null,
    streamingText: partial?.content ?? state.streamingText,
  };
}

/** One-line summary of a completed file, sent as context to later files. */
export function summarizeFile(file: CompletedFile): string {
  if (file.path === "src/App.tsx") {
    const classes = [
      ...new Set(
        [...file.content.matchAll(/className="([^"]+)"/g)].flatMap((m) =>
          m[1].split(/\s+/),
        ),
      ),
    ].slice(0, 60);
    return `App.tsx written (${file.content.length} chars). CSS class names used: ${classes.join(", ")}`;
  }
  return `${file.path} written (${file.content.length} chars).`;
}

/* ---------------- SSE parsing (pure) ---------------- */

export type GenerateFileEvent =
  | { type: "chunk"; text: string }
  | { type: "reset" }
  | {
      type: "done";
      file: CompletedFile;
      model: string;
      fallbackNotice: string | null;
    }
  | {
      type: "error";
      error: string;
      partial?: PartialFile;
      /** Server error kind (e.g. "not_configured") for auto-resume. */
      kind?: string;
    };

/**
 * SSE heartbeat: the generate-file route enqueues this comment
 * every SSE_HEARTBEAT_MS while a slow model thinks, so proxies /
 * the browser never see a dead connection during a long
 * first-token wait (GLM/MiniMax sent zero tokens for ~60s and
 * the client only learned via "Failed to fetch" when Vercel
 * killed the function). Comments carry no data; parseSseBuffer
 * ignores them.
 */
export const SSE_HEARTBEAT_MS = 10_000;
export const SSE_HEARTBEAT_COMMENT = ": heartbeat\n\n";

/** Parse complete SSE `data:` lines from a buffer; returns the rest. */
export function parseSseBuffer(buffer: string): {
  events: GenerateFileEvent[];
  rest: string;
} {
  const events: GenerateFileEvent[] = [];
  let rest = buffer;
  let idx = rest.indexOf("\n\n");
  while (idx >= 0) {
    const block = rest.slice(0, idx);
    rest = rest.slice(idx + 2);
    for (const line of block.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed.startsWith("data:")) continue;
      try {
        events.push(JSON.parse(trimmed.slice(5).trim()) as GenerateFileEvent);
      } catch {
        // ignore keep-alive / malformed lines
      }
    }
    idx = rest.indexOf("\n\n");
  }
  return { events, rest };
}

/* ---------------- continuation salvage (pure) ---------------- */

/** Minimum partial size worth continuing instead of regenerating. */
export const SALVAGE_MIN_PARTIAL_CHARS = 200;

/**
 * Append a continuation to a truncated partial. Strips fences /
 * markers the model may wrap the continuation in and drops any
 * repeated overlap (models often re-emit the last line or two
 * despite being told not to repeat).
 */
export function appendContinuation(
  partial: string,
  continuation: string,
): string {
  let rest = continuation.replace(/\r\n?/g, "\n");
  const fenced = rest.trim().match(/^```[a-zA-Z]*\n([\s\S]*?)\n?```$/);
  if (fenced) rest = fenced[1];
  rest = rest
    .replace(/^SUMMARY:.*\n/i, "")
    .replace(/^===\s*FILE:[^=]*===\s*\n?/i, "")
    .replace(/\n===\s*END\s*===\s*$/i, "");
  if (!rest.trim()) return partial;
  // Longest suffix of partial that the continuation repeats.
  const maxOverlap = Math.min(partial.length, rest.length, 1_500);
  for (let n = maxOverlap; n >= 20; n--) {
    if (rest.startsWith(partial.slice(-n))) {
      rest = rest.slice(n);
      break;
    }
  }
  return partial + rest;
}

/**
 * Prompt for the one continuation request that salvages a
 * truncated file: original instruction plus the exact tail the
 * model must continue from.
 */
export function continuationPrompt(input: {
  file: SequenceFile;
  partial: string;
  problem?: string;
}): string {
  const tail = input.partial.slice(-1_500);
  return [
    `You are writing ${input.file.path}. File requirements: ${input.file.instruction}`,
    input.problem
      ? `Your previous attempt was cut off and rejected: ${input.problem}`
      : "Your previous attempt was cut off.",
    `You were cut off. Continue EXACTLY from this point, output only the remaining code, no repetition, no fences:`,
    tail,
    `Finish the file concisely — the complete file must stay under ${input.file.maxChars.toLocaleString("en-US")} characters, so close open tags/braces and end cleanly. Output ONLY the remaining code.`,
  ].join("\n\n");
}

/* ---------------- per-file prompts ---------------- */

export function singleFileSystemPrompt(file: SequenceFile): string {
  return `You are Wovenly's website generator, writing ONE file of a React + TypeScript website: ${file.path}.

Respond with ONLY the raw content of ${file.path} — no markdown fences, no commentary, no SUMMARY line, no ===FILE=== markers. The first character of your response is the first character of the file.

File requirements: ${file.instruction}
HARD SIZE BUDGET: under ${file.maxChars.toLocaleString("en-US")} characters. Be concise; if something must give, shorten copy/CSS before dropping a planned section.
Rules: real specific copy from the brief/plan, never lorem ipsum; front-end only (forms get a success state, no backend promises); dependencies only react, react-dom, lucide-react.`;
}

export function singleFileUserPrompt(input: {
  file: SequenceFile;
  name: string;
  description: string | null;
  prompt: string;
  plan: WebsitePlan;
  previousFiles?: Array<{ path: string; summary: string }>;
  /** Full content of App.tsx when writing styles.css (class-name match). */
  appContent?: string;
}): string {
  const previous = input.previousFiles?.length
    ? `Already written:\n${input.previousFiles.map((f) => `- ${f.summary}`).join("\n")}`
    : null;
  return [
    `Project name: ${input.name}`,
    input.description ? `Description: ${input.description}` : null,
    `Original brief: ${input.prompt}`,
    `Approved plan (JSON):\n${JSON.stringify(input.plan)}`,
    previous,
    input.appContent
      ? `src/App.tsx (style exactly these class names):\n${input.appContent.slice(0, 6_500)}`
      : null,
    `Write ${input.file.path} now — raw file content only, under ${input.file.maxChars.toLocaleString("en-US")} characters.`,
  ]
    .filter(Boolean)
    .join("\n\n");
}

/* ---------------- mediator store state (pure) ---------------- */

/**
 * Rebuild client sequence state from what the Supabase mediator
 * stored (completed files + at most one truncated partial).
 * Returns null when there is nothing to resume: no stored rows,
 * or every AI file already completed and no partial (the client
 * only still owes the templated files + generate-complete,
 * which IS resumable, so that case returns state too).
 */
export function sequenceStateFromStored(input: {
  completed: CompletedFile[];
  partial: PartialFile | null;
}): SequenceState | null {
  const aiPaths = new Set(
    FILE_SEQUENCE.filter((f) => !f.templated).map((f) => f.path),
  );
  const completed = FILE_SEQUENCE.filter((f) => !f.templated)
    .map((f) => input.completed.find((c) => c.path === f.path))
    .filter((f): f is CompletedFile => Boolean(f && aiPaths.has(f.path)));
  const partial =
    input.partial && aiPaths.has(input.partial.path) &&
    !completed.some((f) => f.path === input.partial?.path)
      ? input.partial
      : null;
  if (completed.length === 0 && !partial) return null;
  const state: SequenceState = {
    ...initialSequenceState,
    completed,
    partial,
    streamingText: partial?.content ?? "",
  };
  const remaining = remainingFiles(state);
  // Templated files complete instantly on resume, so the resume
  // point is the next AI file when one remains.
  const next = remaining.find((f) => !f.templated) ?? remaining[0];
  return {
    ...state,
    failedPath: partial?.path ?? next?.path ?? null,
    error: partial
      ? `${partial.path} was cut off — resume to continue from the stored partial.`
      : "Generation was interrupted — completed files were kept. Resume to continue.",
  };
}

/* ---------------- auto-resume loop (pure) ---------------- */

/**
 * Permanent fix for slow-model truncation: instead of making the
 * user click Resume after every cut-off file, the client
 * automatically continues the partial (or regenerates the file)
 * up to this many times per file. Manual Resume only surfaces
 * once auto attempts are exhausted or the error cannot succeed
 * on retry (missing API key, signed out, bad request).
 */
export const AUTO_RESUME_MAX_ATTEMPTS = 10;
/**
 * Zero-token failures (model sent nothing at all, or the fetch
 * itself died — "Failed to fetch" after the 60s Vercel kill)
 * get far fewer auto attempts: each one can burn ~20-60s, so
 * 10 of them meant ~7 minutes of waiting for a model that is
 * simply not answering. Three is enough to ride out a blip.
 */
export const AUTO_RESUME_ZERO_TOKEN_MAX_ATTEMPTS = 3;
export const AUTO_RESUME_DELAY_MS = 2_000;

export interface AutoResumeInput {
  /** File that failed (used in the UI label). */
  path: string;
  /** Auto-resume attempts already used for this file. */
  attemptsUsed: number;
  /** Failure message shown to the user. */
  message: string;
  /** Truncated partial kept for continuation, if any. */
  partial?: PartialFile | null;
  /** User pressed Stop (or the fetch aborted). */
  aborted?: boolean;
  /** HTTP status when the request itself failed, if known. */
  status?: number | null;
  /** Server error kind (e.g. "not_configured"), if known. */
  kind?: string | null;
  /** Streamed chars received during the failed attempt, if known. */
  tokensReceived?: number | null;
}

export type AutoResumeDecision =
  | {
      action: "auto-resume";
      /** 1-based number of the upcoming auto attempt. */
      attempt: number;
      delayMs: number;
      label: string;
    }
  | {
      action: "manual";
      reason: "aborted" | "non-retryable" | "exhausted";
    };

const NON_RETRYABLE_MESSAGE =
  /isn't configured|not configured|api key is missing|no gemini or nvidia api key|please sign in|unauthorized|forbidden|project not found|generate and approve a plan|invalid request|not ai-generated/i;

/** True when retrying the same request cannot succeed as-is. */
export function isNonRetryableGenerationError(input: {
  message: string;
  status?: number | null;
  kind?: string | null;
}): boolean {
  if (input.kind === "not_configured") return true;
  if (
    input.status === 400 ||
    input.status === 401 ||
    input.status === 403 ||
    input.status === 404
  ) {
    return true;
  }
  return NON_RETRYABLE_MESSAGE.test(input.message);
}

const ZERO_TOKEN_MESSAGE =
  /failed to fetch|no first token|zero tokens|sent no tokens|returned nothing|came back empty|empty response|stream ended early/i;

/**
 * True when the failed attempt produced nothing at all: no
 * streamed chars, or a message that only happens with zero
 * output (fetch died, first-token timeout, empty response).
 * A kept partial means an earlier attempt DID produce tokens,
 * so it only counts as zero-token when this attempt itself
 * streamed nothing (tokensReceived === 0).
 */
export function isZeroTokenFailure(input: {
  message: string;
  partial?: PartialFile | null;
  tokensReceived?: number | null;
}): boolean {
  if (input.tokensReceived === 0) return true;
  if (input.tokensReceived != null && input.tokensReceived > 0) return false;
  if (input.partial?.content) return false;
  return ZERO_TOKEN_MESSAGE.test(input.message);
}

/**
 * Decide whether a failed file auto-continues or surfaces the
 * manual Resume button. Truncation, timeouts, empty/unusable
 * output, quota/overload and network drops all auto-resume —
 * with a partial the next attempt continues exactly from the
 * cut-off point; without one it regenerates the file.
 */
export function autoResumeDecision(
  input: AutoResumeInput,
): AutoResumeDecision {
  if (input.aborted) return { action: "manual", reason: "aborted" };
  if (isNonRetryableGenerationError(input)) {
    return { action: "manual", reason: "non-retryable" };
  }
  const maxAttempts = isZeroTokenFailure(input)
    ? AUTO_RESUME_ZERO_TOKEN_MAX_ATTEMPTS
    : AUTO_RESUME_MAX_ATTEMPTS;
  if (input.attemptsUsed >= maxAttempts) {
    return { action: "manual", reason: "exhausted" };
  }
  const attempt = input.attemptsUsed + 1;
  return {
    action: "auto-resume",
    attempt,
    delayMs: AUTO_RESUME_DELAY_MS,
    label: `Auto-continuing ${input.path} (attempt ${attempt})…`,
  };
}

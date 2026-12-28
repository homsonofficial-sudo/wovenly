"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Eye,
  FileCode2,
  Loader2,
  RefreshCw,
  Sparkles,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { WebsitePlan } from "@/lib/validations/plan";
import { ModelPicker, useModelChoice } from "@/components/ai/model-picker";
import type { ModelChoiceId } from "@/lib/ai/models";
import {
  autoResumeDecision,
  FILE_SEQUENCE,
  initialSequenceState,
  isSequenceComplete,
  parseSseBuffer,
  remainingFiles,
  sequenceAppendChunk,
  sequenceCompleteFile,
  sequenceFailFile,
  sequenceResetStream,
  sequenceStartFile,
  sequenceStateFromStored,
  summarizeFile,
  templatedFileContent,
  usesFileByFile,
  type SequenceState,
} from "@/lib/ai/file-sequence";

export interface ProjectFileSummary {
  path: string;
  size: number;
}

type Busy = "plan" | "generate" | null;

async function postJson(
  url: string,
  projectId: string,
  model: ModelChoiceId,
) {
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ projectId, model }),
  });
  const data = (await response.json().catch(() => null)) as
    | { ok: boolean; error?: string; [key: string]: unknown }
    | null;
  if (!data) throw new Error("The server returned an unreadable response.");
  if (!data.ok) throw new Error(data.error ?? "Something went wrong.");
  return data;
}

function formatSize(chars: number) {
  return chars < 1024 ? `${chars} B` : `${(chars / 1024).toFixed(1)} KB`;
}

export function AiPanel({
  projectId,
  hasPrompt,
  initialPlan,
  initialFiles,
  status,
  aiConfigured,
}: {
  projectId: string;
  hasPrompt: boolean;
  initialPlan: WebsitePlan | null;
  initialFiles: ProjectFileSummary[];
  status: string;
  aiConfigured: boolean;
}) {
  const router = useRouter();
  const [plan, setPlan] = useState<WebsitePlan | null>(initialPlan);
  const [files, setFiles] = useState<ProjectFileSummary[]>(initialFiles);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [modelChoice, setModelChoice] = useModelChoice();
  const [sequence, setSequence] = useState<SequenceState | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const stopRequestedRef = useRef(false);
  const [autoResumeLabel, setAutoResumeLabel] = useState<string | null>(null);
  const streamPaneRef = useRef<HTMLPreElement | null>(null);

  // Mediator resume: pull stored file-by-file progress on mount
  // so a refresh/failure shows the checklist with completed files
  // checked and a Resume button instead of losing the sequence.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const response = await fetch(
          `/api/ai/generation-state?projectId=${projectId}`,
        );
        const data = (await response.json().catch(() => null)) as
          | {
              ok: boolean;
              completed?: Array<{ path: string; content: string }>;
              partial?: SequenceState["partial"];
            }
          | null;
        if (cancelled || !data?.ok) return;
        const restored = sequenceStateFromStored({
          completed: data.completed ?? [],
          partial: data.partial ?? null,
        });
        if (restored) {
          setSequence((current) => current ?? restored);
          setError((current) => current ?? restored.error);
        }
      } catch {
        // No stored state / offline: panel works as before.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [projectId]);

  // Keep the live code pane pinned to the newest streamed lines.
  useEffect(() => {
    const pane = streamPaneRef.current;
    if (pane) pane.scrollTop = pane.scrollHeight;
  }, [sequence?.streamingText]);

  async function runPlan() {
    setBusy("plan");
    setError(null);
    setNotice(null);
    try {
      const data = await postJson("/api/ai/plan", projectId, modelChoice);
      setPlan(data.plan as WebsitePlan);
      setNotice(
        data.fallbackNotice
          ? `Plan ready. ${data.fallbackNotice as string}`
          : "Plan ready. Review it below, then generate your website.",
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Plan generation failed.");
    } finally {
      setBusy(null);
    }
  }

  async function runGenerate() {
    setBusy("generate");
    setError(null);
    setNotice(null);
    setSequence(null);
    try {
      const data = await postJson("/api/ai/generate", projectId, modelChoice);
      setFiles(data.files as ProjectFileSummary[]);
      const notes = (data.notes as string[] | undefined) ?? [];
      setNotice(
        `Website generated — version ${data.versionNumber as number}, ${
          (data.files as unknown[]).length
        } files.${data.fallbackNotice ? ` ${data.fallbackNotice as string}` : ""}${
          notes.length ? ` Notes: ${notes.join(" ")}` : ""
        }`,
      );
      router.refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Generation failed.");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  /** Stream one file from /api/ai/generate-file into the sequence state. */
  async function streamOneFile(
    state: SequenceState,
    path: string,
  ): Promise<SequenceState> {
    const partial =
      state.partial?.path === path ? state.partial : null;
    let current = sequenceStartFile(state, path, partial?.content ?? "");
    setSequence(current);
    const app = current.completed.find((f) => f.path === "src/App.tsx");
    const controller = new AbortController();
    abortRef.current = controller;
    // Chars streamed during THIS attempt: zero-token failures
    // (model sent nothing / fetch died) get only 3 auto attempts.
    let tokensReceived = 0;
    const withTokens = <T extends Error>(error: T): T =>
      Object.assign(error, { tokensReceived });
    let response: Response;
    try {
      response = await fetch("/api/ai/generate-file", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          projectId,
          model: modelChoice,
          filePath: path,
          previousFiles: current.completed.map((f) => ({
            path: f.path,
            summary: summarizeFile(f),
          })),
          ...(path === "src/styles.css" && app
            ? { appContent: app.content }
            : {}),
          ...(partial
            ? {
                continuationPartial: {
                  content: partial.content,
                  problem: partial.problem,
                },
              }
            : {}),
        }),
      });
    } catch (e) {
      throw withTokens(e instanceof Error ? e : new Error(String(e)));
    }
    if (!response.ok || !response.body) {
      const data = (await response.json().catch(() => null)) as
        | { error?: string }
        | null;
      throw Object.assign(
        new Error(data?.error ?? `Could not generate ${path}.`),
        { status: response.status, tokensReceived },
      );
    }
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    for (;;) {
      let chunk: ReadableStreamReadResult<Uint8Array>;
      try {
        chunk = await reader.read();
      } catch (e) {
        throw withTokens(e instanceof Error ? e : new Error(String(e)));
      }
      const { done, value } = chunk;
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const parsed = parseSseBuffer(buffer);
      buffer = parsed.rest;
      for (const event of parsed.events) {
        if (event.type === "chunk") {
          tokensReceived += event.text.length;
          current = sequenceAppendChunk(current, event.text);
          setSequence(current);
        } else if (event.type === "reset") {
          current = sequenceResetStream(current);
          setSequence(current);
        } else if (event.type === "done") {
          current = sequenceCompleteFile(current, event.file);
          setSequence(current);
          return current;
        } else if (event.type === "error") {
          throw Object.assign(new Error(event.error), {
            partial: event.partial ?? null,
            kind: event.kind ?? null,
            tokensReceived,
          });
        }
      }
    }
    throw withTokens(
      new Error(`The stream for ${path} ended early. Please retry.`),
    );
  }

  /** Stop cancels the in-flight stream AND any auto-resume loop. */
  function stopGeneration() {
    stopRequestedRef.current = true;
    setAutoResumeLabel(null);
    abortRef.current?.abort();
  }

  /** Cancellable pause between auto-resume attempts. */
  async function autoResumePause(delayMs: number): Promise<boolean> {
    const step = 100;
    for (let waited = 0; waited < delayMs; waited += step) {
      if (stopRequestedRef.current) return false;
      await new Promise((resolve) => setTimeout(resolve, step));
    }
    return !stopRequestedRef.current;
  }

  /**
   * File-by-file generation for slow models: stream each file live,
   * keep completed files on failure. Truncation/timeouts auto-
   * continue from the stored partial up to 10 times per file
   * (only 3 when the model sent zero tokens / fetch died) —
   * manual Resume only surfaces after auto attempts are exhausted,
   * on a non-retryable error (missing key / signed out), or Stop.
   */
  async function runGenerateFileByFile(resume?: SequenceState) {
    setBusy("generate");
    setError(null);
    setNotice(null);
    setAutoResumeLabel(null);
    stopRequestedRef.current = false;
    let state = resume ?? initialSequenceState;
    setSequence(state);
    if (!resume) {
      // Fresh run: drop any stale mediator progress first.
      await fetch(`/api/ai/generation-state?projectId=${projectId}`, {
        method: "DELETE",
      }).catch(() => undefined);
    }
    try {
      for (const spec of remainingFiles(state)) {
        if (spec.templated) {
          state = sequenceCompleteFile(state, {
            path: spec.path,
            content: templatedFileContent(spec.path, plan) ?? "",
          });
          setSequence(state);
          continue;
        }
        let autoAttempts = 0;
        for (;;) {
          try {
            state = await streamOneFile(state, spec.path);
            setAutoResumeLabel(null);
            break;
          } catch (e) {
            const aborted =
              stopRequestedRef.current ||
              (e instanceof Error && e.name === "AbortError");
            const message = aborted
              ? "Stopped. Completed files are kept — resume when ready."
              : e instanceof Error
                ? e.message
                : `Could not generate ${spec.path}.`;
            const partial =
              e instanceof Error && "partial" in e
                ? (e as { partial?: SequenceState["partial"] }).partial
                : null;
            const decision = autoResumeDecision({
              path: spec.path,
              attemptsUsed: autoAttempts,
              message,
              partial,
              aborted,
              status:
                e instanceof Error && "status" in e
                  ? (e as { status?: number }).status
                  : null,
              kind:
                e instanceof Error && "kind" in e
                  ? (e as { kind?: string | null }).kind
                  : null,
              tokensReceived:
                e instanceof Error && "tokensReceived" in e
                  ? (e as { tokensReceived?: number | null }).tokensReceived
                  : null,
            });
            state = sequenceFailFile(state, spec.path, message, partial);
            if (decision.action === "auto-resume") {
              autoAttempts = decision.attempt;
              // Keep the partial for continuation; don't flash the
              // failed state / manual Resume while auto-retrying.
              state = { ...state, failedPath: null, error: null };
              setSequence(state);
              setAutoResumeLabel(decision.label);
              if (await autoResumePause(decision.delayMs)) continue;
              // Stopped during the pause: surface manual Resume.
              state = sequenceFailFile(
                state,
                spec.path,
                "Stopped. Completed files are kept — resume when ready.",
                partial,
              );
              setSequence(state);
              setAutoResumeLabel(null);
              setError(
                `${spec.path} stopped. Completed files are kept — resume when ready.`,
              );
              return;
            }
            setSequence(state);
            setAutoResumeLabel(null);
            setError(
              decision.reason === "exhausted"
                ? `${spec.path} failed after ${autoAttempts} auto-continue attempts: ${message}`
                : `${spec.path} failed: ${message}`,
            );
            return;
          }
        }
      }
      if (!isSequenceComplete(state)) return;
      // Whole-sequence save: auto-retry transient failures too.
      let saveAttempts = 0;
      for (;;) {
        const response = await fetch("/api/ai/generate-complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            projectId,
            model: modelChoice,
            files: state.completed,
          }),
        }).catch(() => null);
        const data = response
          ? ((await response.json().catch(() => null)) as
              | { ok: boolean; error?: string; [key: string]: unknown }
              | null)
          : null;
        if (data?.ok) {
          setFiles(data.files as ProjectFileSummary[]);
          const notes = (data.notes as string[] | undefined) ?? [];
          setNotice(
            `Website generated file by file — version ${data.versionNumber as number}, ${(data.files as unknown[]).length} files.${notes.length ? ` Notes: ${notes.join(" ")}` : ""}`,
          );
          setSequence(null);
          setAutoResumeLabel(null);
          router.refresh();
          return;
        }
        const message =
          data?.error ?? "Could not save the generated files. Please retry.";
        const decision = autoResumeDecision({
          path: "saving your website",
          attemptsUsed: saveAttempts,
          message,
          aborted: stopRequestedRef.current,
          status: response?.status ?? null,
        });
        if (decision.action !== "auto-resume") {
          // All files are complete, so Resume re-runs only the save.
          setSequence({
            ...state,
            failedPath: state.completed.at(-1)?.path ?? null,
            error: message,
          });
          setAutoResumeLabel(null);
          setError(message);
          return;
        }
        saveAttempts = decision.attempt;
        setAutoResumeLabel(decision.label);
        if (!(await autoResumePause(decision.delayMs))) {
          setSequence({
            ...state,
            failedPath: state.completed.at(-1)?.path ?? null,
            error: "Stopped before saving.",
          });
          setAutoResumeLabel(null);
          setError(
            "Stopped before saving. Completed files are kept — resume when ready.",
          );
          return;
        }
      }
    } catch (e) {
      setAutoResumeLabel(null);
      setError(e instanceof Error ? e.message : "Generation failed.");
    } finally {
      abortRef.current = null;
      setBusy(null);
    }
  }

  return (
    <Card className="mt-8 border-accent/40 shadow-[0_24px_60px_-28px_rgb(139_124_255/0.5)]">
      <CardContent className="pt-6">
        <p className="flex items-center gap-2 font-medium">
          <Sparkles className="size-4 text-accent" aria-hidden="true" />
          AI planning &amp; generation
        </p>

        {!aiConfigured && (
          <p className="mt-3 flex items-start gap-2 rounded-[10px] border border-border bg-elevated px-4 py-3 text-sm text-muted-foreground">
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            AI generation isn&apos;t configured on the server yet — the Gemini
            API key still needs to be added (docs/03-gemini-setup.md). Your
            brief and projects are safe; planning unlocks once the key is set.
          </p>
        )}

        {!hasPrompt ? (
          <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
            Add a brief describing your website in{" "}
            <a href="#project-details" className="text-accent underline">
              Project details
            </a>{" "}
            below first — the AI plans from your words.
          </p>
        ) : (
          <>
            <ModelPicker
              id="ai-panel-model"
              value={modelChoice}
              onChange={setModelChoice}
              disabled={busy !== null || !aiConfigured}
              className="mt-4 max-w-md"
            />
            <div className="mt-4 flex flex-wrap gap-3">
              <Button
                type="button"
                onClick={runPlan}
                disabled={busy !== null || !aiConfigured}
              >
                {busy === "plan" ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                ) : plan ? (
                  <RefreshCw className="size-4" aria-hidden="true" />
                ) : (
                  <Sparkles className="size-4" aria-hidden="true" />
                )}
                {busy === "plan"
                  ? "Planning… this can take up to a minute"
                  : plan
                    ? "Regenerate plan"
                    : "Generate plan"}
              </Button>
              {plan && (
                <Button
                  type="button"
                  onClick={() => (usesFileByFile(modelChoice) ? void runGenerateFileByFile() : void runGenerate())}
                  disabled={busy !== null || !aiConfigured}
                >
                  {busy === "generate" ? (
                    <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Wand2 className="size-4" aria-hidden="true" />
                  )}
                  {busy === "generate"
                    ? "Generating your website… this can take up to a minute"
                    : files.length
                      ? "Regenerate website"
                      : "Approve plan & generate website"}
                </Button>
              )}
            </div>
            {busy && (
              <p className="mt-3 text-sm text-muted-foreground" role="status">
                {sequence
                  ? "Generating file by file — watch the code arrive live. Keep this tab open."
                  : "The AI is working — real generation, no fake progress bar. Keep this tab open."}
              </p>
            )}
          </>
        )}

        {sequence && (
          <div className="mt-4 rounded-[12px] border border-border bg-elevated p-4">
            <ol className="space-y-1.5 text-sm">
              {FILE_SEQUENCE.map((spec) => {
                const done = sequence.completed.some((f) => f.path === spec.path);
                const active = sequence.currentPath === spec.path;
                const failed = sequence.failedPath === spec.path;
                return (
                  <li key={spec.path} className="flex items-center gap-2 font-mono text-xs">
                    {done ? (
                      <CheckCircle2 className="size-4 text-mint" aria-hidden="true" />
                    ) : active ? (
                      <Loader2 className="size-4 animate-spin text-accent" aria-hidden="true" />
                    ) : failed ? (
                      <AlertCircle className="size-4 text-red-300" aria-hidden="true" />
                    ) : (
                      <span className="size-4 rounded-full border border-border" aria-hidden="true" />
                    )}
                    <span className={done ? "text-muted-foreground" : ""}>{spec.path}</span>
                    {spec.templated && <span className="text-muted-foreground">(templated)</span>}
                    {active && <span className="text-muted-foreground">streaming…</span>}
                  </li>
                );
              })}
            </ol>
            {(sequence.currentPath || sequence.streamingText) && (
              <pre
                ref={streamPaneRef}
                className="mt-3 max-h-72 overflow-auto rounded-[10px] border border-border bg-panel p-3 font-mono text-[11px] leading-relaxed whitespace-pre-wrap"
                aria-label={`Live code for ${sequence.currentPath ?? "current file"}`}
              >
                {sequence.streamingText || "Waiting for first tokens…"}
              </pre>
            )}
            {autoResumeLabel && (
              <p className="mt-3 flex items-center gap-2 text-sm text-muted-foreground" role="status">
                <Loader2 className="size-4 animate-spin text-accent" aria-hidden="true" />
                {autoResumeLabel}
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-3">
              {busy === "generate" && (
                <Button type="button" variant="secondary" onClick={stopGeneration}>
                  Stop
                </Button>
              )}
              {sequence.failedPath && busy === null && (
                <Button type="button" onClick={() => void runGenerateFileByFile(sequence)}>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  {sequence.partial
                    ? `Resume ${sequence.failedPath} (continue partial)`
                    : `Resume from ${sequence.failedPath}`}
                </Button>
              )}
            </div>
          </div>
        )}

        {error && (
          <p
            className="mt-4 flex items-start gap-2 rounded-[10px] border border-red-500/40 bg-red-500/10 px-4 py-3 text-sm text-red-200"
            role="alert"
          >
            <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}
        {notice && (
          <p
            className="mt-4 flex items-start gap-2 rounded-[10px] border border-mint/40 bg-mint/10 px-4 py-3 text-sm"
            role="status"
          >
            <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-mint" aria-hidden="true" />
            {notice}
          </p>
        )}

        {plan && (
          <div className="mt-6 space-y-5">
            <div>
              <h3 className="text-balance text-2xl font-semibold tracking-tight">{plan.siteName}</h3>
              <p className="mt-1 text-muted-foreground">{plan.tagline}</p>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                {plan.summary}
              </p>
              <p className="mt-2 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Audience:</span>{" "}
                {plan.audience}
              </p>
            </div>

            <div>
              <h4 className="font-medium">Sections</h4>
              <ol className="mt-2 space-y-2">
                {plan.sections.map((section, i) => (
                  <li
                    key={`${section.name}-${i}`}
                    className="rounded-[12px] border border-border bg-elevated px-4 py-3 transition-colors duration-200 hover:border-accent/40"
                  >
                    <p className="font-medium">
                      {i + 1}. {section.name}
                    </p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {section.purpose}
                    </p>
                    <p className="mt-1 text-sm leading-relaxed">{section.content}</p>
                  </li>
                ))}
              </ol>
            </div>

            <div>
              <h4 className="font-medium">Design direction</h4>
              <p className="mt-1 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                {plan.design.direction}
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                {plan.design.colors.map((color) => (
                  <div key={`${color.name}-${color.hex}`} className="w-28">
                    <div
                      className="h-11 rounded-[10px] border border-white/15 shadow-inner transition-transform duration-200 hover:scale-[1.03]"
                      style={{ backgroundColor: color.hex }}
                      aria-hidden="true"
                    />
                    <p className="mt-1 text-xs font-medium">{color.name}</p>
                    <p className="font-mono text-[11px] text-muted-foreground">
                      {color.hex}
                    </p>
                    <p className="text-[11px] text-muted-foreground">{color.usage}</p>
                  </div>
                ))}
              </div>
              <p className="mt-3 text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Typography:</span>{" "}
                {plan.design.typography}
              </p>
            </div>

            <div>
              <h4 className="font-medium">Features</h4>
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {plan.features.map((feature) => (
                  <li key={feature}>{feature}</li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {files.length > 0 && (
          <div className="mt-6">
            <h4 className="flex items-center gap-2 font-medium">
              <FileCode2 className="size-4 text-mint" aria-hidden="true" />
              Generated files ({files.length})
              {status === "ready" && (
                <span className="font-mono text-[11px] text-mint">ready</span>
              )}
            </h4>
            <ul className="mt-2 divide-y divide-border overflow-hidden rounded-[12px] border border-border bg-elevated">
              {files.map((file) => (
                <li
                  key={file.path}
                  className="flex min-h-10 items-center justify-between px-4 py-2 font-mono text-xs transition-colors duration-150 hover:bg-panel"
                >
                  <span>{file.path}</span>
                  <span className="text-muted-foreground">
                    {formatSize(file.size)}
                  </span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-muted-foreground">
              These are real React/TypeScript files saved to your project.
              Open the workspace to see a live preview beside the code —
              edits preview instantly and save as a new version.
            </p>
            <div className="mt-4 flex flex-wrap gap-3">
              <Button asChild variant="mint">
                <Link href={`/dashboard/projects/${projectId}/workspace`}>
                  <Eye className="size-4" aria-hidden="true" />
                  Open workspace / Preview
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <a href={`/api/projects/${projectId}/export`} download>
                  <Download className="size-4" aria-hidden="true" />
                  Export ZIP
                </a>
              </Button>
            </div>
            <p className="mt-2 text-xs text-muted-foreground">
              The ZIP is a runnable Vite + React project: unzip, then
              <span className="font-mono"> npm install</span> and
              <span className="font-mono"> npm run dev</span>.
            </p>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

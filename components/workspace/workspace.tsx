"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  SandpackPreview,
  SandpackProvider,
  useSandpack,
} from "@codesandbox/sandpack-react";
import {
  ArrowLeft,
  CheckCircle2,
  Code2,
  Eye,
  FileCode2,
  Files,
  Loader2,
  Monitor,
  RefreshCw,
  Save,
  Send,
  Smartphone,
  Sparkles,
  Tablet,
} from "lucide-react";
import { saveProjectFilesAction } from "@/actions/workspace";
import { StatusBadge } from "@/components/projects/project-ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ChatMessage } from "./chat-types";
import type { ProjectStatus } from "@/lib/validations/project";
import {
  monacoLanguageForPath,
  sandpackDependencies,
  SANDPACK_ENTRY,
  toSandpackFiles,
  type WorkspaceFile,
} from "@/lib/workspace/sandpack";

// Monaco loads its editor from a CDN in the browser; never SSR it.
const Editor = dynamic(() => import("@monaco-editor/react"), {
  ssr: false,
  loading: () => (
    <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
      <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
      Loading editor…
    </div>
  ),
});

type Device = "desktop" | "tablet" | "mobile";
type MobileTab = "preview" | "code" | "files" | "ai";

const DEVICE_WIDTH: Record<Device, string> = {
  desktop: "100%",
  tablet: "768px",
  mobile: "390px",
};

function RefreshPreviewButton() {
  const { sandpack } = useSandpack();
  return (
    <Button
      type="button"
      variant="secondary"
      size="sm"
      onClick={() => void sandpack.runSandpack()}
      title="Reload the preview"
    >
      <RefreshCw className="size-4" aria-hidden="true" />
      <span className="hidden sm:inline">Refresh</span>
    </Button>
  );
}

function PreviewStatus({
  onFixWithAi,
  aiBusy,
  fixBlockedReason,
}: {
  onFixWithAi: (errorMessage: string) => void;
  aiBusy: boolean;
  fixBlockedReason: string | null;
}) {
  const { sandpack } = useSandpack();
  if (sandpack.error) {
    const errorText = sandpack.error.path
      ? `${sandpack.error.message} (${sandpack.error.path})`
      : sandpack.error.message;
    return (
      <div
        className="flex flex-wrap items-center gap-3 border-t border-red-500/40 bg-red-500/10 px-4 py-2"
        role="alert"
      >
        <p className="min-w-0 flex-1 font-mono text-xs text-red-200">
          Preview error: {errorText}
        </p>
        <Button
          type="button"
          size="sm"
          disabled={aiBusy || fixBlockedReason !== null}
          title={fixBlockedReason ?? "Ask the AI to fix this preview error"}
          onClick={() => onFixWithAi(errorText)}
        >
          {aiBusy ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Sparkles className="size-4" aria-hidden="true" />
          )}
          {aiBusy ? "Fixing…" : "Fix with AI"}
        </Button>
        {fixBlockedReason && (
          <p className="w-full text-xs text-red-200/80">{fixBlockedReason}</p>
        )}
      </div>
    );
  }
  if (sandpack.status === "initial" || sandpack.status === "idle") {
    return (
      <p className="flex items-center gap-2 border-t border-border bg-panel px-4 py-2 text-xs text-muted-foreground" role="status">
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
        Building your preview in its isolated sandbox…
      </p>
    );
  }
  return null;
}

const AI_SUGGESTIONS = [
  "Make the hero dark",
  "Add a pricing section",
  "Make it more colorful",
];

export function Workspace({
  projectId,
  projectName,
  status,
  initialFiles,
  initialMessages,
}: {
  projectId: string;
  projectName: string;
  status: ProjectStatus;
  initialFiles: WorkspaceFile[];
  initialMessages: ChatMessage[];
}) {
  // File list is state: AI edits can add new files.
  const [filePaths, setFilePaths] = useState<string[]>(() =>
    initialFiles.map((f) => f.path).sort((a, b) => a.localeCompare(b)),
  );
  const sorted = useMemo(
    () => filePaths.map((path) => ({ path })),
    [filePaths],
  );
  // `saved` is the last persisted content; `drafts` is editor state.
  // The preview renders drafts, so edits show live before saving.
  const [saved, setSaved] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialFiles.map((f) => [f.path, f.content])),
  );
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(initialFiles.map((f) => [f.path, f.content])),
  );
  const [activePath, setActivePath] = useState<string>(
    sorted.find((f) => f.path === "src/App.tsx")?.path ?? sorted[0]?.path ?? "",
  );
  const [device, setDevice] = useState<Device>("desktop");
  const [tab, setTab] = useState<MobileTab>("preview");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [leftView, setLeftView] = useState<"files" | "ai">("ai");
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [instruction, setInstruction] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastFailed, setLastFailed] = useState<{
    kind: "edit" | "repair";
    text: string;
  } | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = chatScrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, aiBusy, leftView]);

  const dirtyPaths = sorted
    .map((f) => f.path)
    .filter((path) => drafts[path] !== saved[path]);
  const isDirty = dirtyPaths.length > 0;

  useEffect(() => {
    if (!isDirty) return;
    const handler = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  const draftFiles = useMemo(
    () => sorted.map((f) => ({ path: f.path, content: drafts[f.path] ?? "" })),
    [sorted, drafts],
  );
  const sandpackFiles = useMemo(
    () => toSandpackFiles(draftFiles),
    [draftFiles],
  );
  const dependencies = useMemo(
    () => sandpackDependencies(draftFiles),
    [draftFiles],
  );

  async function handleSave() {
    if (!isDirty || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = await saveProjectFilesAction(
        projectId,
        dirtyPaths.map((path) => ({ path, content: drafts[path] ?? "" })),
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const nextSaved = { ...saved };
      const nextDrafts = { ...drafts };
      for (const file of result.saved) {
        nextSaved[file.path] = file.content;
        nextDrafts[file.path] = file.content;
      }
      setSaved(nextSaved);
      setDrafts(nextDrafts);
      setNotice(
        `Saved as version ${result.versionNumber}.${
          result.notes.length ? ` ${result.notes.join(" ")}` : ""
        }`,
      );
    } catch {
      setError("Saving failed unexpectedly. Your edits are still in the editor — try again.");
    } finally {
      setSaving(false);
    }
  }

  const aiBlockedReason = isDirty
    ? "You have unsaved manual edits. Save them first so the AI edit doesn't overwrite your work."
    : null;

  async function sendAi(kind: "edit" | "repair", text: string) {
    const trimmed = text.trim();
    if (!trimmed || aiBusy) return;
    if (aiBlockedReason) {
      setAiError(aiBlockedReason);
      setLeftView("ai");
      setTab("ai");
      return;
    }
    setAiBusy(true);
    setAiError(null);
    setLastFailed(null);
    setNotice(null);
    const userMessage: ChatMessage = {
      id: `local-${Date.now()}`,
      role: "user",
      content:
        kind === "repair" ? `Fix this preview error: ${trimmed}` : trimmed,
    };
    setMessages((prev) => [...prev, userMessage]);
    try {
      const response = await fetch(`/api/ai/${kind}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          kind === "repair"
            ? { projectId, errorMessage: trimmed }
            : { projectId, instruction: trimmed },
        ),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        summary?: string;
        versionNumber?: number;
        usedFallback?: boolean;
        notes?: string[];
        changedPaths?: string[];
        files?: { path: string; content: string }[];
      } | null;
      if (!response.ok || !data?.ok) {
        throw new Error(
          data?.error ??
            "The AI edit failed. Your previous version is unchanged — try again.",
        );
      }
      const changedFiles = data.files ?? [];
      setSaved((prev) => ({
        ...prev,
        ...Object.fromEntries(changedFiles.map((f) => [f.path, f.content])),
      }));
      setDrafts((prev) => ({
        ...prev,
        ...Object.fromEntries(changedFiles.map((f) => [f.path, f.content])),
      }));
      setFilePaths((prev) =>
        [...new Set([...prev, ...changedFiles.map((f) => f.path)])].sort(
          (a, b) => a.localeCompare(b),
        ),
      );
      if (changedFiles.length > 0) setActivePath(changedFiles[0].path);
      setMessages((prev) => [
        ...prev,
        {
          id: `local-${Date.now()}-assistant`,
          role: "assistant",
          content: `${data.summary ?? "Done."} (version ${data.versionNumber})${
            data.usedFallback ? " A fallback AI model was used." : ""
          }${data.notes?.length ? ` ${data.notes.join(" ")}` : ""}`,
          changedPaths: data.changedPaths ?? changedFiles.map((f) => f.path),
        },
      ]);
      if (kind === "edit") setInstruction("");
    } catch (err) {
      setAiError(
        err instanceof Error
          ? err.message
          : "The AI edit failed. Your previous version is unchanged — try again.",
      );
      setLastFailed({ kind, text: trimmed });
    } finally {
      setAiBusy(false);
    }
  }

  const deviceButton = (value: Device, label: string, Icon: typeof Monitor) => (
    <button
      type="button"
      onClick={() => setDevice(value)}
      aria-pressed={device === value}
      title={`${label} preview width`}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-xs font-medium transition-colors",
        device === value
          ? "bg-elevated text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      <span className="hidden md:inline">{label}</span>
    </button>
  );

  const tabButton = (value: MobileTab, label: string, Icon: typeof Eye) => (
    <button
      type="button"
      onClick={() => {
        setTab(value);
        if (value === "files" || value === "ai") setLeftView(value);
      }}
      aria-pressed={tab === value}
      className={cn(
        "inline-flex flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 py-2 text-sm font-medium transition-colors",
        tab === value
          ? "bg-elevated text-foreground"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
      {value === "code" && isDirty && (
        <span className="size-2 rounded-full bg-accent" aria-label="unsaved changes" />
      )}
    </button>
  );

  return (
    <SandpackProvider
      template="react-ts"
      theme="dark"
      files={sandpackFiles}
      customSetup={{ entry: SANDPACK_ENTRY, dependencies }}
      options={{ autorun: true, recompileMode: "delayed", recompileDelay: 600 }}
    >
      <div className="flex h-full min-h-0 flex-1 flex-col">
        {/* Header */}
        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-panel px-4 py-3">
          <Link
            href={`/dashboard/projects/${projectId}`}
            className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            Project
          </Link>
          <h1 className="min-w-0 truncate text-lg font-semibold">{projectName}</h1>
          <StatusBadge status={status} />
          {isDirty && (
            <span className="inline-flex items-center gap-1.5 text-xs text-accent" role="status">
              <span className="size-2 rounded-full bg-accent" aria-hidden="true" />
              Unsaved changes ({dirtyPaths.length}{" "}
              {dirtyPaths.length === 1 ? "file" : "files"})
            </span>
          )}
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <div
              className="flex items-center gap-1 rounded-[10px] border border-border bg-background p-1"
              role="group"
              aria-label="Preview device width"
            >
              {deviceButton("desktop", "Desktop", Monitor)}
              {deviceButton("tablet", "Tablet", Tablet)}
              {deviceButton("mobile", "Mobile", Smartphone)}
            </div>
            <RefreshPreviewButton />
            <Button
              type="button"
              size="sm"
              onClick={handleSave}
              disabled={!isDirty || saving}
            >
              {saving ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Save className="size-4" aria-hidden="true" />
              )}
              {saving ? "Saving…" : "Save changes"}
            </Button>
          </div>
        </div>

        {error && (
          <p className="border-b border-red-500/40 bg-red-500/10 px-4 py-2 text-sm text-red-200" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="flex items-center gap-2 border-b border-mint/40 bg-mint/10 px-4 py-2 text-sm" role="status">
            <CheckCircle2 className="size-4 shrink-0 text-mint" aria-hidden="true" />
            {notice}
          </p>
        )}

        {/* Mobile tabs */}
        <div className="flex gap-1 border-b border-border bg-panel p-2 lg:hidden" role="group" aria-label="Workspace panels">
          {tabButton("preview", "Preview", Eye)}
          {tabButton("code", "Code", Code2)}
          {tabButton("files", "Files", Files)}
          {tabButton("ai", "AI", Sparkles)}
        </div>

        {/* Panels */}
        <div className="grid min-h-0 flex-1 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
          {/* Left column: Files | AI Chat */}
          <section
            aria-label={leftView === "ai" ? "AI chat" : "Project files"}
            className={cn(
              "min-h-[60dvh] flex-col border-r border-border bg-panel lg:min-h-0",
              tab === "files" || tab === "ai" ? "flex" : "hidden lg:flex",
            )}
          >
            <div
              className="flex gap-1 border-b border-border p-2"
              role="group"
              aria-label="Files or AI chat"
            >
              {(
                [
                  ["files", "Files", Files],
                  ["ai", "AI Chat", Sparkles],
                ] as const
              ).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setLeftView(value)}
                  aria-pressed={leftView === value}
                  className={cn(
                    "inline-flex flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 py-1.5 text-xs font-medium transition-colors",
                    leftView === value
                      ? "bg-elevated text-foreground"
                      : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  {label}
                </button>
              ))}
            </div>

            {leftView === "files" ? (
              <nav aria-label="Project files" className="min-h-0 flex-1 overflow-y-auto p-2">
                <ul className="space-y-0.5">
                  {sorted.map((file) => {
                    const depth = file.path.split("/").length - 1;
                    const dirty = drafts[file.path] !== saved[file.path];
                    return (
                      <li key={file.path}>
                        <button
                          type="button"
                          onClick={() => {
                            setActivePath(file.path);
                            setTab("code");
                          }}
                          aria-current={activePath === file.path || undefined}
                          className={cn(
                            "flex w-full items-center gap-2 rounded-[8px] px-2 py-1.5 text-left font-mono text-xs transition-colors",
                            activePath === file.path
                              ? "bg-elevated text-foreground"
                              : "text-muted-foreground hover:bg-elevated/60 hover:text-foreground",
                          )}
                          style={{ paddingLeft: `${8 + depth * 14}px` }}
                        >
                          <FileCode2 className="size-3.5 shrink-0" aria-hidden="true" />
                          <span className="min-w-0 flex-1 truncate">{file.path}</span>
                          {dirty && (
                            <span className="size-2 shrink-0 rounded-full bg-accent" aria-label="unsaved" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                </ul>
                <p className="px-2 pb-1 pt-4 text-[11px] leading-relaxed text-muted-foreground">
                  Preview runs in an isolated sandbox. Edits preview live;
                  Save stores them as a new version.
                </p>
              </nav>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <div
                  ref={chatScrollRef}
                  className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3"
                  aria-live="polite"
                >
                  {messages.length === 0 && (
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      Ask for a change in plain words — the AI edits the
                      files, the preview updates, and each edit is saved
                      as a new version.
                    </p>
                  )}
                  {messages.map((message) => (
                    <div
                      key={message.id}
                      className={cn(
                        "rounded-[10px] px-3 py-2 text-sm leading-relaxed",
                        message.role === "user"
                          ? "ml-6 bg-accent/15 text-foreground"
                          : "mr-6 bg-elevated text-foreground",
                      )}
                    >
                      <p className="whitespace-pre-wrap break-words">{message.content}</p>
                      {message.changedPaths && message.changedPaths.length > 0 && (
                        <p className="mt-2 flex flex-wrap gap-1">
                          {message.changedPaths.map((path) => (
                            <button
                              key={path}
                              type="button"
                              onClick={() => {
                                setActivePath(path);
                                setTab("code");
                              }}
                              className="rounded-full border border-border bg-panel px-2 py-0.5 font-mono text-[11px] text-muted-foreground transition-colors hover:text-foreground"
                            >
                              {path}
                            </button>
                          ))}
                        </p>
                      )}
                    </div>
                  ))}
                  {aiBusy && (
                    <p className="mr-6 flex items-center gap-2 rounded-[10px] bg-elevated px-3 py-2 text-sm text-muted-foreground" role="status">
                      <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      Weaving your change… free AI models can take up to a minute.
                    </p>
                  )}
                  {aiError && (
                    <div className="rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-200" role="alert">
                      <p className="break-words">{aiError}</p>
                      {lastFailed && (
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          className="mt-2"
                          disabled={aiBusy}
                          onClick={() => void sendAi(lastFailed.kind, lastFailed.text)}
                        >
                          <RefreshCw className="size-4" aria-hidden="true" />
                          Retry
                        </Button>
                      )}
                    </div>
                  )}
                </div>
                <div className="border-t border-border p-3">
                  <div className="mb-2 flex flex-wrap gap-1.5">
                    {AI_SUGGESTIONS.map((suggestion) => (
                      <button
                        key={suggestion}
                        type="button"
                        disabled={aiBusy}
                        onClick={() => void sendAi("edit", suggestion)}
                        className="rounded-full border border-border px-2.5 py-1 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-50"
                      >
                        {suggestion}
                      </button>
                    ))}
                  </div>
                  {aiBlockedReason && (
                    <p className="mb-2 text-xs text-accent" role="status">
                      {aiBlockedReason}
                    </p>
                  )}
                  <div className="flex items-end gap-2">
                    <label className="sr-only" htmlFor="ai-instruction">
                      Describe the change
                    </label>
                    <textarea
                      id="ai-instruction"
                      value={instruction}
                      onChange={(event) => setInstruction(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          void sendAi("edit", instruction);
                        }
                      }}
                      rows={2}
                      maxLength={2000}
                      placeholder="Describe a change… e.g. make the hero headline bigger"
                      className="min-h-10 flex-1 resize-none rounded-[10px] border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-accent/60"
                    />
                    <Button
                      type="button"
                      size="sm"
                      disabled={aiBusy || instruction.trim().length < 3}
                      onClick={() => void sendAi("edit", instruction)}
                      title="Send to AI"
                    >
                      {aiBusy ? (
                        <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                      ) : (
                        <Send className="size-4" aria-hidden="true" />
                      )}
                      <span className="hidden sm:inline">Send</span>
                    </Button>
                  </div>
                </div>
              </div>
            )}
          </section>

          {/* Editor */}
          <section
            aria-label={`Code editor: ${activePath}`}
            className={cn(
              "min-h-[50dvh] flex-col border-r border-border bg-[#0d1117] lg:min-h-0",
              tab === "code" ? "flex" : "hidden lg:flex",
            )}
          >
            <p className="flex items-center gap-2 border-b border-border bg-panel px-4 py-2 font-mono text-xs text-muted-foreground">
              {activePath}
              {drafts[activePath] !== saved[activePath] && (
                <span className="size-2 rounded-full bg-accent" aria-label="unsaved changes in this file" />
              )}
            </p>
            <div className="min-h-0 flex-1">
              <Editor
                path={activePath}
                language={monacoLanguageForPath(activePath)}
                value={drafts[activePath] ?? ""}
                theme="vs-dark"
                onChange={(value) =>
                  setDrafts((prev) => ({ ...prev, [activePath]: value ?? "" }))
                }
                options={{
                  fontFamily: "var(--font-jetbrains-mono), monospace",
                  fontSize: 13,
                  minimap: { enabled: false },
                  scrollBeyondLastLine: false,
                  automaticLayout: true,
                  tabSize: 2,
                  wordWrap: "on",
                }}
              />
            </div>
          </section>

          {/* Preview — generated code runs only inside Sandpack's iframe */}
          <section
            aria-label="Live preview"
            className={cn(
              "min-h-[60dvh] flex-col bg-elevated/40 lg:min-h-0",
              tab === "preview" ? "flex" : "hidden lg:flex",
            )}
          >
            <div className="flex min-h-0 flex-1 justify-center overflow-auto p-0 sm:p-3">
              <div
                className="flex min-h-0 w-full flex-col overflow-hidden bg-white shadow-lg transition-[max-width] duration-300 sm:rounded-[10px]"
                style={{ maxWidth: DEVICE_WIDTH[device] }}
              >
                <SandpackPreview
                  showNavigator={false}
                  showOpenInCodeSandbox={false}
                  showRefreshButton={false}
                  style={{ flex: 1, minHeight: 0, height: "100%" }}
                />
              </div>
            </div>
            <PreviewStatus
              onFixWithAi={(errorMessage) => void sendAi("repair", errorMessage)}
              aiBusy={aiBusy}
              fixBlockedReason={aiBlockedReason}
            />
          </section>
        </div>
      </div>
    </SandpackProvider>
  );
}

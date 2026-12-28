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
  Download,
  Eye,
  FileCode2,
  Files,
  History,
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
import { restoreVersionAction } from "@/actions/versions";
import { StatusBadge } from "@/components/projects/project-ui";
import { ModelPicker, useModelChoice } from "@/components/ai/model-picker";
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
import {
  formatVersionLabel,
  type VersionSummary,
} from "@/lib/workspace/versions";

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
type MobileTab = "preview" | "code" | "files" | "ai" | "versions";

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

/** Skeleton overlay while Sandpack builds — never a blank white pane. */
function PreviewBuildingOverlay() {
  const { sandpack } = useSandpack();
  if (sandpack.status !== "initial" && sandpack.status !== "idle") return null;
  return (
    <div
      className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-panel px-6 text-center"
      role="status"
    >
      <Loader2 className="size-6 animate-spin text-accent" aria-hidden="true" />
      <p className="text-sm font-medium text-foreground">Building preview…</p>
      <p className="max-w-xs text-xs leading-relaxed text-muted-foreground">
        Your website is compiling in its isolated sandbox. This takes a few
        seconds the first time.
      </p>
      <div className="mt-2 w-full max-w-sm space-y-2" aria-hidden="true">
        <div className="h-4 w-2/3 animate-pulse rounded bg-elevated" />
        <div className="h-4 w-full animate-pulse rounded bg-elevated" />
        <div className="h-24 w-full animate-pulse rounded-[10px] bg-elevated" />
      </div>
    </div>
  );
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
  initialVersions,
}: {
  projectId: string;
  projectName: string;
  status: ProjectStatus;
  initialFiles: WorkspaceFile[];
  initialMessages: ChatMessage[];
  initialVersions: VersionSummary[];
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
  const [leftView, setLeftView] = useState<"files" | "ai" | "versions">("ai");
  const [messages, setMessages] = useState<ChatMessage[]>(initialMessages);
  const [instruction, setInstruction] = useState("");
  const [aiBusy, setAiBusy] = useState(false);
  const [modelChoice, setModelChoice] = useModelChoice();
  const [aiError, setAiError] = useState<string | null>(null);
  const [lastFailed, setLastFailed] = useState<{
    kind: "edit" | "repair";
    text: string;
  } | null>(null);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const [versions, setVersions] = useState<VersionSummary[]>(initialVersions);
  const [restoring, setRestoring] = useState<number | null>(null);
  const [pendingRestore, setPendingRestore] = useState<VersionSummary | null>(
    null,
  );
  const restoreDialogRef = useRef<HTMLDialogElement>(null);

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
      setVersions((prev) => [
        {
          versionNumber: result.versionNumber,
          summary: `Manual edit: ${result.saved.map((f) => f.path).join(", ")}`,
          createdAt: new Date().toISOString(),
          fileCount: filePaths.length,
        },
        ...prev.filter((v) => v.versionNumber !== result.versionNumber),
      ]);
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
            ? { projectId, errorMessage: trimmed, model: modelChoice }
            : { projectId, instruction: trimmed, model: modelChoice },
        ),
      });
      const data = (await response.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        summary?: string;
        versionNumber?: number;
        usedFallback?: boolean;
        fallbackNotice?: string | null;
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
      if (typeof data.versionNumber === "number") {
        const versionNumber = data.versionNumber;
        setVersions((prev) => [
          {
            versionNumber,
            summary:
              kind === "repair"
                ? "AI repair: fixed preview error"
                : `AI edit: ${trimmed.slice(0, 120)}`,
            createdAt: new Date().toISOString(),
            fileCount: new Set([
              ...filePaths,
              ...changedFiles.map((f) => f.path),
            ]).size,
          },
          ...prev.filter((v) => v.versionNumber !== versionNumber),
        ]);
      }
      setMessages((prev) => [
        ...prev,
        {
          id: `local-${Date.now()}-assistant`,
          role: "assistant",
          content: `${data.summary ?? "Done."} (version ${data.versionNumber})${
            data.fallbackNotice ? ` ${data.fallbackNotice}` : ""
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

  const restoreBlockedReason = isDirty
    ? "You have unsaved manual edits. Save them first so restoring doesn't overwrite your work."
    : null;

  async function handleRestore(version: VersionSummary) {
    if (restoring !== null) return;
    if (restoreBlockedReason) {
      setError(restoreBlockedReason);
      return;
    }
    setRestoring(version.versionNumber);
    setError(null);
    setNotice(null);
    try {
      const result = await restoreVersionAction(
        projectId,
        version.versionNumber,
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      const restored = Object.fromEntries(
        result.files.map((f) => [f.path, f.content]),
      );
      setSaved(restored);
      setDrafts(restored);
      setFilePaths(
        result.files.map((f) => f.path).sort((a, b) => a.localeCompare(b)),
      );
      setActivePath((prev) =>
        result.files.some((f) => f.path === prev)
          ? prev
          : (result.files.find((f) => f.path === "src/App.tsx")?.path ??
            result.files[0]?.path ??
            ""),
      );
      setVersions((prev) => [
        result.version,
        ...prev.filter(
          (v) => v.versionNumber !== result.version.versionNumber,
        ),
      ]);
      setNotice(
        `Restored version ${version.versionNumber} as version ${result.version.versionNumber}.${
          result.notes.length ? ` ${result.notes.join(" ")}` : ""
        }`,
      );
      setTab("preview");
    } catch {
      setError(
        "Restoring failed unexpectedly. Your current files are unchanged — try again.",
      );
    } finally {
      setRestoring(null);
      setPendingRestore(null);
    }
  }

  const deviceButton = (value: Device, label: string, Icon: typeof Monitor) => (
    <button
      type="button"
      onClick={() => setDevice(value)}
      aria-pressed={device === value}
      title={`${label} preview width`}
      className={cn(
        "inline-flex min-h-9 items-center gap-1.5 rounded-[8px] px-2.5 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.97]",
        device === value
          ? "bg-elevated text-foreground shadow-[inset_0_0_0_1px_rgb(139_124_255/0.45)]"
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
        if (value === "files" || value === "ai" || value === "versions")
          setLeftView(value);
      }}
      aria-pressed={tab === value}
      className={cn(
        "inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-[10px] px-3 py-2 text-sm font-medium transition-all duration-200 active:scale-[0.98]",
        tab === value
          ? "bg-elevated text-foreground shadow-[inset_0_-2px_0_var(--accent)]"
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
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-400/40 bg-amber-400/10 px-2.5 py-1 text-xs font-medium text-amber-200" role="status">
              <span className="size-2 animate-pulse rounded-full bg-amber-300" aria-hidden="true" />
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
            {isDirty ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled
                title="Save your changes first — export downloads the saved files"
              >
                <Download className="size-4" aria-hidden="true" />
                <span className="hidden sm:inline">Export ZIP</span>
              </Button>
            ) : (
              <Button
                asChild
                variant="secondary"
                size="sm"
                title="Download this website as a ZIP"
              >
                <a href={`/api/projects/${projectId}/export`} download>
                  <Download className="size-4" aria-hidden="true" />
                  <span className="hidden sm:inline">Export ZIP</span>
                </a>
              </Button>
            )}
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
          {tabButton("versions", "Versions", History)}
        </div>

        {/* Panels */}
        <div className="grid min-h-0 flex-1 lg:grid-cols-[300px_minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
          {/* Left column: Files | AI Chat | Versions */}
          <section
            aria-label={
              leftView === "ai"
                ? "AI chat"
                : leftView === "versions"
                  ? "Version history"
                  : "Project files"
            }
            className={cn(
              "min-h-[60dvh] flex-col border-r border-border bg-panel lg:min-h-0",
              tab === "files" || tab === "ai" || tab === "versions"
                ? "flex"
                : "hidden lg:flex",
            )}
          >
            <div
              className="flex gap-1 border-b border-border p-2"
              role="group"
              aria-label="Files, AI chat or versions"
            >
              {(
                [
                  ["files", "Files", Files],
                  ["ai", "AI Chat", Sparkles],
                  ["versions", "Versions", History],
                ] as const
              ).map(([value, label, Icon]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setLeftView(value)}
                  aria-pressed={leftView === value}
                  className={cn(
                    "inline-flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-[8px] px-3 py-1.5 text-xs font-medium transition-all duration-200 active:scale-[0.98]",
                    leftView === value
                      ? "bg-elevated text-foreground shadow-[inset_0_-2px_0_var(--accent)]"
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
            ) : leftView === "versions" ? (
              <div className="min-h-0 flex-1 overflow-y-auto p-3">
                <p className="text-sm leading-relaxed text-muted-foreground">
                  Every generation, save and AI edit is kept as a version.
                  Restoring one makes it live again as a new version —
                  nothing in history is ever deleted.
                </p>
                {restoreBlockedReason && (
                  <p className="mt-3 rounded-[10px] border border-accent/40 bg-accent/10 px-3 py-2 text-xs text-accent" role="status">
                    {restoreBlockedReason}
                  </p>
                )}
                {versions.length === 0 ? (
                  <p className="mt-4 text-sm text-muted-foreground">
                    No versions yet. Generate, save or AI-edit the website
                    and its history will appear here.
                  </p>
                ) : (
                  <ul className="mt-3 space-y-2">
                    {versions.map((version, index) => {
                      const isCurrent = index === 0;
                      return (
                        <li
                          key={version.versionNumber}
                          className="rounded-[12px] border border-border bg-elevated px-3.5 py-3 transition-colors duration-200 hover:border-accent/40"
                        >
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            Version {version.versionNumber}
                            {isCurrent && (
                              <span className="rounded-full bg-mint/15 px-2 py-0.5 font-mono text-[11px] text-mint">
                                current
                              </span>
                            )}
                          </p>
                          <p className="mt-1 break-words text-xs leading-relaxed text-muted-foreground">
                            {version.summary}
                          </p>
                          <p className="mt-1 font-mono text-[11px] text-muted-foreground">
                            {new Date(version.createdAt).toLocaleString(
                              "en-IN",
                              {
                                day: "numeric",
                                month: "short",
                                hour: "numeric",
                                minute: "2-digit",
                              },
                            )}{" "}
                            · {version.fileCount}{" "}
                            {version.fileCount === 1 ? "file" : "files"}
                          </p>
                          {!isCurrent && (
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              className="mt-2"
                              disabled={
                                restoring !== null ||
                                restoreBlockedReason !== null
                              }
                              title={
                                restoreBlockedReason ??
                                `Restore version ${version.versionNumber}`
                              }
                              onClick={() => {
                                setPendingRestore(version);
                                restoreDialogRef.current?.showModal();
                              }}
                            >
                              {restoring === version.versionNumber ? (
                                <Loader2
                                  className="size-4 animate-spin"
                                  aria-hidden="true"
                                />
                              ) : (
                                <History className="size-4" aria-hidden="true" />
                              )}
                              {restoring === version.versionNumber
                                ? "Restoring…"
                                : "Restore"}
                            </Button>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            ) : (
              <div className="flex min-h-0 flex-1 flex-col">
                <div className="border-b border-border px-3 py-2.5">
                  <ModelPicker
                    id="workspace-model"
                    value={modelChoice}
                    onChange={setModelChoice}
                    disabled={aiBusy}
                    compact
                  />
                </div>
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
                        "rounded-[14px] px-3.5 py-2.5 text-sm leading-relaxed shadow-[0_10px_24px_-16px_rgb(0_0_0/0.9)]",
                        message.role === "user"
                          ? "ml-8 rounded-br-[4px] border border-accent/30 bg-accent/15 text-foreground"
                          : "mr-8 rounded-bl-[4px] border border-border bg-elevated text-foreground",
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
                              className="min-h-7 rounded-full border border-mint/30 bg-mint/10 px-2.5 py-1 font-mono text-[11px] text-mint transition-all duration-200 hover:border-mint/60 hover:text-foreground"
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
                        className="min-h-9 rounded-full border border-border bg-background/50 px-3 py-1.5 text-xs text-muted-foreground transition-all duration-200 hover:-translate-y-px hover:border-accent/50 hover:text-foreground active:scale-[0.98] disabled:opacity-50"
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
                      className="min-h-11 flex-1 resize-none rounded-[10px] border border-border bg-background px-3 py-2.5 text-sm text-foreground transition-all duration-200 placeholder:text-muted-foreground/70 hover:border-[#35415a] focus:border-accent/70 focus:outline-none focus:ring-4 focus:ring-accent/20"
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
                className="relative flex min-h-0 w-full flex-col overflow-hidden bg-white shadow-[0_24px_60px_-20px_rgb(0_0_0/0.85)] ring-1 ring-white/15 transition-[max-width] duration-300 sm:rounded-[12px]"
                style={{ maxWidth: DEVICE_WIDTH[device] }}
              >
                <PreviewBuildingOverlay />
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

        <dialog
          ref={restoreDialogRef}
          aria-labelledby="restore-version-title"
          className="w-[min(92vw,28rem)] rounded-2xl border border-border bg-panel p-6 text-foreground backdrop:bg-black/70"
          onClose={() => setPendingRestore(null)}
        >
          <h2 id="restore-version-title" className="text-lg font-semibold">
            Restore{" "}
            {pendingRestore
              ? formatVersionLabel(pendingRestore)
              : "this version"}
            ?
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            The live files will be replaced with this version and the
            preview will update. Your current version stays in history,
            so you can restore it back at any time.
          </p>
          <div className="mt-6 flex justify-end gap-3">
            <Button
              type="button"
              variant="secondary"
              disabled={restoring !== null}
              onClick={() => restoreDialogRef.current?.close()}
            >
              Cancel
            </Button>
            <Button
              type="button"
              disabled={restoring !== null || !pendingRestore}
              onClick={() => {
                const version = pendingRestore;
                restoreDialogRef.current?.close();
                if (version) void handleRestore(version);
              }}
            >
              {restoring !== null && (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              )}
              Restore version
            </Button>
          </div>
        </dialog>
      </div>
    </SandpackProvider>
  );
}

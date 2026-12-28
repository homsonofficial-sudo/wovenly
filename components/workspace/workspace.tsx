"use client";

import { useEffect, useMemo, useState } from "react";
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
  Smartphone,
  Tablet,
} from "lucide-react";
import { saveProjectFilesAction } from "@/actions/workspace";
import { StatusBadge } from "@/components/projects/project-ui";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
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
type MobileTab = "preview" | "code" | "files";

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

function PreviewStatus() {
  const { sandpack } = useSandpack();
  if (sandpack.error) {
    return (
      <p className="border-t border-red-500/40 bg-red-500/10 px-4 py-2 font-mono text-xs text-red-200" role="alert">
        Preview error: {sandpack.error.message}
        {sandpack.error.path ? ` (${sandpack.error.path})` : ""}
      </p>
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

export function Workspace({
  projectId,
  projectName,
  status,
  initialFiles,
}: {
  projectId: string;
  projectName: string;
  status: ProjectStatus;
  initialFiles: WorkspaceFile[];
}) {
  const sorted = useMemo(
    () => [...initialFiles].sort((a, b) => a.path.localeCompare(b.path)),
    [initialFiles],
  );
  // `saved` is the last persisted content; `drafts` is editor state.
  // The preview renders drafts, so edits show live before saving.
  const [saved, setSaved] = useState<Record<string, string>>(() =>
    Object.fromEntries(sorted.map((f) => [f.path, f.content])),
  );
  const [drafts, setDrafts] = useState<Record<string, string>>(() =>
    Object.fromEntries(sorted.map((f) => [f.path, f.content])),
  );
  const [activePath, setActivePath] = useState<string>(
    sorted.find((f) => f.path === "src/App.tsx")?.path ?? sorted[0]?.path ?? "",
  );
  const [device, setDevice] = useState<Device>("desktop");
  const [tab, setTab] = useState<MobileTab>("preview");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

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
      onClick={() => setTab(value)}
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
        </div>

        {/* Panels */}
        <div className="grid min-h-0 flex-1 lg:grid-cols-[220px_minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-[minmax(0,1fr)]">
          {/* File tree */}
          <nav
            aria-label="Project files"
            className={cn(
              "min-h-0 overflow-y-auto border-r border-border bg-panel p-2",
              tab !== "files" && "hidden lg:block",
            )}
          >
            <p className="px-2 pb-2 pt-1 font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
              Files
            </p>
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
            <PreviewStatus />
          </section>
        </div>
      </div>
    </SandpackProvider>
  );
}

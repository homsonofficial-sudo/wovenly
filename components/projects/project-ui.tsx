"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Copy, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { cn } from "@/lib/utils";
import type { ProjectStatus } from "@/lib/validations/project";
import {
  createProjectAction,
  deleteProjectAction,
  duplicateProjectAction,
  updateProjectAction,
} from "@/actions/projects";
import { ModelPicker, useModelChoice } from "@/components/ai/model-picker";

const STATUS_STYLES: Record<ProjectStatus, string> = {
  draft: "border-border bg-elevated text-muted-foreground",
  generating: "border-accent/40 bg-accent/10 text-accent",
  ready: "border-mint/40 bg-mint/10 text-mint",
  error: "border-red-500/40 bg-red-500/10 text-red-300",
};

export function StatusBadge({ status }: { status: ProjectStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] font-medium capitalize",
        STATUS_STYLES[status],
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "size-1.5 rounded-full bg-current",
          status === "generating" && "animate-pulse",
        )}
      />
      {status}
    </span>
  );
}

export function ProjectForm({
  mode,
  projectId,
  initialName = "",
  initialDescription = "",
  initialPrompt = "",
}: {
  mode: "create" | "edit";
  projectId?: string;
  initialName?: string;
  initialDescription?: string;
  initialPrompt?: string;
}) {
  const router = useRouter();
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState(initialDescription);
  const [prompt, setPrompt] = useState(initialPrompt);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const [modelChoice, setModelChoice] = useModelChoice();

  function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setSaved(null);
    startTransition(async () => {
      const input = { name, description, prompt };
      const result =
        mode === "create"
          ? await createProjectAction(input)
          : await updateProjectAction(projectId, input);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      if (mode === "create" && result.id) {
        router.push(`/dashboard/projects/${result.id}`);
        router.refresh();
      } else {
        setSaved(result.message ?? "Changes saved.");
        router.refresh();
      }
    });
  }

  return (
    <form onSubmit={onSubmit} className="space-y-5" noValidate>
      <div className="space-y-2">
        <Label htmlFor="project-name">
          Website name{" "}
          {mode === "create" && (
            <span className="font-normal text-muted-foreground">
              (optional — we&apos;ll suggest one from your prompt)
            </span>
          )}
        </Label>
        <Input
          id="project-name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          maxLength={120}
          placeholder="e.g. Guwahati Photography Portfolio"
          autoComplete="off"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="project-description">Description (optional)</Label>
        <Input
          id="project-description"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          maxLength={500}
          placeholder="What is this website for?"
          autoComplete="off"
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="project-prompt">
          Describe your website{" "}
          <span className="font-normal text-muted-foreground">
            (this becomes the brief the AI builds from)
          </span>
        </Label>
        <textarea
          id="project-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          maxLength={4000}
          rows={5}
          placeholder="A calm portfolio for a Guwahati photographer — big images, a booking form, and prices up front…"
          className="flex w-full rounded-[10px] border border-border bg-elevated px-3 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
        />
        {mode === "create" && (
          <div className="flex flex-wrap gap-2 pt-1">
            {[
              "A portfolio for a wedding photographer in Guwahati",
              "A café site with menu, timings and WhatsApp ordering",
              "A tourist website for Assam with packages and contact",
            ].map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => setPrompt(example)}
                className="min-h-9 rounded-full border border-border bg-background/60 px-3 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:border-accent/50 hover:text-foreground"
              >
                {example}
              </button>
            ))}
          </div>
        )}
      </div>
      {mode === "create" && (
        <ModelPicker
          id="new-project-model"
          value={modelChoice}
          onChange={setModelChoice}
        />
      )}
      {error && (
        <p role="alert" className="rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-200">
          {error}
        </p>
      )}
      {saved && (
        <p role="status" className="rounded-[10px] border border-mint/30 bg-mint/10 px-3 py-2.5 text-sm">
          {saved}
        </p>
      )}
      <Button type="submit" disabled={pending}>
        {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
        {mode === "create" ? "Create website project" : "Save changes"}
      </Button>
    </form>
  );
}

export function DuplicateProjectButton({ projectId }: { projectId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  return (
    <span className="inline-flex flex-col gap-2">
      <Button
        type="button"
        variant="secondary"
        disabled={pending}
        onClick={() =>
          startTransition(async () => {
            const result = await duplicateProjectAction(projectId);
            if (!result.ok) setError(result.error);
            else if (result.id) {
              router.push(`/dashboard/projects/${result.id}`);
              router.refresh();
            }
          })
        }
      >
        {pending ? (
          <Loader2 className="animate-spin" aria-hidden="true" />
        ) : (
          <Copy aria-hidden="true" />
        )}
        Duplicate
      </Button>
      {error && (
        <span role="alert" className="text-sm text-red-300">
          {error}
        </span>
      )}
    </span>
  );
}

export function DeleteProjectButton({
  projectId,
  projectName,
}: {
  projectId: string;
  projectName: string;
}) {
  const router = useRouter();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [confirmText, setConfirmText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function onDelete() {
    setError(null);
    startTransition(async () => {
      const result = await deleteProjectAction(projectId);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      dialogRef.current?.close();
      router.push("/dashboard");
      router.refresh();
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="danger"
        onClick={() => {
          setConfirmText("");
          setError(null);
          dialogRef.current?.showModal();
        }}
      >
        <Trash2 aria-hidden="true" />
        Delete project
      </Button>
      <dialog
        ref={dialogRef}
        aria-labelledby="delete-project-title"
        className="w-[min(92vw,28rem)] rounded-2xl border border-border bg-panel p-6 text-foreground backdrop:bg-black/70"
      >
        <h2 id="delete-project-title" className="text-lg font-semibold">
          Delete “{projectName}”?
        </h2>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          This permanently deletes the project and everything in it. There is
          no undo. Type the project name to confirm.
        </p>
        <div className="mt-4 space-y-2">
          <Label htmlFor="delete-confirm">Project name</Label>
          <Input
            id="delete-confirm"
            value={confirmText}
            onChange={(e) => setConfirmText(e.target.value)}
            autoComplete="off"
            placeholder={projectName}
          />
        </div>
        {error && (
          <p role="alert" className="mt-3 text-sm text-red-300">
            {error}
          </p>
        )}
        <div className="mt-6 flex justify-end gap-3">
          <Button
            type="button"
            variant="secondary"
            onClick={() => dialogRef.current?.close()}
            disabled={pending}
          >
            Cancel
          </Button>
          <Button
            type="button"
            variant="danger"
            disabled={pending || confirmText !== projectName}
            onClick={onDelete}
          >
            {pending && <Loader2 className="animate-spin" aria-hidden="true" />}
            Delete forever
          </Button>
        </div>
      </dialog>
    </>
  );
}

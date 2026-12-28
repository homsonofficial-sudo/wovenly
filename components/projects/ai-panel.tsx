"use client";

import { useState } from "react";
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
                  onClick={runGenerate}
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
                The AI is working — real generation, no fake progress bar.
                Keep this tab open.
              </p>
            )}
          </>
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

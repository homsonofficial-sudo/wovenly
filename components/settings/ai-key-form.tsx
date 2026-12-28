"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, KeyRound, Loader2, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";
import { removeAiKeyAction, saveAiKeyAction } from "@/actions/ai-keys";

const MODEL_OPTIONS = [
  { value: "gemini-3.8-flash", label: "gemini-3.8-flash (recommended)" },
  { value: "gemini-3.5-flash-lite", label: "gemini-3.5-flash-lite (higher free quota)" },
  { value: "custom", label: "Custom model…" },
];

export function AiKeyForm({
  savedLast4,
  savedModel,
  byokConfigured,
}: {
  savedLast4: string | null;
  savedModel: string | null;
  byokConfigured: boolean;
}) {
  const router = useRouter();
  const [apiKey, setApiKey] = useState("");
  const [modelChoice, setModelChoice] = useState(
    savedModel && MODEL_OPTIONS.some((o) => o.value === savedModel)
      ? savedModel
      : savedModel
        ? "custom"
        : "gemini-3.8-flash",
  );
  const [customModel, setCustomModel] = useState(
    savedModel && !MODEL_OPTIONS.some((o) => o.value === savedModel)
      ? savedModel
      : "",
  );
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const dialogRef = useRef<HTMLDialogElement>(null);

  function onSave(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setNotice(null);
    const model = modelChoice === "custom" ? customModel.trim() : modelChoice;
    startTransition(async () => {
      const result = await saveAiKeyAction({ apiKey, model });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setApiKey("");
      setNotice(result.message);
      router.refresh();
    });
  }

  function onRemove() {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const result = await removeAiKeyAction();
      dialogRef.current?.close();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNotice(result.message);
      router.refresh();
    });
  }

  return (
    <div>
      {savedLast4 ? (
        <p className="flex items-center gap-2 text-sm">
          <KeyRound className="size-4 text-mint" aria-hidden="true" />
          Your Gemini key is saved:{" "}
          <span className="font-mono">••••{savedLast4}</span>
          {savedModel && (
            <span className="text-muted-foreground">
              · model <span className="font-mono">{savedModel}</span>
            </span>
          )}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">
          No personal key saved — generations use Wovenly&apos;s shared free
          quota (about 20 Flash requests/day across the app, with an
          automatic Flash-Lite fallback).
        </p>
      )}

      {!byokConfigured && (
        <p className="mt-3 flex items-start gap-2 rounded-[10px] border border-border bg-elevated px-4 py-3 text-sm text-muted-foreground">
          <AlertCircle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          BYOK is not configured on the server yet, so keys can&apos;t be
          saved right now. The shared quota still works.
        </p>
      )}

      <form onSubmit={onSave} className="mt-5 space-y-5" noValidate>
        <div className="space-y-2">
          <Label htmlFor="gemini-api-key">
            {savedLast4 ? "Replace your Gemini API key" : "Your Gemini API key"}
          </Label>
          <Input
            id="gemini-api-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste the key from Google AI Studio"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="off"
            spellCheck={false}
            disabled={!byokConfigured || pending}
          />
          <p className="text-xs leading-relaxed text-muted-foreground">
            Get a free key at aistudio.google.com → Get API key. Your key is
            verified with one test call, encrypted (AES-256-GCM) before
            storage, and only ever decrypted on the server to run your
            generations — it is never shown again or sent to your browser.
          </p>
        </div>
        <div className="space-y-2">
          <Label htmlFor="gemini-model">Model your key should use</Label>
          <select
            id="gemini-model"
            value={modelChoice}
            onChange={(e) => setModelChoice(e.target.value)}
            disabled={!byokConfigured || pending}
            className="flex h-10 w-full rounded-[10px] border border-border bg-elevated px-3 text-sm"
          >
            {MODEL_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          {modelChoice === "custom" && (
            <Input
              aria-label="Custom model name"
              value={customModel}
              onChange={(e) => setCustomModel(e.target.value)}
              placeholder="e.g. a premium model your key unlocks"
              autoComplete="off"
              maxLength={80}
              disabled={!byokConfigured || pending}
            />
          )}
        </div>
        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!byokConfigured || pending || !apiKey.trim()}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
            {pending ? "Verifying key…" : savedLast4 ? "Verify & replace key" : "Verify & save key"}
          </Button>
          {savedLast4 && (
            <Button
              type="button"
              variant="secondary"
              disabled={pending}
              onClick={() => dialogRef.current?.showModal()}
            >
              <Trash2 className="size-4" aria-hidden="true" />
              Remove key
            </Button>
          )}
        </div>
      </form>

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

      <dialog
        ref={dialogRef}
        className="rounded-[12px] border border-border bg-panel p-6 text-foreground backdrop:bg-black/60"
        aria-labelledby="remove-key-title"
      >
        <h3 id="remove-key-title" className="text-lg font-semibold">
          Remove your Gemini key?
        </h3>
        <p className="mt-2 max-w-sm text-sm text-muted-foreground">
          The encrypted key will be deleted. Generations will go back to
          Wovenly&apos;s shared free quota.
        </p>
        <div className="mt-5 flex gap-3">
          <Button type="button" onClick={onRemove} disabled={pending}>
            {pending ? "Removing…" : "Yes, remove it"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            onClick={() => dialogRef.current?.close()}
            disabled={pending}
          >
            Cancel
          </Button>
        </div>
      </dialog>
    </div>
  );
}

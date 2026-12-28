"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronDown, Sparkles } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  DEFAULT_MODEL_CHOICE,
  MODEL_OPTIONS,
  MODEL_STORAGE_KEY,
  isModelChoice,
  modelOption,
  type ModelChoiceId,
} from "@/lib/ai/models";

const MODEL_CHANGED_EVENT = "wovenly:model-changed";

/**
 * Shared model choice, persisted in localStorage so the project AI
 * panel and the workspace chat stay in sync (including across tabs).
 */
export function useModelChoice(): [
  ModelChoiceId,
  (choice: ModelChoiceId) => void,
] {
  const [choice, setChoice] = useState<ModelChoiceId>(DEFAULT_MODEL_CHOICE);

  useEffect(() => {
    const read = () => {
      try {
        const stored = window.localStorage.getItem(MODEL_STORAGE_KEY);
        if (isModelChoice(stored)) setChoice(stored);
      } catch {
        // Storage unavailable (private mode): keep the default.
      }
    };
    read();
    window.addEventListener(MODEL_CHANGED_EVENT, read);
    window.addEventListener("storage", read);
    return () => {
      window.removeEventListener(MODEL_CHANGED_EVENT, read);
      window.removeEventListener("storage", read);
    };
  }, []);

  const update = useCallback((next: ModelChoiceId) => {
    setChoice(next);
    try {
      window.localStorage.setItem(MODEL_STORAGE_KEY, next);
    } catch {
      // Non-fatal: choice still applies for this session.
    }
    window.dispatchEvent(new Event(MODEL_CHANGED_EVENT));
  }, []);

  return [choice, update];
}

type Availability = Partial<Record<ModelChoiceId, boolean>>;

/** Per-model availability from /api/ai/status; null while loading/failed. */
function useModelAvailability(): Availability | null {
  const [availability, setAvailability] = useState<Availability | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/ai/status")
      .then((response) => (response.ok ? response.json() : null))
      .then((data: { models?: { id: string; available: boolean }[] } | null) => {
        if (cancelled || !data?.models) return;
        const map: Availability = {};
        for (const model of data.models) {
          if (isModelChoice(model.id)) map[model.id] = model.available;
        }
        setAvailability(map);
      })
      .catch(() => {
        // Status unreachable: leave every option enabled; the server
        // still validates and returns a clear error if unconfigured.
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return availability;
}

export function ModelPicker({
  id,
  value,
  onChange,
  disabled = false,
  compact = false,
  className,
}: {
  /** Unique id for the select (label association). */
  id: string;
  value: ModelChoiceId;
  onChange: (choice: ModelChoiceId) => void;
  disabled?: boolean;
  /** Compact layout for the workspace chat header. */
  compact?: boolean;
  className?: string;
}) {
  const availability = useModelAvailability();
  const selected = modelOption(value);
  const selectedUnavailable = availability?.[value] === false;

  return (
    <div className={className}>
      <div className={cn("flex items-center gap-2", compact && "gap-1.5")}>
        <label
          htmlFor={id}
          className="flex shrink-0 items-center gap-1.5 text-xs font-medium text-muted-foreground"
        >
          <Sparkles className="size-3.5 text-accent" aria-hidden="true" />
          AI model
        </label>
        <div className="relative min-w-0 flex-1">
          <select
            id={id}
            value={value}
            disabled={disabled}
            onChange={(event) => {
              if (isModelChoice(event.target.value)) {
                onChange(event.target.value);
              }
            }}
            aria-describedby={`${id}-hint`}
            className={cn(
              "min-h-10 w-full appearance-none truncate rounded-[10px] border border-border bg-background py-2 pl-3 pr-9 text-sm text-foreground transition-all duration-200 hover:border-[#35415a] focus:border-accent/70 focus:outline-none focus:ring-4 focus:ring-accent/20 disabled:opacity-50",
              compact && "min-h-9 text-xs",
            )}
          >
            {MODEL_OPTIONS.map((option) => {
              const unavailable = availability?.[option.id] === false;
              return (
                <option
                  key={option.id}
                  value={option.id}
                  disabled={unavailable && option.id !== value}
                >
                  {option.label}
                  {unavailable ? " — not configured" : ""}
                </option>
              );
            })}
          </select>
          <ChevronDown
            className="pointer-events-none absolute right-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden="true"
          />
        </div>
      </div>
      <p
        id={`${id}-hint`}
        className={cn(
          "mt-1.5 text-xs leading-relaxed",
          selectedUnavailable ? "text-amber-200" : "text-muted-foreground",
        )}
        role={selectedUnavailable ? "status" : undefined}
      >
        {selectedUnavailable
          ? `${selected.label} isn't configured on the server — pick Auto or another model.`
          : value === "auto"
            ? selected.description
            : `${selected.description} Only this model will be used — it gets nearly the full time budget, quick failures retry up to 3 attempts, and it never switches to another model.`}
      </p>
    </div>
  );
}

"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, FileCode2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Honest preview of the coming workspace composer. It does not generate
 * anything yet — submitting routes to registration, and the label says so.
 */
export function PromptPreview() {
  const router = useRouter();
  const [prompt, setPrompt] = useState("");

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const next = prompt.trim()
      ? `/dashboard?prompt=${encodeURIComponent(prompt.trim())}`
      : "/dashboard";
    router.push(`/register?next=${encodeURIComponent(next)}`);
  }

  return (
    <div className="rounded-[12px] border border-border bg-panel p-2 shadow-[0_24px_80px_-32px_rgb(139_124_255/0.45)]">
      <form onSubmit={submit} className="rounded-[10px] bg-elevated p-4">
        <label htmlFor="hero-prompt" className="sr-only">
          Describe your website
        </label>
        <textarea
          id="hero-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          placeholder="A calm portfolio for a Guwahati photographer — big images, a booking form, and prices up front…"
          className="w-full resize-none bg-transparent text-base text-foreground placeholder:text-muted-foreground focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <Sparkles className="size-3.5 text-mint" aria-hidden="true" />
            Preview of the workspace — generation arrives in Milestone 3
          </p>
          <Button type="submit" size="lg">
            Start weaving
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </form>
      <div
        aria-hidden="true"
        className="flex items-center gap-4 px-4 py-3 font-mono text-xs text-muted-foreground"
      >
        <span className="inline-flex items-center gap-1.5">
          <Eye className="size-3.5" /> Live preview
        </span>
        <span className="inline-flex items-center gap-1.5">
          <FileCode2 className="size-3.5" /> Real files you can read
        </span>
        <span className="hidden sm:inline">src/App.tsx</span>
      </div>
    </div>
  );
}

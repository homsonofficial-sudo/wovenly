"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Eye, FileCode2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * Honest preview of the coming workspace composer. It does not generate
 * anything yet — submitting routes to registration, and the label says so.
 */
const EXAMPLES = [
  "A portfolio for a wedding photographer in Guwahati",
  "A café site with menu, timings and WhatsApp ordering",
  "A landing page for my habit-tracking app",
  "A tourist website for Assam with packages and contact",
];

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
    <div className="rounded-[16px] border border-white/10 bg-panel/65 p-2 shadow-[0_32px_90px_-32px_rgb(139_124_255/0.55)] backdrop-blur-xl transition-all duration-300 focus-within:border-accent/60 focus-within:shadow-[0_32px_100px_-28px_rgb(139_124_255/0.75)]">
      <form onSubmit={submit} className="rounded-[12px] bg-elevated/70 p-4 backdrop-blur-md sm:p-5">
        <label htmlFor="hero-prompt" className="sr-only">
          Describe your website
        </label>
        <textarea
          id="hero-prompt"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          rows={3}
          placeholder="A calm portfolio for a Guwahati photographer — big images, a booking form, and prices up front…"
          className="w-full resize-none bg-transparent text-base leading-relaxed text-foreground placeholder:text-muted-foreground/70 focus:outline-none"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p className="inline-flex items-center gap-1.5 font-mono text-xs text-muted-foreground">
            <Sparkles className="size-3.5 text-mint" aria-hidden="true" />
            Describe it, approve the plan, get real website files
          </p>
          <Button type="submit" size="lg" className="w-full sm:w-auto">
            Start weaving
            <ArrowRight aria-hidden="true" />
          </Button>
        </div>
      </form>
      <div className="flex flex-wrap items-center gap-2 px-2 pb-1 pt-3">
        <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
          Try
        </span>
        {EXAMPLES.map((example) => (
          <button
            key={example}
            type="button"
            onClick={() => setPrompt(example)}
            className="min-h-9 rounded-full border border-border bg-background/60 px-3 py-1.5 text-left text-xs text-muted-foreground transition-all duration-200 hover:-translate-y-px hover:border-accent/50 hover:text-foreground active:scale-[0.98]"
          >
            {example}
          </button>
        ))}
      </div>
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

import Link from "next/link";
import {
  ArrowRight,
  Code2,
  Download,
  Eye,
  History,
  MessagesSquare,
  MonitorSmartphone,
  ShieldCheck,
  Wand2,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { HeroBackground } from "@/components/landing/hero-background";
import { PromptPreview } from "@/components/landing/prompt-preview";
import { Reveal } from "@/components/landing/reveal";
import { isSupabaseConfigured } from "@/lib/supabase/env";

const steps = [
  {
    title: "Describe",
    body: "Say what the site is for, who it serves, and how it should feel — in your own words, no forms to wrestle.",
  },
  {
    title: "Plan",
    body: "Wovenly shows you the plan first: pages, sections, colours and type. Approve it or steer it before anything is built.",
  },
  {
    title: "Generate",
    body: "Your words become a real website with real files — not a screenshot, not a locked template you can't touch.",
  },
  {
    title: "Preview",
    body: "See it live as visitors will, on desktop and phone sizes, and click through every page.",
  },
  {
    title: "Edit",
    body: "Ask for precise changes — “make the headline bigger”, “warmer colours” — or open the code and edit it yourself.",
  },
  {
    title: "Export",
    body: "Download the complete project whenever you like. It's yours: host it anywhere, hand it to a developer, keep it forever.",
  },
];

const benefits = [
  {
    icon: MessagesSquare,
    title: "Changes by asking",
    body: "Point at what you want different and describe it. Wovenly edits just that part and leaves the rest of your site exactly as it was.",
  },
  {
    icon: Code2,
    title: "Real code, readable",
    body: "Every site is ordinary, organised source files you can inspect. Nothing is hidden behind a proprietary format.",
  },
  {
    icon: MonitorSmartphone,
    title: "Looks right everywhere",
    body: "Layouts are built to adapt from a phone in a customer's hand to a wide desktop screen — check both before you ship.",
  },
  {
    icon: History,
    title: "Every version kept",
    body: "Each change saves a snapshot. Try a bold idea, and if you don't love it, restore yesterday's version in one click.",
  },
  {
    icon: ShieldCheck,
    title: "Your projects stay yours",
    body: "Accounts are private by default, with access rules enforced in the database itself — not just hidden buttons.",
  },
  {
    icon: Download,
    title: "No lock-in, ever",
    body: "Export a complete, runnable project with setup instructions. Leaving Wovenly never means leaving your website behind.",
  },
];

// Env-dependent (Supabase connection state): render per request.
export const dynamic = "force-dynamic";

export default function LandingPage() {
  const connected = isSupabaseConfigured();
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <header className="sticky top-0 z-10 border-b border-border bg-background/85 backdrop-blur">
        <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between px-4 sm:px-6">
          <Logo />
          <nav className="flex items-center gap-2" aria-label="Main">
            <Button asChild variant="ghost" size="sm" className="hidden sm:inline-flex">
              <a href="#how">How it works</a>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href="/login">Sign in</Link>
            </Button>
            <Button asChild size="sm">
              <Link href="/register">Get started</Link>
            </Button>
          </nav>
        </div>
      </header>

      <main className="flex-1">
        <section className="relative overflow-hidden">
          <div
            aria-hidden="true"
            className="thread-grid pointer-events-none absolute inset-0"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(60rem_32rem_at_18%_-12%,rgb(139_124_255/0.28),transparent),radial-gradient(52rem_28rem_at_88%_-4%,rgb(66_214_176/0.16),transparent),radial-gradient(40rem_20rem_at_50%_115%,rgb(139_124_255/0.10),transparent)]"
          />
          <HeroBackground />
          {/* Vignette + grain + bottom fade into the solid page bg */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 bg-[radial-gradient(90%_70%_at_50%_38%,transparent_55%,rgb(9_11_16/0.72)_100%)]"
          />
          <div
            aria-hidden="true"
            className="hero-grain pointer-events-none absolute inset-0"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-40 bg-gradient-to-b from-transparent to-background"
          />
          <div className="relative mx-auto w-full max-w-6xl px-4 pb-20 pt-16 sm:px-6 sm:pt-24">
            <Reveal>
              <p className="inline-flex items-center gap-2 rounded-full border border-mint/30 bg-mint/10 px-3 py-1 font-mono text-xs text-mint">
                Describe it. Watch it weave. Ship it.
              </p>
              <h1 className="mt-6 max-w-3xl text-balance text-5xl font-semibold leading-[1.04] tracking-tight [text-shadow:0_2px_40px_rgb(9_11_16/0.9)] sm:text-7xl">
                Weave words into{" "}
                <span className="bg-gradient-to-r from-accent via-[#b3a6ff] to-mint bg-clip-text text-transparent">
                  websites.
                </span>
              </h1>
              <p className="mt-6 max-w-2xl text-pretty text-lg leading-relaxed text-foreground/75 [text-shadow:0_1px_24px_rgb(9_11_16/0.95)] sm:text-xl sm:leading-relaxed">
                Tell Wovenly what you need — a portfolio, a café menu, a
                landing page for your next idea — and get a real, editable
                website back. Refine it by asking, inspect the code, and
                export everything you own.
              </p>
            </Reveal>
            <Reveal delay={120} className="mt-10 max-w-3xl">
              <PromptPreview />
              {!connected && (
                <p className="mt-4 text-sm text-muted-foreground">
                  Heads up: this preview build isn&apos;t connected to its
                  database yet, so accounts open once setup is finished.
                </p>
              )}
            </Reveal>
          </div>
        </section>

        <section id="how" className="border-t border-border">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
            <Reveal>
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-mint">How it works</p>
              <h2 className="mt-3 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                From a sentence to a site you own
              </h2>
              <p className="mt-3 max-w-2xl text-muted-foreground">
                Six steps, and you stay in control at every one of them.
              </p>
            </Reveal>
            <ol className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {steps.map((step, i) => (
                <li key={step.title}>
                  <Reveal delay={i * 70} className="h-full">
                    <Card className="h-full transition-all duration-300 ease-out hover:-translate-y-1 hover:border-accent/50 hover:shadow-[0_24px_48px_-20px_rgb(139_124_255/0.35)]">
                      <CardContent className="pt-6">
                        <p className="font-mono text-sm text-accent">
                          {String(i + 1).padStart(2, "0")}
                        </p>
                        <h3 className="mt-2 text-lg font-semibold">
                          {step.title}
                        </h3>
                        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                          {step.body}
                        </p>
                      </CardContent>
                    </Card>
                  </Reveal>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section className="border-t border-border bg-panel/50">
          <div className="mx-auto w-full max-w-6xl px-4 py-20 sm:px-6">
            <Reveal>
              <p className="font-mono text-xs uppercase tracking-[0.2em] text-mint">Why Wovenly</p>
              <h2 className="mt-3 text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
                Built for people who ship
              </h2>
              <p className="mt-3 max-w-2xl text-muted-foreground">
                Freelancers, small businesses, designers and developers —
                anyone who needs a website that works, without spending a
                week assembling one.
              </p>
            </Reveal>
            <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {benefits.map((b, i) => (
                <Reveal key={b.title} delay={i * 60} className="h-full">
                  <Card className="h-full transition-all duration-300 ease-out hover:-translate-y-1 hover:border-accent/50 hover:shadow-[0_24px_48px_-20px_rgb(139_124_255/0.35)]">
                    <CardContent className="pt-6">
                      <span className="inline-flex size-11 items-center justify-center rounded-[12px] border border-mint/25 bg-mint/10">
                        <b.icon className="size-5 text-mint" aria-hidden="true" />
                      </span>
                      <h3 className="mt-3 text-lg font-semibold">{b.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
                        {b.body}
                      </p>
                    </CardContent>
                  </Card>
                </Reveal>
              ))}
            </div>
          </div>
        </section>

        <section className="border-t border-border">
          <div className="mx-auto grid w-full max-w-6xl gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
            <Reveal>
              <div className="flex items-start gap-3">
                <Wand2 className="mt-1 size-6 shrink-0 text-accent" aria-hidden="true" />
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">
                    Honest about what it does
                  </h2>
                  <ul className="mt-4 space-y-3 text-sm leading-relaxed text-muted-foreground">
                    <li>
                      Wovenly builds front-end websites — pages, design and
                      interactions. It doesn&apos;t invent a backend,
                      database or payments system for your site.
                    </li>
                    <li>
                      Generation runs on a free AI tier, so there are daily
                      limits. When you hit one, Wovenly says so plainly
                      instead of pretending to work.
                    </li>
                    <li>
                      If something fails to build, you see the real error and
                      Wovenly attempts a fix — success is only claimed when
                      the preview actually renders.
                    </li>
                  </ul>
                </div>
              </div>
            </Reveal>
            <Reveal delay={100}>
              <div className="flex items-start gap-3">
                <Eye className="mt-1 size-6 shrink-0 text-mint" aria-hidden="true" />
                <div>
                  <h2 className="text-2xl font-semibold tracking-tight">
                    Where Wovenly is today
                  </h2>
                  <p className="mt-4 text-sm leading-relaxed text-muted-foreground">
                    The full loop is live today: describe a site, approve
                    the AI plan, generate real files, preview and edit them
                    in the workspace — by chatting or by code — keep every
                    version, and export the project as a ZIP. Every screen
                    does what it says; nothing here is a mock-up pretending
                    to work.
                  </p>
                </div>
              </div>
            </Reveal>
          </div>
        </section>

        <section className="relative overflow-hidden border-t border-border">
          <div aria-hidden="true" className="pointer-events-none absolute inset-0 bg-[radial-gradient(44rem_20rem_at_50%_120%,rgb(139_124_255/0.22),transparent)]" />
          <div className="relative mx-auto w-full max-w-6xl px-4 py-24 text-center sm:px-6">
            <Reveal>
              <h2 className="text-3xl font-semibold tracking-tight sm:text-4xl">
                Your next website starts as a sentence.
              </h2>
              <p className="mx-auto mt-4 max-w-xl text-muted-foreground">
                Create your free account and weave your first website
                today — plan, preview, edits and export included.
              </p>
              <Button asChild size="lg" className="mt-8">
                <Link href="/register">
                  Create your account
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
            </Reveal>
          </div>
        </section>
      </main>

      <footer className="border-t border-border">
        <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-sm text-muted-foreground sm:px-6">
          <div>
            <Logo />
            <p className="mt-2 font-mono text-xs">
              weave words into websites
            </p>
          </div>
          <nav className="flex items-center gap-5" aria-label="Footer">
            <a href="#how" className="transition-colors hover:text-foreground">How it works</a>
            <Link href="/login" className="transition-colors hover:text-foreground">Sign in</Link>
            <Link href="/register" className="transition-colors hover:text-foreground">Get started</Link>
          </nav>
        </div>
      </footer>
    </div>
  );
}

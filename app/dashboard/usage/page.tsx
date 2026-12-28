import type { Metadata } from "next";
import { DashboardShell } from "@/components/dashboard/shell";
import { Card, CardContent } from "@/components/ui/card";
import { requireDashboardUser } from "@/lib/dashboard-user";
import {
  USAGE_KINDS,
  monthStartIso,
  summarizeUsage,
  type UsageRow,
} from "@/lib/dashboard/usage";

export const metadata: Metadata = { title: "AI usage" };

const KIND_LABELS: Record<string, string> = {
  plan: "Plans",
  generate: "Generations",
  edit: "AI edits",
  repair: "Repairs",
};

export default async function UsagePage() {
  const ctx = await requireDashboardUser("/dashboard/usage");
  const { data, error } = await ctx.supabase
    .from("usage_records")
    .select("kind, model, input_tokens, output_tokens, success, created_at")
    .eq("user_id", ctx.user.id)
    .gte("created_at", monthStartIso())
    .order("created_at", { ascending: false })
    .limit(1000);
  const summary = summarizeUsage((data ?? []) as UsageRow[]);
  const monthName = new Date().toLocaleDateString("en-IN", {
    month: "long",
    year: "numeric",
  });

  return (
    <DashboardShell label={ctx.label} email={ctx.user.email}>
      <h1 className="text-3xl font-semibold tracking-tight">AI usage</h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">
        Your AI calls in {monthName}. Wovenly runs on free provider tiers,
        so there is no per-user cap — when a provider is busy or at its
        limit, Wovenly automatically tries the next model.
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-8 rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2.5 text-sm text-red-200"
        >
          Could not load usage: {error.message}
        </p>
      ) : summary.total === 0 ? (
        <Card className="mt-8 border-dashed">
          <CardContent className="px-6 py-12 text-center">
            <h2 className="text-xl font-semibold">No AI calls yet this month</h2>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-muted-foreground">
              Generate a plan or ask the AI to edit a website and it will
              show up here.
            </p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="mt-8 grid gap-4 sm:grid-cols-3">
            <Card>
              <CardContent className="pt-6">
                <p className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
                  AI calls
                </p>
                <p className="mt-2 text-3xl font-semibold">{summary.total}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {summary.succeeded} succeeded
                  {summary.failed > 0 && ` · ${summary.failed} failed`}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
                  Input tokens
                </p>
                <p className="mt-2 text-3xl font-semibold">
                  {summary.inputTokens.toLocaleString("en-IN")}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="pt-6">
                <p className="font-mono text-[11px] uppercase tracking-wide text-muted-foreground">
                  Output tokens
                </p>
                <p className="mt-2 text-3xl font-semibold">
                  {summary.outputTokens.toLocaleString("en-IN")}
                </p>
              </CardContent>
            </Card>
          </div>

          <Card className="mt-4">
            <CardContent className="pt-6">
              <h2 className="font-semibold">By type</h2>
              <ul className="mt-3 space-y-2 text-sm">
                {USAGE_KINDS.map((kind) => (
                  <li key={kind} className="flex justify-between">
                    <span className="text-muted-foreground">
                      {KIND_LABELS[kind]}
                    </span>
                    <span className="font-mono">{summary.byKind[kind]}</span>
                  </li>
                ))}
              </ul>
              {summary.models.length > 0 && (
                <>
                  <h2 className="mt-6 font-semibold">Models used</h2>
                  <ul className="mt-3 space-y-2 text-sm">
                    {summary.models.map(({ model, calls }) => (
                      <li key={model} className="flex justify-between gap-4">
                        <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">
                          {model}
                        </span>
                        <span className="font-mono">{calls}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </DashboardShell>
  );
}

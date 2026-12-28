import type { Metadata } from "next";
import { KeyRound } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import { AiKeyForm } from "@/components/settings/ai-key-form";
import { Card, CardContent } from "@/components/ui/card";
import { isByokConfigured } from "@/lib/ai/crypto";
import { requireDashboardUser } from "@/lib/dashboard-user";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage() {
  const { supabase, user, label } = await requireDashboardUser(
    "/dashboard/settings",
  );

  // Only display-safe fields are selected — never the ciphertext.
  const { data: keyRow } = await supabase
    .from("user_ai_keys")
    .select("key_last4, model")
    .eq("user_id", user.id)
    .eq("provider", "gemini")
    .maybeSingle();

  return (
    <DashboardShell label={label} email={user.email}>
      <h1 className="text-3xl font-semibold tracking-tight">Settings</h1>
      <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
        Bring your own Gemini API key (BYOK) to generate with your own quota
        — and any premium models your key unlocks — instead of Wovenly&apos;s
        shared free quota.
      </p>

      <Card className="mt-8 max-w-2xl">
        <CardContent className="pt-6">
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <KeyRound className="size-5 text-accent" aria-hidden="true" />
            AI provider — Gemini
          </h2>
          <div className="mt-4">
            <AiKeyForm
              savedLast4={(keyRow?.key_last4 as string | null) ?? null}
              savedModel={(keyRow?.model as string | null) ?? null}
              byokConfigured={isByokConfigured()}
            />
          </div>
        </CardContent>
      </Card>
    </DashboardShell>
  );
}

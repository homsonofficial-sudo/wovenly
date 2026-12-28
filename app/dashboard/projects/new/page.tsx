import type { Metadata } from "next";
import Link from "next/link";
import { ArrowLeft } from "lucide-react";
import { DashboardShell } from "@/components/dashboard/shell";
import { ProjectForm } from "@/components/projects/project-ui";
import { Card, CardContent } from "@/components/ui/card";
import { requireDashboardUser } from "@/lib/dashboard-user";

export const metadata: Metadata = { title: "New website" };

export default async function NewProjectPage({
  searchParams,
}: {
  searchParams: Promise<{ prompt?: string }>;
}) {
  const { prompt } = await searchParams;
  const { user, label } = await requireDashboardUser("/dashboard/projects/new");
  return (
    <DashboardShell label={label} email={user.email}>
      <Link
        href="/dashboard"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to dashboard
      </Link>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">
        Create a website project
      </h1>
      <p className="mt-2 max-w-2xl text-muted-foreground">
        Name it and write the brief in your own words. Next, the AI drafts
        a plan for your approval, then generates real website files you can
        preview, edit and export.
      </p>
      <Card className="mt-8">
        <CardContent className="pt-6">
          <ProjectForm mode="create" initialPrompt={prompt ?? ""} />
        </CardContent>
      </Card>
    </DashboardShell>
  );
}

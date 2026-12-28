"use client";

import dynamic from "next/dynamic";
import { Loader2 } from "lucide-react";
import type { ProjectStatus } from "@/lib/validations/project";
import type { WorkspaceFile } from "@/lib/workspace/sandpack";
import type { ChatMessage } from "./chat-types";
import type { VersionSummary } from "@/lib/workspace/versions";

// Sandpack + Monaco are browser-only; load the workspace client-side
// so neither touches SSR.
const Workspace = dynamic(
  () => import("./workspace").then((mod) => mod.Workspace),
  {
    ssr: false,
    loading: () => (
      <div className="flex flex-1 items-center justify-center text-sm text-muted-foreground">
        <Loader2 className="mr-2 size-4 animate-spin" aria-hidden="true" />
        Loading workspace…
      </div>
    ),
  },
);

export function WorkspaceLoader(props: {
  projectId: string;
  projectName: string;
  status: ProjectStatus;
  initialFiles: WorkspaceFile[];
  initialMessages: ChatMessage[];
  initialVersions: VersionSummary[];
}) {
  return <Workspace {...props} />;
}

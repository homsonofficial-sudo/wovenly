import { z } from "zod";

export const PROJECT_STATUSES = ["draft", "generating", "ready", "error"] as const;
export type ProjectStatus = (typeof PROJECT_STATUSES)[number];

const optionalText = (max: number, label: string) =>
  z
    .string()
    .trim()
    .max(max, `${label} must be ${max} characters or fewer`)
    .optional()
    .transform((v) => (v ? v : null));

export const createProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .max(120, "Name must be 120 characters or fewer")
    .optional()
    .default(""),
  description: optionalText(500, "Description"),
  prompt: optionalText(4000, "Prompt"),
});
export type CreateProjectInput = z.infer<typeof createProjectSchema>;

export const updateProjectSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "Give your website a name")
    .max(120, "Name must be 120 characters or fewer"),
  description: optionalText(500, "Description"),
  prompt: optionalText(4000, "Prompt"),
});
export type UpdateProjectInput = z.infer<typeof updateProjectSchema>;

export const projectIdSchema = z.string().uuid("Invalid project id");

/**
 * Derive a clear default name from a prompt when the user leaves the
 * name blank: first few meaningful words, title-cased, capped at 60.
 */
export function deriveProjectName(prompt: string | null | undefined): string {
  const clean = (prompt ?? "")
    .replace(/^(please\s+)?(make|build|create|design|generate)\s+(me\s+)?(a|an|the)?\s*/i, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "Untitled website";
  const words = clean.split(" ").slice(0, 6).join(" ");
  const titled = words.charAt(0).toUpperCase() + words.slice(1);
  return titled.length > 60 ? `${titled.slice(0, 57).trimEnd()}…` : titled;
}

export interface ProjectListItem {
  id: string;
  name: string;
  description: string | null;
  prompt: string | null;
  status: ProjectStatus;
  created_at: string;
  updated_at: string;
}

export type ProjectSort = "recent" | "name";

export function filterAndSortProjects<T extends ProjectListItem>(
  projects: T[],
  query: string,
  sort: ProjectSort,
): T[] {
  const q = query.trim().toLowerCase();
  const filtered = q
    ? projects.filter((p) =>
        [p.name, p.description ?? "", p.prompt ?? ""]
          .join(" ")
          .toLowerCase()
          .includes(q),
      )
    : [...projects];
  filtered.sort((a, b) =>
    sort === "name"
      ? a.name.localeCompare(b.name)
      : b.updated_at.localeCompare(a.updated_at),
  );
  return filtered;
}

/**
 * True when the project name looks auto-derived from the prompt
 * (truncated prompt title or the untitled placeholder), so plan
 * generation may safely rename it to the plan's site name. A name
 * the user typed themselves is never overwritten.
 */
export function isPromptDerivedName(
  name: string,
  prompt: string | null | undefined,
): boolean {
  const trimmed = name.trim();
  if (!trimmed || trimmed === "Untitled website") return true;
  if (trimmed.endsWith("…")) return true;
  return trimmed === deriveProjectName(prompt);
}

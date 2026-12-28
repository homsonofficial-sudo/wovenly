import {
  generatedFilesSchema,
  type GeneratedFile,
} from "../ai/files";

/**
 * Version-history helpers (Milestone 6). Snapshots in
 * `project_versions.snapshot` are full [{path, content}] copies
 * written on generation, manual save and AI edit. Restoring one
 * must re-validate it with exactly the same rules as generation —
 * a snapshot is never trusted just because we wrote it earlier.
 */

export interface VersionSummary {
  versionNumber: number;
  summary: string;
  createdAt: string;
  fileCount: number;
}

/**
 * Parse + validate a stored snapshot. Returns the files, or null
 * when the snapshot is missing/corrupt/unsafe (bad paths, traversal,
 * duplicates, oversize, missing required files).
 */
export function parseVersionSnapshot(
  snapshot: unknown,
): GeneratedFile[] | null {
  if (!Array.isArray(snapshot)) return null;
  const parsed = generatedFilesSchema.safeParse({
    summary: "snapshot",
    files: snapshot,
  });
  if (!parsed.success) return null;
  return parsed.data.files.map((f) => ({ path: f.path, content: f.content }));
}

/** "Version 3 — AI edit: make the hero dark" (summary truncated). */
export function formatVersionLabel(version: {
  versionNumber: number;
  summary: string;
}): string {
  const summary = version.summary.trim().replace(/\s+/g, " ");
  const short =
    summary.length > 80 ? `${summary.slice(0, 79).trimEnd()}…` : summary;
  return short
    ? `Version ${version.versionNumber} — ${short}`
    : `Version ${version.versionNumber}`;
}

export function restoredVersionLabel(versionNumber: number): string {
  return `Restored version ${versionNumber}`;
}

/**
 * Insert a project_versions snapshot with retry on version-number
 * unique violation (concurrent generate/edit/save/restore can read
 * the same max). Retries up to 3 times, recomputing max+1 each time.
 * Returns the version number actually stored, or null on failure.
 */
type SupabaseLike = {
  from: (table: string) => any; // eslint-disable-line @typescript-eslint/no-explicit-any
};

export function isUniqueViolation(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const e = error as { code?: string; message?: string };
  return (
    e.code === "23505" ||
    /duplicate key|unique constraint/i.test(e.message ?? "")
  );
}

export async function insertVersionSnapshot(
  supabase: SupabaseLike,
  input: {
    projectId: string;
    summary: string;
    snapshot: unknown;
    modifiedPaths: string[];
    createdBy: string;
  },
): Promise<{ versionNumber: number; createdAt: string | null } | null> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const { data: latest } = await supabase
      .from("project_versions")
      .select("version_number")
      .eq("project_id", input.projectId)
      .order("version_number", { ascending: false })
      .limit(1)
      .maybeSingle();
    const versionNumber = ((latest?.version_number as number) ?? 0) + 1;
    const { data, error } = await supabase
      .from("project_versions")
      .insert({
        project_id: input.projectId,
        version_number: versionNumber,
        summary: input.summary,
        snapshot: input.snapshot,
        modified_paths: input.modifiedPaths,
        created_by: input.createdBy,
      })
      .select("version_number, created_at")
      .maybeSingle();
    if (!error) {
      return {
        versionNumber: (data?.version_number as number) ?? versionNumber,
        createdAt: (data?.created_at as string) ?? null,
      };
    }
    if (!isUniqueViolation(error)) {
      console.error("[wovenly] version snapshot:", error.message);
      return null;
    }
    // Lost the race: loop recomputes max+1.
  }
  console.error("[wovenly] version snapshot: unique violation after retries");
  return null;
}

import type { requireDashboardUser } from "@/lib/dashboard-user";
import type { ProjectListItem } from "@/lib/validations/project";

type DashboardContext = Awaited<ReturnType<typeof requireDashboardUser>>;

/** All of the signed-in user's websites, newest-updated first. */
export async function fetchUserProjects({
  supabase,
  user,
}: DashboardContext): Promise<{
  projects: ProjectListItem[];
  error: string | null;
}> {
  const { data, error } = await supabase
    .from("projects")
    .select("id, name, description, prompt, status, created_at, updated_at")
    .eq("owner_id", user.id)
    .order("updated_at", { ascending: false });
  return {
    projects: (data ?? []) as ProjectListItem[],
    error: error?.message ?? null,
  };
}

"use server";

import { revalidatePath } from "next/cache";
import { createClientOrNull } from "@/lib/supabase/server";
import {
  createProjectSchema,
  deriveProjectName,
  projectIdSchema,
  updateProjectSchema,
} from "@/lib/validations/project";

export type ProjectActionResult =
  | { ok: true; id?: string; message?: string }
  | { ok: false; error: string };

const NOT_CONNECTED =
  "Wovenly isn't connected to its database yet, so projects can't be saved in this preview.";

async function requireUser() {
  const supabase = await createClientOrNull();
  if (!supabase) return { ok: false, error: NOT_CONNECTED } as const;
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user)
    return { ok: false, error: "Please sign in again to continue." } as const;
  return { ok: true, supabase, user } as const;
}

export async function createProjectAction(
  input: unknown,
): Promise<ProjectActionResult> {
  const parsed = createProjectSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const ctx = await requireUser();
  if (!ctx.ok) return { ok: false, error: ctx.error };

  const name = parsed.data.name || deriveProjectName(parsed.data.prompt);
  const id = crypto.randomUUID();
  const { error } = await ctx.supabase
    .from("projects")
    .insert({
      id,
      owner_id: ctx.user.id,
      name,
      description: parsed.data.description,
      prompt: parsed.data.prompt,
      status: "draft",
    });
  if (error) { console.error("[wovenly] create project:", error.message); return { ok: false, error: "Could not create the project. Please try again." }; }
  revalidatePath("/dashboard");
  return { ok: true, id };
}

export async function updateProjectAction(
  id: unknown,
  input: unknown,
): Promise<ProjectActionResult> {
  const parsedId = projectIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, error: "Invalid project id" };
  const parsed = updateProjectSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const ctx = await requireUser();
  if (!ctx.ok) return { ok: false, error: ctx.error };

  const { data, error } = await ctx.supabase
    .from("projects")
    .update({
      name: parsed.data.name,
      description: parsed.data.description,
      prompt: parsed.data.prompt,
      updated_at: new Date().toISOString(),
    })
    .eq("id", parsedId.data)
    .eq("owner_id", ctx.user.id)
    .select("id");
  if (error) { console.error("[wovenly] update project:", error.message); return { ok: false, error: "Could not save changes. Please try again." }; }
  if (!data || data.length === 0)
    return { ok: false, error: "Project not found, or you don't have access to it." };
  revalidatePath("/dashboard");
  revalidatePath(`/dashboard/projects/${parsedId.data}`);
  return { ok: true, id: parsedId.data, message: "Changes saved." };
}

export async function deleteProjectAction(
  id: unknown,
): Promise<ProjectActionResult> {
  const parsedId = projectIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, error: "Invalid project id" };
  const ctx = await requireUser();
  if (!ctx.ok) return { ok: false, error: ctx.error };

  const { data, error } = await ctx.supabase
    .from("projects")
    .delete()
    .eq("id", parsedId.data)
    .eq("owner_id", ctx.user.id)
    .select("id");
  if (error) { console.error("[wovenly] delete project:", error.message); return { ok: false, error: "Could not delete the project. Please try again." }; }
  if (!data || data.length === 0)
    return { ok: false, error: "Project not found, or you don't have access to it." };
  revalidatePath("/dashboard");
  return { ok: true, message: "Project deleted." };
}

export async function duplicateProjectAction(
  id: unknown,
): Promise<ProjectActionResult> {
  const parsedId = projectIdSchema.safeParse(id);
  if (!parsedId.success) return { ok: false, error: "Invalid project id" };
  const ctx = await requireUser();
  if (!ctx.ok) return { ok: false, error: ctx.error };

  const { data: source, error: readError } = await ctx.supabase
    .from("projects")
    .select("name, description, prompt")
    .eq("id", parsedId.data)
    .eq("owner_id", ctx.user.id)
    .maybeSingle();
  if (readError) {
    console.error("[wovenly] duplicate read:", readError.message);
    return { ok: false, error: "Could not duplicate the project. Please try again." };
  }
  if (!source)
    return { ok: false, error: "Project not found, or you don't have access to it." };

  const copyName = `${source.name} copy`.slice(0, 120);
  const copyId = crypto.randomUUID();
  const { error } = await ctx.supabase
    .from("projects")
    .insert({
      id: copyId,
      owner_id: ctx.user.id,
      name: copyName,
      description: source.description,
      prompt: source.prompt,
      status: "draft",
    });
  if (error) {
    console.error("[wovenly] duplicate project:", error.message);
    return { ok: false, error: "Could not duplicate the project. Please try again." };
  }
  revalidatePath("/dashboard");
  return { ok: true, id: copyId, message: "Project duplicated." };
}

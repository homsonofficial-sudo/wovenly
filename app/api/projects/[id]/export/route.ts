import { NextResponse } from "next/server";
import { createClientOrNull } from "@/lib/supabase/server";
import { projectIdSchema } from "@/lib/validations/project";
import { buildProjectZip } from "@/lib/workspace/export";

/**
 * GET /api/projects/[id]/export — download the project's current
 * (saved) files as a runnable ZIP (Milestone 6).
 *
 * Auth + owner-scoped like every other route: signed-out is 401,
 * another user's project is 404 (no existence leak). Paths are
 * validated before zipping; the exported package.json gains the
 * Vite build tooling the stored allowlisted copy lacks.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  if (!projectIdSchema.safeParse(id).success) {
    return NextResponse.json(
      { ok: false, error: "Invalid project id." },
      { status: 400 },
    );
  }

  const supabase = await createClientOrNull();
  if (!supabase) {
    return NextResponse.json(
      {
        ok: false,
        error: "Wovenly isn't connected to its database yet in this preview.",
      },
      { status: 503 },
    );
  }
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) {
    return NextResponse.json(
      { ok: false, error: "Please sign in again to continue." },
      { status: 401 },
    );
  }

  const { data: project } = await supabase
    .from("projects")
    .select("id, name")
    .eq("id", id)
    .eq("owner_id", user.id)
    .maybeSingle();
  if (!project) {
    return NextResponse.json(
      { ok: false, error: "Project not found." },
      { status: 404 },
    );
  }

  const { data: fileRows, error: filesError } = await supabase
    .from("project_files")
    .select("path, content")
    .eq("project_id", id)
    .order("path", { ascending: true });
  if (filesError) {
    console.error("[wovenly] export load files:", filesError.message);
    return NextResponse.json(
      { ok: false, error: "Could not load project files. Please try again." },
      { status: 500 },
    );
  }
  const files = (fileRows ?? []).map((row) => ({
    path: row.path as string,
    content: row.content as string,
  }));
  if (files.length === 0) {
    return NextResponse.json(
      {
        ok: false,
        error: "This project has no generated files to export yet.",
      },
      { status: 404 },
    );
  }

  let zip: { filename: string; bytes: Uint8Array };
  try {
    zip = buildProjectZip(files, project.name as string);
  } catch (error) {
    console.error("[wovenly] export failed:", error);
    return NextResponse.json(
      {
        ok: false,
error: "Could not build the ZIP export. Please try again.",
      },
      { status: 500 },
    );
  }

  return new NextResponse(Buffer.from(zip.bytes), {
    status: 200,
    headers: {
      "Content-Type": "application/zip",
      "Content-Disposition": `attachment; filename="${zip.filename}"; filename*=UTF-8''${encodeURIComponent(zip.filename)}`,
      "Content-Length": String(zip.bytes.length),
      "Cache-Control": "no-store",
    },
  });
}

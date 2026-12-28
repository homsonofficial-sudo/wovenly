import { z } from "zod";

/**
 * Validation for AI-generated website files. Generated code is data only:
 * it is stored, later previewed inside Sandpack's isolated iframe (M4),
 * and never executed in the Wovenly app or on the server.
 */

export const MAX_FILES = 24;
export const MAX_FILE_CHARS = 60_000;
export const MAX_TOTAL_CHARS = 400_000;

export const ALLOWED_DEPENDENCIES = [
  "react",
  "react-dom",
  "lucide-react",
] as const;

/**
 * Safe dependency version: a plain semver range only. Rejects URLs,
 * git/file/link/workspace specs, dist-tags with slashes, and anything
 * that would make npm/Sandpack fetch arbitrary code.
 * Examples allowed: ^19.0.0, ~1.2.3, 1.2.3, >=1.0.0 <2.0.0, *, latest
 */
const SEMVER_RANGE =
  /^(\*|latest|[~^]?\d+(\.\d+){0,2}(-[0-9A-Za-z.-]+)?(\+[0-9A-Za-z.-]+)?|(>=?|<=?)\s*\d+(\.\d+){0,2}(\s+(>=?|<=?)\s*\d+(\.\d+){0,2})?|\d+(\.\d+){0,2}\s*-\s*\d+(\.\d+){0,2})$/;

export function isSafeDependencyVersion(version: unknown): version is string {
  return (
    typeof version === "string" &&
    version.length <= 64 &&
    SEMVER_RANGE.test(version.trim())
  );
}

export const DEFAULT_DEPENDENCIES: Record<string, string> = {
  react: "^19.0.0",
  "react-dom": "^19.0.0",
  "lucide-react": "^0.469.0",
};

const ROOT_FILES = ["package.json", "index.html", "README.md", ".env.example"];

export function isAllowedPath(path: string): boolean {
  if (!path || path.length > 200) return false;
  if (path.startsWith("/") || path.includes("\\") || path.includes("\0"))
    return false;
  const segments = path.split("/");
  if (segments.some((s) => s === "" || s === "." || s === "..")) return false;
  if (ROOT_FILES.includes(path)) return true;
  if (path.startsWith("src/") || path.startsWith("public/")) {
    // No hidden files inside src/public (e.g. src/.env).
    return segments.every((s) => !s.startsWith("."));
  }
  return false;
}

export const generatedFileSchema = z.object({
  path: z
    .string()
    .trim()
    .refine(isAllowedPath, {
      message:
        "path must be under src/ or public/, or one of package.json, index.html, README.md",
    }),
  content: z.string().max(MAX_FILE_CHARS, "file is too large"),
});

export const generatedFilesSchema = z
  .object({
    summary: z.string().trim().min(1).max(600),
    files: z.array(generatedFileSchema).min(3).max(MAX_FILES),
  })
  .superRefine((value, ctx) => {
    const paths = value.files.map((f) => f.path);
    if (new Set(paths).size !== paths.length) {
      ctx.addIssue({
        code: "custom",
        message: "duplicate file paths are not allowed",
      });
    }
    const total = value.files.reduce((sum, f) => sum + f.content.length, 0);
    if (total > MAX_TOTAL_CHARS) {
      ctx.addIssue({
        code: "custom",
        message: `generated site is too large (${total} chars, cap ${MAX_TOTAL_CHARS})`,
      });
    }
    for (const required of ["index.html", "src/main.tsx", "src/App.tsx"]) {
      if (!paths.includes(required)) {
        ctx.addIssue({
          code: "custom",
          message: `missing required file ${required}`,
        });
      }
    }
  });

export type GeneratedFiles = z.infer<typeof generatedFilesSchema>;
export type GeneratedFile = z.infer<typeof generatedFileSchema>;

/**
 * Enforce the dependency allowlist on the generated package.json.
 * Disallowed dependencies are stripped and reported (never silently
 * kept); an unparseable package.json is replaced with a safe default.
 * Returns the (possibly rewritten) files plus human-readable notes.
 */
export function sanitizePackageJson(files: GeneratedFile[]): {
  files: GeneratedFile[];
  notes: string[];
} {
  const notes: string[] = [];
  const allowed = new Set<string>(ALLOWED_DEPENDENCIES);
  const defaultDeps = DEFAULT_DEPENDENCIES;

  const result = files.map((file) => {
    if (file.path !== "package.json") return file;
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(file.content) as Record<string, unknown>;
    } catch {
      notes.push("package.json was not valid JSON and was replaced with a safe default.");
      parsed = {};
    }
    const cleanSection = (section: unknown): Record<string, string> => {
      const out: Record<string, string> = {};
      if (section && typeof section === "object") {
        for (const [name, version] of Object.entries(
          section as Record<string, unknown>,
        )) {
          if (allowed.has(name) && isSafeDependencyVersion(version)) {
            out[name] = version.trim();
          } else if (allowed.has(name)) {
            notes.push(
              `Replaced unsafe version for dependency "${name}" in package.json with a safe default.`,
            );
          } else {
            notes.push(`Removed disallowed dependency "${name}" from package.json.`);
          }
        }
      }
      return out;
    };
    const dependencies = { ...defaultDeps, ...cleanSection(parsed.dependencies) };
    const devDependencies = cleanSection(parsed.devDependencies);
    const safe = {
      name:
        typeof parsed.name === "string" && parsed.name.trim()
          ? parsed.name.trim().slice(0, 80)
          : "wovenly-site",
      private: true,
      version: "1.0.0",
      type: "module",
      scripts: { dev: "vite", build: "vite build", preview: "vite preview" },
      dependencies,
      ...(Object.keys(devDependencies).length ? { devDependencies } : {}),
    };
    return { ...file, content: JSON.stringify(safe, null, 2) + "\n" };
  });

  if (!result.some((f) => f.path === "package.json")) {
    notes.push("package.json was missing and a safe default was added.");
    result.push({
      path: "package.json",
      content:
        JSON.stringify(
          {
            name: "wovenly-site",
            private: true,
            version: "1.0.0",
            type: "module",
            scripts: {
              dev: "vite",
              build: "vite build",
              preview: "vite preview",
            },
            dependencies: defaultDeps,
          },
          null,
          2,
        ) + "\n",
    });
  }
  return { files: result, notes };
}

export function languageForPath(path: string): string {
  if (path.endsWith(".tsx")) return "tsx";
  if (path.endsWith(".ts")) return "typescript";
  if (path.endsWith(".jsx")) return "jsx";
  if (path.endsWith(".js")) return "javascript";
  if (path.endsWith(".css")) return "css";
  if (path.endsWith(".html")) return "html";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".md")) return "markdown";
  if (path.endsWith(".svg")) return "svg";
  return "text";
}

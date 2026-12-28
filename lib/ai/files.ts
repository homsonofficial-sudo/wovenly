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

/**
 * Truncation guard for the four entry files. Streamed models can stop
 * mid-file (e.g. main.tsx ending right after <React.StrictMode>) and
 * balanced braces alone don't catch that. Returns a specific problem
 * string, or null when the file looks complete. Shared by single-file
 * validation and the full generated-set schema so both paths reject
 * the same cut-off output instead of saving broken code.
 */
export function truncationProblem(path: string, content: string): string | null {
  const trimmed = content.trim();
  const truncated = (detail: string) =>
    `${path} looks truncated (${detail}) — write the complete file, more concisely`;
  const braceProblem = (): string | null => {
    const opens = (content.match(/\{/g) ?? []).length;
    const closes = (content.match(/\}/g) ?? []).length;
    return opens === closes
      ? null
      : truncated(`unbalanced braces ${opens}/${closes}`);
  };

  if (path === "index.html") {
    if (!content.includes('id="root"'))
      return 'index.html is missing <div id="root"></div>';
    if (!/<\/html>\s*$/i.test(trimmed))
      return truncated("missing closing </html>");
    return null;
  }
  if (path === "src/main.tsx") {
    if (!content.includes("styles.css"))
      return 'src/main.tsx must import "./styles.css"';
    if (!content.includes("createRoot"))
      return truncated("missing createRoot call");
    if (!content.includes(".render("))
      return truncated("missing .render( call");
    if (
      content.includes("<React.StrictMode>") &&
      !content.includes("</React.StrictMode>")
    )
      return truncated("unclosed <React.StrictMode>");
    if (
      /<StrictMode>/.test(content) &&
      !content.includes("</StrictMode>")
    )
      return truncated("unclosed <StrictMode>");
    const braces = braceProblem();
    if (braces) return braces;
    // Rough JSX angle balance: main.tsx is a tiny known shape, so a
    // mismatch means a tag was cut off mid-write. Arrow functions
    // (=>) are not angle brackets.
    const opens = (content.match(/</g) ?? []).length;
    const closes =
      (content.match(/>/g) ?? []).length -
      (content.match(/=>/g) ?? []).length;
    if (opens !== closes)
      return truncated(`unbalanced JSX angle brackets ${opens}/${closes}`);
    if (!/[);}]\s*$/.test(trimmed))
      return truncated("does not end cleanly");
    return null;
  }
  if (path === "src/App.tsx") {
    if (!/export\s+default/.test(content))
      return "src/App.tsx must default-export the App component";
    const braces = braceProblem();
    if (braces) return braces;
    if (!/[};]\s*$/.test(trimmed))
      return truncated("does not end cleanly");
    return null;
  }
  if (path === "src/styles.css") {
    const braces = braceProblem();
    if (braces) return braces;
    if (!trimmed.endsWith("}"))
      return truncated("does not end with a closing }");
    return null;
  }
  return null;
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
    for (const file of value.files) {
      const problem = truncationProblem(file.path, file.content);
      if (problem) ctx.addIssue({ code: "custom", message: problem });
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

import { ALLOWED_DEPENDENCIES, isSafeDependencyVersion } from "../ai/files";

export interface WorkspaceFile {
  path: string;
  content: string;
}

export interface SandpackFileEntry {
  code: string;
  hidden?: boolean;
}

/**
 * Map stored project files to Sandpack's file format.
 *
 * Generated code only ever runs inside Sandpack's isolated iframe
 * bundler — this mapping is pure data shaping, nothing is executed
 * in the Wovenly app or on the server.
 *
 * - Paths get a leading slash (Sandpack convention).
 * - The generated root index.html is also provided as
 *   /public/index.html (where the react-ts template looks), with any
 *   <script src="/src/main.tsx"> removed because Sandpack injects the
 *   entry itself; a #root div is guaranteed.
 * - README.md is hidden from the bundler (not part of the site).
 */
export function toSandpackFiles(
  files: WorkspaceFile[],
): Record<string, SandpackFileEntry> {
  const out: Record<string, SandpackFileEntry> = {};
  for (const file of files) {
    const sandpackPath = `/${file.path.replace(/^\/+/, "")}`;
    out[sandpackPath] = {
      code: file.content,
      ...(file.path === "README.md" ? { hidden: true } : {}),
    };
  }

  const indexHtml = files.find((f) => f.path === "index.html");
  if (indexHtml && !out["/public/index.html"]) {
    out["/public/index.html"] = { code: prepareIndexHtml(indexHtml.content) };
  }
  return out;
}

export function prepareIndexHtml(html: string): string {
  let result = html.replace(
    /<script[^>]*\bsrc=["'][^"']*main\.(?:tsx|ts|jsx|js)["'][^>]*>\s*<\/script>/gi,
    "",
  );
  if (!/id=["']root["']/.test(result)) {
    result = result.includes("</body>")
      ? result.replace("</body>", '<div id="root"></div></body>')
      : `${result}\n<div id="root"></div>`;
  }
  return result;
}

/**
 * Dependencies for Sandpack's customSetup: only the allowlist
 * (react, react-dom, lucide-react), taken from the generated
 * package.json. Anything else a user types into package.json in the
 * editor is ignored here and stripped again on save.
 */
export function sandpackDependencies(
  files: WorkspaceFile[],
): Record<string, string> {
  const allowed = new Set<string>(ALLOWED_DEPENDENCIES);
  const deps: Record<string, string> = {};
  const pkg = files.find((f) => f.path === "package.json");
  if (pkg) {
    try {
      const parsed = JSON.parse(pkg.content) as {
        dependencies?: Record<string, unknown>;
      };
      for (const [name, version] of Object.entries(parsed.dependencies ?? {})) {
        if (allowed.has(name) && isSafeDependencyVersion(version)) {
          deps[name] = version.trim();
        }
      }
    } catch {
      // Invalid package.json in the editor: fall through to defaults
      // so the preview keeps working while the user fixes it.
    }
  }
  if (!deps.react) deps.react = "^19.0.0";
  if (!deps["react-dom"]) deps["react-dom"] = "^19.0.0";
  if (!deps["lucide-react"]) deps["lucide-react"] = "latest";
  return deps;
}

export const SANDPACK_ENTRY = "/src/main.tsx";

/** Monaco language id for a project file path. */
export function monacoLanguageForPath(path: string): string {
  if (path.endsWith(".tsx") || path.endsWith(".ts")) return "typescript";
  if (path.endsWith(".jsx") || path.endsWith(".js")) return "javascript";
  if (path.endsWith(".css")) return "css";
  if (path.endsWith(".html")) return "html";
  if (path.endsWith(".json")) return "json";
  if (path.endsWith(".md")) return "markdown";
  if (path.endsWith(".svg")) return "xml";
  return "plaintext";
}

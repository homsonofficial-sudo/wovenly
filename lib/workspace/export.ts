import { strToU8, zipSync } from "fflate";
import {
  isAllowedPath,
  isSafeDependencyVersion,
  sanitizePackageJson,
  type GeneratedFile,
} from "../ai/files";

/**
 * ZIP export (Milestone 6). Builds a runnable Vite + React +
 * TypeScript project from the stored files.
 *
 * Stored package.json deliberately contains only allowlisted
 * runtime deps (react, react-dom, lucide-react) — the sanitiser
 * strips everything else, including vite itself. So the exported
 * copy (and only the exported copy) gets the build tooling added
 * back as devDependencies plus a vite.config.ts, otherwise
 * `npm run dev` in the unzipped folder would fail. Stored files
 * are never modified.
 */

export function slugifyProjectName(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60)
    .replace(/-+$/g, "");
  return slug || "wovenly-site";
}

const VITE_CONFIG = `import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
});
`;

function exportPackageJson(
  existing: string | undefined,
  projectName: string,
): string {
  // Re-run the allowlist sanitiser on the stored copy: export must
  // never trust stored dependencies/scripts (defence in depth).
  const sanitized = sanitizePackageJson([
    { path: "package.json", content: existing ?? "{}" },
  ]).files[0].content;
  let parsed: Record<string, unknown> = {};
  {
    try {
      const value = JSON.parse(sanitized) as unknown;
      if (value && typeof value === "object") {
        parsed = value as Record<string, unknown>;
      }
    } catch {
      parsed = {};
    }
  }
  const section = (value: unknown): Record<string, string> => {
    const out: Record<string, string> = {};
    if (value && typeof value === "object") {
      for (const [name, version] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (typeof version === "string") out[name] = version;
      }
    }
    return out;
  };
  const dependencies = {
    react: "^19.0.0",
    "react-dom": "^19.0.0",
    "lucide-react": "^0.469.0",
    ...section(parsed.dependencies),
  };
  const safeDev = Object.fromEntries(
    Object.entries(section(parsed.devDependencies)).filter(([, v]) =>
      isSafeDependencyVersion(v),
    ),
  );
  const devDependencies = {
    ...safeDev,
    // Build tooling the stored (allowlisted) package.json lacks.
    vite: "^6.3.0",
    "@vitejs/plugin-react": "^4.4.0",
    typescript: "^5.8.0",
    "@types/react": "^19.0.0",
    "@types/react-dom": "^19.0.0",
  };
  // Stored scripts are never carried into the export.
  const scripts = {
    dev: "vite",
    build: "vite build",
    preview: "vite preview",
  };

  return (
    JSON.stringify(
      {
        name:
          typeof parsed.name === "string" && parsed.name.trim()
            ? parsed.name.trim().slice(0, 80)
            : slugifyProjectName(projectName),
        private: true,
        version: "1.0.0",
        type: "module",
        scripts,
        dependencies,
        devDependencies,
      },
      null,
      2,
    ) + "\n"
  );
}

function generatedReadme(projectName: string): string {
  return `# ${projectName}

A website generated with [Wovenly](https://wovenly-gamma.vercel.app) —
real React + TypeScript files, yours to keep and edit.

## Run it locally

Requirements: Node.js 20+ and npm.

\`\`\`bash
npm install
npm run dev
\`\`\`

Then open the local URL Vite prints (usually http://localhost:5173).

## Build for production

\`\`\`bash
npm run build
npm run preview
\`\`\`

\`npm run build\` outputs a static site to \`dist/\` that you can deploy
to any static host.

## Notes

- Front-end only: this site has no backend or database.
- Styling is plain CSS in \`src/styles.css\`; the app entry is
  \`src/main.tsx\` and the root component is \`src/App.tsx\`.
`;
}

export interface ExportEntry {
  path: string;
  content: string;
}

/**
 * The exact entries that go into the ZIP. Throws on any unsafe
 * path — an export must never contain traversal entries, even if
 * a stored row somehow has one.
 */
export function buildExportEntries(
  files: GeneratedFile[],
  projectName: string,
): ExportEntry[] {
  const seen = new Set<string>();
  const entries: ExportEntry[] = [];
  for (const file of files) {
    if (!isAllowedPath(file.path)) {
      throw new Error(`Unsafe file path in project: ${file.path}`);
    }
    if (seen.has(file.path)) {
      throw new Error(`Duplicate file path in project: ${file.path}`);
    }
    seen.add(file.path);
    entries.push({ path: file.path, content: file.content });
  }
  if (entries.length === 0) {
    throw new Error("This project has no files to export yet.");
  }

  const packageEntry = entries.find((e) => e.path === "package.json");
  const exportedPackageJson = exportPackageJson(
    packageEntry?.content,
    projectName,
  );
  if (packageEntry) {
    packageEntry.content = exportedPackageJson;
  } else {
    entries.push({ path: "package.json", content: exportedPackageJson });
  }

  if (!seen.has("vite.config.ts")) {
    entries.push({ path: "vite.config.ts", content: VITE_CONFIG });
  }
  if (!seen.has("README.md")) {
    entries.push({
      path: "README.md",
      content: generatedReadme(projectName),
    });
  }

  return entries.sort((a, b) => a.path.localeCompare(b.path));
}

export function buildProjectZip(
  files: GeneratedFile[],
  projectName: string,
): { filename: string; bytes: Uint8Array } {
  const entries = buildExportEntries(files, projectName);
  const zipped = zipSync(
    Object.fromEntries(entries.map((e) => [e.path, strToU8(e.content)])),
    { level: 6 },
  );
  return { filename: `${slugifyProjectName(projectName)}.zip`, bytes: zipped };
}

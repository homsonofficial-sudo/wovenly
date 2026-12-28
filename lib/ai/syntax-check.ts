import ts from "typescript";

/**
 * Real syntax check for AI-generated TS/TSX/JS/JSX files, using the
 * TypeScript parser (parse diagnostics only — no type checking, no
 * execution; generated code stays data). The heuristic truncation
 * guards in files.ts catch cut-off files, but a complete-looking
 * App.tsx can still contain a JSX syntax error (mismatched tags,
 * stray tokens) that only blows up in the Sandpack preview. Parsing
 * here rejects it at validation time so the continuation/repair
 * retry regenerates instead of saving broken code.
 *
 * SERVER ONLY: the typescript package is ~8 MB and must never reach
 * the client bundle. files.ts is client-reachable (the workspace
 * imports it via lib/workspace/*), so this check deliberately lives
 * in its own module imported only by server validation paths
 * (single-file, parse-files, edit). Do not import it from any
 * component or client-reachable module.
 */

const SCRIPT_KINDS: Record<string, ts.ScriptKind> = {
  ".tsx": ts.ScriptKind.TSX,
  ".ts": ts.ScriptKind.TS,
  ".jsx": ts.ScriptKind.JSX,
  ".js": ts.ScriptKind.JS,
  ".mjs": ts.ScriptKind.JS,
};

function scriptKindFor(path: string): ts.ScriptKind | null {
  const dot = path.lastIndexOf(".");
  if (dot === -1) return null;
  return SCRIPT_KINDS[path.slice(dot).toLowerCase()] ?? null;
}

/**
 * First parse error in a generated code file as a specific problem
 * string ("src/App.tsx has a syntax error at line 119: ..."), or
 * null when the file parses cleanly (or isn't a code file we parse).
 */
export function syntaxProblem(path: string, content: string): string | null {
  const kind = scriptKindFor(path);
  if (kind === null) return null;
  const source = ts.createSourceFile(
    path,
    content,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ false,
    kind,
  );
  // parseDiagnostics is populated by createSourceFile; it is not in
  // the public .d.ts surface in every TS version, so read it through
  // a narrow structural type.
  const diagnostics =
    (source as { parseDiagnostics?: readonly ts.DiagnosticWithLocation[] })
      .parseDiagnostics ?? [];
  const first = diagnostics[0];
  if (!first) return null;
  const { line } = source.getLineAndCharacterOfPosition(first.start ?? 0);
  const message = ts.flattenDiagnosticMessageText(first.messageText, " ");
  return `${path} has a syntax error at line ${line + 1}: ${message} — rewrite the complete file with valid syntax`;
}

/** First syntax problem across a generated file set, or null. */
export function syntaxProblemForFiles(
  files: ReadonlyArray<{ path: string; content: string }>,
): string | null {
  for (const file of files) {
    const problem = syntaxProblem(file.path, file.content);
    if (problem) return problem;
  }
  return null;
}

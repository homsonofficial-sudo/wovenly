import { describe, expect, it } from "vitest";
import { syntaxProblem, syntaxProblemForFiles } from "./syntax-check";
import {
  isSalvageablePartial,
  specificFileError,
  validateCompleteFiles,
  validateSingleFile,
} from "./single-file";
import { validateGeneratedFiles } from "./parse-files";

// Complete-looking App.tsx (balanced braces, clean ending, default
// export) whose JSX is broken: <span> closed by </div>. The old
// heuristic guards passed this; it only failed in the preview.
const BROKEN_APP = `import { useState } from "react";

export default function App() {
  const [open, setOpen] = useState(false);
  return (
    <main className="site">
      <header className="hero">
        <h1>Discover Assam</h1>
        <span className="badge">Northeast India</div>
        <button onClick={() => setOpen(!open)}>Explore</button>
      </header>
    </main>
  );
}
`;

const GOOD_APP = `import { useState } from "react";

export default function App() {
  const [open, setOpen] = useState(false);
  return (
    <main className="site">
      <header className="hero">
        <h1>Discover Assam</h1>
        <span className="badge">Northeast India</span>
        <button onClick={() => setOpen(!open)}>
          {open ? "Close" : "Explore"}
        </button>
      </header>
    </main>
  );
}
`;

const INDEX_HTML = `<!doctype html>
<html lang="en">
  <head><title>Discover Assam</title></head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>`;

const MAIN_TSX = `import React from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
`;

describe("syntaxProblem", () => {
  it("rejects broken JSX with the first error and its line", () => {
    const problem = syntaxProblem("src/App.tsx", BROKEN_APP);
    expect(problem).toContain("src/App.tsx has a syntax error at line 9");
    expect(problem).toContain("span");
  });

  it("accepts valid TSX, including generics-free comparisons in JSX", () => {
    expect(syntaxProblem("src/App.tsx", GOOD_APP)).toBeNull();
    expect(syntaxProblem("src/main.tsx", MAIN_TSX)).toBeNull();
  });

  it("ignores non-code files", () => {
    expect(syntaxProblem("src/styles.css", ".a { color: red;")).toBeNull();
    expect(syntaxProblem("index.html", "<div><span></div>")).toBeNull();
    expect(syntaxProblem("README.md", "# hi <span>")).toBeNull();
  });

  it("finds the first broken file in a set", () => {
    const problem = syntaxProblemForFiles([
      { path: "src/main.tsx", content: MAIN_TSX },
      { path: "src/App.tsx", content: BROKEN_APP },
    ]);
    expect(problem).toContain("syntax error");
  });
});

describe("syntax check wired into validation", () => {
  it("validateSingleFile rejects broken App.tsx as salvageable", () => {
    const result = validateSingleFile("src/App.tsx", BROKEN_APP);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problem).toContain("syntax error at line 9");
      expect(isSalvageablePartial(result.problem, BROKEN_APP)).toBe(true);
      expect(specificFileError("src/App.tsx", result.problem)).toContain(
        "syntax error at line 9",
      );
    }
    expect(validateSingleFile("src/App.tsx", GOOD_APP).ok).toBe(true);
  });

  it("validateCompleteFiles rejects a set with broken JSX", () => {
    const result = validateCompleteFiles({
      siteName: "Discover Assam",
      files: [
        { path: "index.html", content: INDEX_HTML },
        { path: "src/main.tsx", content: MAIN_TSX },
        { path: "src/App.tsx", content: BROKEN_APP },
      ],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toContain("syntax error");
  });

  it("validateGeneratedFiles (single-shot) rejects broken JSX", () => {
    const text = [
      "SUMMARY: Assam tourism site.",
      "===FILE: index.html===",
      INDEX_HTML,
      "===FILE: src/main.tsx===",
      MAIN_TSX,
      "===FILE: src/App.tsx===",
      BROKEN_APP,
      "===END===",
    ].join("\n");
    const result = validateGeneratedFiles(text);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toContain("syntax error");
  });
});

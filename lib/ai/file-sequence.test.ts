import { describe, expect, it } from "vitest";
import {
  FILE_SEQUENCE,
  initialSequenceState,
  isSequenceComplete,
  parseSseBuffer,
  remainingFiles,
  sequenceAppendChunk,
  sequenceCompleteFile,
  sequenceFailFile,
  sequenceResetStream,
  sequenceStartFile,
  singleFileSystemPrompt,
  singleFileUserPrompt,
  summarizeFile,
  templatedPackageJson,
  usesFileByFile,
} from "./file-sequence";
import {
  extractSingleFileContent,
  validateCompleteFiles,
  validateSingleFile,
} from "./single-file";
import type { WebsitePlan } from "@/lib/validations/plan";

const plan: WebsitePlan = {
  siteName: "Discover Assam",
  tagline: "Gateway to the Northeast",
  audience: "Travellers",
  summary: "Tourism site",
  sections: [
    { name: "Hero", purpose: "Welcome", content: "Headline" },
    { name: "Destinations", purpose: "Places", content: "Kaziranga" },
  ],
  design: {
    direction: "Lush green",
    colors: [
      { name: "Forest", hex: "#14532D", usage: "primary" },
      { name: "Cream", hex: "#FFF7E6", usage: "background" },
    ],
    typography: "Fraunces + Inter",
  },
  features: ["Packages", "Contact form"],
};

describe("file sequence", () => {
  it("orders index -> main -> App -> styles -> templated package.json", () => {
    expect(FILE_SEQUENCE.map((f) => f.path)).toEqual([
      "index.html",
      "src/main.tsx",
      "src/App.tsx",
      "src/styles.css",
      "package.json",
    ]);
    expect(FILE_SEQUENCE.at(-1)?.templated).toBe(true);
    // Largest file fits a slow model inside one route request.
    expect(FILE_SEQUENCE[2].maxChars).toBe(3_500);
    expect(FILE_SEQUENCE[3].maxChars).toBe(2_500);
  });

  it("only Nemotron uses file-by-file", () => {
    expect(usesFileByFile("nemotron-super")).toBe(true);
    expect(usesFileByFile("auto")).toBe(false);
    expect(usesFileByFile("gemini-flash-lite")).toBe(false);
  });

  it("resume keeps completed files and restarts at the failed file", () => {
    let state = sequenceStartFile(initialSequenceState, "index.html");
    state = sequenceAppendChunk(state, "<html>");
    state = sequenceCompleteFile(state, { path: "index.html", content: "<html/>" });
    state = sequenceStartFile(state, "src/main.tsx");
    state = sequenceFailFile(state, "src/main.tsx", "timed out");
    expect(state.completed).toHaveLength(1);
    expect(remainingFiles(state).map((f) => f.path)).toEqual([
      "src/main.tsx",
      "src/App.tsx",
      "src/styles.css",
      "package.json",
    ]);
    expect(isSequenceComplete(state)).toBe(false);
    for (const spec of remainingFiles(state)) {
      state = sequenceCompleteFile(state, { path: spec.path, content: "x" });
    }
    expect(isSequenceComplete(state)).toBe(true);
  });

  it("reset clears the live pane for a retry attempt", () => {
    let state = sequenceStartFile(initialSequenceState, "src/App.tsx");
    state = sequenceAppendChunk(state, "partial");
    expect(sequenceResetStream(state).streamingText).toBe("");
  });

  it("templated package.json is allowlist-only and slugified", () => {
    const parsed = JSON.parse(templatedPackageJson("Discover Assam!"));
    expect(parsed.name).toBe("discover-assam");
    expect(Object.keys(parsed.dependencies)).toEqual([
      "react",
      "react-dom",
      "lucide-react",
    ]);
  });

  it("summarizeFile extracts App class names for the CSS step", () => {
    const summary = summarizeFile({
      path: "src/App.tsx",
      content: '<div className="hero hero-title"><p className="hero" /></div>',
    });
    expect(summary).toContain("hero, hero-title");
  });
});

describe("SSE parsing", () => {
  it("parses complete events and keeps the partial rest", () => {
    const chunk = 'data: {"type":"chunk","text":"hi"}\n\ndata: {"type":"res';
    const first = parseSseBuffer(chunk);
    expect(first.events).toEqual([{ type: "chunk", text: "hi" }]);
    const second = parseSseBuffer(first.rest + 'et"}\n\n');
    expect(second.events).toEqual([{ type: "reset" }]);
    expect(second.rest).toBe("");
  });
});

describe("single-file validation", () => {
  it("accepts raw content and strips fences/markers", () => {
    expect(extractSingleFileContent("```tsx\nexport default App;\n```")).toBe(
      "export default App;",
    );
    const ok = validateSingleFile(
      "src/App.tsx",
      "export default function App() { return null; }",
    );
    expect(ok.ok).toBe(true);
  });

  it("rejects empty, oversized, templated and structurally wrong files", () => {
    expect(validateSingleFile("src/App.tsx", "  ").ok).toBe(false);
    expect(validateSingleFile("package.json", "{}").ok).toBe(false);
    expect(validateSingleFile("src/App.tsx", "x".repeat(20_000)).ok).toBe(false);
    expect(validateSingleFile("index.html", "<html></html>").ok).toBe(false);
    expect(
      validateSingleFile("src/main.tsx", 'import App from "./App";').ok,
    ).toBe(false);
    expect(validateSingleFile("src/App.tsx", "function App() {}").ok).toBe(false);
  });

  it("prompts carry the budget, plan and previous-file summaries", () => {
    const spec = FILE_SEQUENCE[3];
    expect(singleFileSystemPrompt(spec)).toContain("2,500 characters");
    const prompt = singleFileUserPrompt({
      file: spec,
      name: "Assam",
      description: null,
      prompt: "tourist website",
      plan,
      previousFiles: [{ path: "src/App.tsx", summary: "classes: hero" }],
      appContent: '<div className="hero" />',
    });
    expect(prompt).toContain("classes: hero");
    expect(prompt).toContain("Discover Assam");
    expect(prompt).toContain("Write src/styles.css now");
  });
});

describe("generate-complete validation", () => {
  const files = [
    { path: "index.html", content: '<div id="root"></div>' },
    { path: "src/main.tsx", content: 'import "./styles.css";' },
    { path: "src/App.tsx", content: "export default function App() {}" },
    { path: "src/styles.css", content: "body{}" },
    { path: "package.json", content: "{}" },
  ];

  it("accepts a complete set with a default summary", () => {
    const result = validateCompleteFiles({ files, siteName: "Discover Assam" });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.summary).toContain("Discover Assam");
  });

  it("rejects missing required files, duplicates and bad paths", () => {
    expect(
      validateCompleteFiles({ files: files.slice(1), siteName: "X" }).ok,
    ).toBe(false);
    expect(
      validateCompleteFiles({ files: [...files, files[0]], siteName: "X" }).ok,
    ).toBe(false);
    expect(
      validateCompleteFiles({
        files: [...files, { path: "../evil.ts", content: "x" }],
        siteName: "X",
      }).ok,
    ).toBe(false);
  });
});

import { describe, expect, it } from "vitest";
import {
  appendContinuation,
  autoResumeDecision,
  AUTO_RESUME_DELAY_MS,
  AUTO_RESUME_MAX_ATTEMPTS,
  AUTO_RESUME_ZERO_TOKEN_MAX_ATTEMPTS,
  isZeroTokenFailure,
  SSE_HEARTBEAT_COMMENT,
  SSE_HEARTBEAT_MS,
  isNonRetryableGenerationError,
  continuationPrompt,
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
  sequenceStateFromStored,
  singleFileSystemPrompt,
  singleFileUserPrompt,
  summarizeFile,
  templatedFileContent,
  templatedIndexHtml,
  templatedMainTsx,
  templatedPackageJson,
  usesFileByFile,
} from "./file-sequence";
import {
  extractSingleFileContent,
  isSalvageablePartial,
  specificFileError,
  validateCompleteFiles,
  validateContinuedFile,
  validateSingleFile,
} from "./single-file";
import { truncationProblem } from "./files";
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
  it("orders templated index/main -> AI App/styles -> templated package.json", () => {
    expect(FILE_SEQUENCE.map((f) => f.path)).toEqual([
      "index.html",
      "src/main.tsx",
      "src/App.tsx",
      "src/styles.css",
      "package.json",
    ]);
    // Only App.tsx + styles.css cost an AI request.
    expect(
      FILE_SEQUENCE.filter((f) => !f.templated).map((f) => f.path),
    ).toEqual(["src/App.tsx", "src/styles.css"]);
    expect(
      FILE_SEQUENCE.filter((f) => f.templated).every(
        (f) => f.maxOutputTokens === 0,
      ),
    ).toBe(true);
    // Largest file fits a slow model inside one route request.
    expect(FILE_SEQUENCE[2].maxChars).toBe(9_000);
    expect(FILE_SEQUENCE[3].maxChars).toBe(6_000);
  });

  it("NVIDIA choices use file-by-file; Gemini/Auto do not", () => {
    expect(usesFileByFile("nemotron-super")).toBe(true);
    expect(usesFileByFile("glm-flash")).toBe(true);
    expect(usesFileByFile("minimax-flash")).toBe(true);
    expect(usesFileByFile("laguna-xs")).toBe(true);
    expect(usesFileByFile("kimi-k3")).toBe(true);
    expect(usesFileByFile("auto")).toBe(false);
    expect(usesFileByFile("gemini-flash-lite")).toBe(false);
  });

  it("resume keeps completed files and restarts at the failed file", () => {
    let state = sequenceStartFile(initialSequenceState, "src/App.tsx");
    state = sequenceAppendChunk(state, "export default");
    state = sequenceCompleteFile(state, {
      path: "src/App.tsx",
      content: "export default function App() { return null; }",
    });
    state = sequenceStartFile(state, "src/styles.css");
    state = sequenceFailFile(state, "src/styles.css", "timed out");
    expect(state.completed).toHaveLength(1);
    expect(remainingFiles(state).map((f) => f.path)).toEqual([
      "index.html",
      "src/main.tsx",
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

  it("templated index.html carries plan title, root div and entry script", () => {
    const html = templatedIndexHtml({
      siteName: "Discover <Assam> & Co",
      tagline: 'Tea "gardens" & wildlife',
    });
    expect(html).toContain("<title>Discover &lt;Assam&gt; &amp; Co</title>");
    expect(html).toContain('content="Tea &quot;gardens&quot; &amp; wildlife"');
    expect(html).toContain('<div id="root"></div>');
    expect(html).toContain('<script type="module" src="/src/main.tsx"></script>');
    expect(html.trim().endsWith("</html>")).toBe(true);
    expect(truncationProblem("index.html", html)).toBeNull();
  });

  it("templated main.tsx is a complete entry point", () => {
    const main = templatedMainTsx();
    expect(main).toContain('import "./styles.css"');
    expect(main).toContain("createRoot");
    expect(main).toContain("</React.StrictMode>");
    expect(truncationProblem("src/main.tsx", main)).toBeNull();
  });

  it("templatedFileContent covers templated files only", () => {
    expect(templatedFileContent("index.html", plan)).toContain(
      "<title>Discover Assam</title>",
    );
    expect(templatedFileContent("src/main.tsx", plan)).toContain("createRoot");
    expect(
      JSON.parse(templatedFileContent("package.json", plan) ?? "{}").name,
    ).toBe("discover-assam");
    expect(templatedFileContent("src/App.tsx", plan)).toBeNull();
    expect(templatedFileContent("src/styles.css", plan)).toBeNull();
    expect(templatedFileContent("index.html", null)).toContain(
      "<title>My Website</title>",
    );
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

  it("ignores heartbeat comments between events", () => {
    expect(SSE_HEARTBEAT_MS).toBe(10_000);
    const { events, rest } = parseSseBuffer(
      SSE_HEARTBEAT_COMMENT +
        'data: {"type":"chunk","text":"hi"}\n\n' +
        SSE_HEARTBEAT_COMMENT,
    );
    expect(events).toEqual([{ type: "chunk", text: "hi" }]);
    expect(rest).toBe("");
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
    // Templated files are never accepted from the AI.
    for (const path of ["index.html", "src/main.tsx"]) {
      const result = validateSingleFile(path, "anything");
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.problem).toContain("not an AI-generated file");
    }
    expect(validateSingleFile("src/App.tsx", "function App() {}").ok).toBe(false);
  });

  it("truncation guard rejects main.tsx cut off after <React.StrictMode>", () => {
    const truncated = [
      "// Entry point for the generated Discover Assam website.",
      'import React from "react";',
      'import { createRoot } from "react-dom/client";',
      'import App from "./App";',
      'import "./styles.css";',
      "",
      'createRoot(document.getElementById("root")!).render(',
      "  <React.StrictMode>",
    ].join("\n");
    const problem = truncationProblem("src/main.tsx", truncated);
    expect(problem).toMatch(/truncated/);
    expect(isSalvageablePartial(problem ?? "", truncated)).toBe(true);
    // The templated replacement is always complete.
    expect(truncationProblem("src/main.tsx", templatedMainTsx())).toBeNull();
    // Missing createRoot / render each fail the guard.
    expect(truncationProblem("src/main.tsx", 'import "./styles.css";')).not.toBeNull();
    expect(
      truncationProblem("src/main.tsx", 'import "./styles.css"; createRoot(el);'),
    ).not.toBeNull();
  });

  it("rejects truncated index.html and styles.css, accepts complete ones", () => {
    expect(
      truncationProblem(
        "index.html",
        '<html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script>',
      ),
    ).not.toBeNull();
    expect(
      truncationProblem("index.html", templatedIndexHtml(plan)),
    ).toBeNull();
    expect(validateSingleFile("src/styles.css", "body { margin: 0;").ok).toBe(
      false,
    );
    expect(
      validateSingleFile("src/styles.css", "body { margin: 0; } .hero {").ok,
    ).toBe(false);
    expect(validateSingleFile("src/styles.css", "body { margin: 0; }").ok).toBe(
      true,
    );
  });

  it("prompts carry the budget, plan and previous-file summaries", () => {
    const spec = FILE_SEQUENCE[3];
    expect(singleFileSystemPrompt(spec)).toContain("6,000 characters");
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
    {
      path: "index.html",
      content: '<html><body><div id="root"></div></body></html>',
    },
    {
      path: "src/main.tsx",
      content:
        'import { createRoot } from "react-dom/client";\nimport "./styles.css";\ncreateRoot(document.getElementById("root")!).render(<App />);',
    },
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

describe("continuation salvage", () => {
  const partial =
    'export default function App() {\n  return (\n    <main className="hero">\n      <h1>Discover Assam — wildlife, tea gardens and ancient culture</h1>\n      <p>Explore Kaziranga, Majuli and Guwahati with local guides.</p>\n      <label><input type';
  const continuation =
    '="text" placeholder="Name" /></label>\n    </main>\n  );\n}\n';

  it("partial alone is truncated; partial + continuation validates", () => {
    const before = validateSingleFile("src/App.tsx", partial);
    expect(before.ok).toBe(false);
    if (!before.ok) {
      expect(before.problem).toMatch(/truncated/);
      expect(isSalvageablePartial(before.problem, partial)).toBe(true);
    }
    const after = validateContinuedFile("src/App.tsx", partial, continuation);
    expect(after.ok).toBe(true);
    if (after.ok) {
      expect(after.data.content).toContain('<input type="text"');
      expect(after.data.content.trim().endsWith("}")).toBe(true);
    }
  });

  it("appendContinuation strips fences and repeated overlap", () => {
    expect(appendContinuation("abc", "```tsx\ndef\n```")).toBe("abcdef");
    const repeated = appendContinuation(partial, partial.slice(-40) + continuation);
    expect(repeated).toBe(partial + continuation);
    expect(appendContinuation(partial, "  ")).toBe(partial);
  });

  it("continuation prompt carries instruction, exact tail and no-repeat rule", () => {
    const spec = FILE_SEQUENCE[2];
    const prompt = continuationPrompt({
      file: spec,
      partial,
      problem: "src/App.tsx looks truncated (unbalanced braces 3/1)",
    });
    expect(prompt).toContain(spec.instruction);
    expect(prompt).toContain(
      "Continue EXACTLY from this point, output only the remaining code, no repetition, no fences:",
    );
    expect(prompt).toContain(partial.slice(-1_500));
  });

  it("salvage gate needs a truncation-like problem and >200 chars", () => {
    expect(isSalvageablePartial("looks truncated", "x".repeat(201))).toBe(true);
    expect(isSalvageablePartial("looks truncated", "x".repeat(200))).toBe(false);
    expect(
      isSalvageablePartial("src/App.tsx is 9000 chars, over budget", "x".repeat(500)),
    ).toBe(false);
  });

  it("specific errors name the file and exact problem, never generic", () => {
    expect(
      specificFileError(
        "src/App.tsx",
        "src/App.tsx looks truncated (unbalanced braces 14/9) — write the complete file, more concisely",
      ),
    ).toBe("src/App.tsx was truncated (unbalanced braces 14/9)");
    expect(specificFileError("src/App.tsx", "the response was empty")).toBe(
      "src/App.tsx came back empty",
    );
    expect(
      specificFileError("index.html", "index.html is missing <div id=\"root\"></div>"),
    ).toContain("index.html couldn't be used:");
  });

  it("sequence state keeps partial for resume-continuation", () => {
    let state = sequenceStartFile(initialSequenceState, "src/App.tsx");
    state = sequenceAppendChunk(state, partial);
    state = sequenceFailFile(state, "src/App.tsx", "truncated", {
      path: "src/App.tsx",
      content: partial,
      problem: "unbalanced braces",
    });
    expect(state.partial?.content).toBe(partial);
    expect(state.streamingText).toBe(partial);
    const resumed = sequenceStartFile(state, "src/App.tsx", partial);
    expect(resumed.streamingText).toBe(partial);
    expect(resumed.partial?.path).toBe("src/App.tsx");
    const done = sequenceCompleteFile(resumed, {
      path: "src/App.tsx",
      content: partial + continuation,
    });
    expect(done.partial).toBeNull();
  });

  it("SSE error events carry the partial", () => {
    const { events } = parseSseBuffer(
      'data: {"type":"error","error":"src/App.tsx was truncated (unbalanced braces 3/1)","partial":{"path":"src/App.tsx","content":"abc","problem":"unbalanced"}}\n\n',
    );
    expect(events[0].type).toBe("error");
    if (events[0].type === "error") {
      expect(events[0].partial?.content).toBe("abc");
      expect(events[0].error).toContain("was truncated");
    }
  });
});

describe("mediator stored state", () => {
  it("null when nothing stored", () => {
    expect(sequenceStateFromStored({ completed: [], partial: null })).toBeNull();
  });

  it("restores completed + partial with resume point at partial", () => {
    const state = sequenceStateFromStored({
      completed: [
        { path: "src/styles.css", content: "css" },
        { path: "README.md", content: "ignored" },
      ],
      partial: { path: "src/App.tsx", content: "partial code", problem: "truncated" },
    });
    expect(state?.completed.map((f) => f.path)).toEqual(["src/styles.css"]);
    expect(state?.failedPath).toBe("src/App.tsx");
    expect(state?.partial?.content).toBe("partial code");
    expect(state?.streamingText).toBe("partial code");
    expect(state && remainingFiles(state).map((f) => f.path)).toEqual([
      "index.html", "src/main.tsx", "src/App.tsx", "package.json",
    ]);
  });

  it("completed-only resumes at next AI file, skipping templated", () => {
    const state = sequenceStateFromStored({
      completed: [{ path: "src/App.tsx", content: "app" }],
      partial: null,
    });
    expect(state?.failedPath).toBe("src/styles.css");
    expect(state?.partial).toBeNull();
  });

  it("partial for an already-completed file is dropped", () => {
    const state = sequenceStateFromStored({
      completed: [{ path: "src/App.tsx", content: "app" }],
      partial: { path: "src/App.tsx", content: "x", problem: "truncated" },
    });
    expect(state?.partial).toBeNull();
    expect(state?.failedPath).toBe("src/styles.css");
  });

  it("all AI files done still resumable for templated files", () => {
    const state = sequenceStateFromStored({
      completed: FILE_SEQUENCE.filter((f) => !f.templated).map((f) => ({
        path: f.path, content: "x",
      })),
      partial: null,
    });
    expect(state?.failedPath).toBe("index.html");
  });
});

describe("auto-resume decision", () => {
  const truncated = {
    path: "src/App.tsx",
    message:
      "src/App.tsx was truncated (timed out mid-stream) — resume to continue from the partial file.",
    partial: { path: "src/App.tsx", content: "x".repeat(500), problem: "truncated" },
  };

  it("auto-continues a truncated file with a partial, labelled by attempt", () => {
    const decision = autoResumeDecision({ ...truncated, attemptsUsed: 0 });
    expect(decision).toEqual({
      action: "auto-resume",
      attempt: 1,
      delayMs: AUTO_RESUME_DELAY_MS,
      label: "Auto-continuing src/App.tsx (attempt 1)…",
    });
    expect(
      autoResumeDecision({ ...truncated, attemptsUsed: 4 }),
    ).toMatchObject({ action: "auto-resume", attempt: 5 });
  });

  it("auto-resumes failures without a partial too (regenerate the file)", () => {
    for (const message of [
      "NVIDIA Nemotron 3.5 Super (free) couldn't answer after 3 attempts (returned nothing).",
      "src/App.tsx came back empty.",
      "The stream for src/App.tsx ended early. Please retry.",
      "Failed to fetch",
    ]) {
      expect(
        autoResumeDecision({ path: "src/App.tsx", attemptsUsed: 0, message }),
      ).toMatchObject({ action: "auto-resume", attempt: 1 });
    }
  });

  it("surfaces manual Resume only after 10 auto attempts", () => {
    expect(AUTO_RESUME_MAX_ATTEMPTS).toBe(10);
    expect(
      autoResumeDecision({
        ...truncated,
        attemptsUsed: AUTO_RESUME_MAX_ATTEMPTS - 1,
      }),
    ).toMatchObject({ action: "auto-resume", attempt: 10 });
    expect(
      autoResumeDecision({
        ...truncated,
        attemptsUsed: AUTO_RESUME_MAX_ATTEMPTS,
      }),
    ).toEqual({ action: "manual", reason: "exhausted" });
  });

  it("never auto-resumes non-retryable errors (not_configured / auth)", () => {
    const cases = [
      { message: "whatever", kind: "not_configured" },
      {
        message:
          "NVIDIA Nemotron 3.5 Super (free) isn't configured on the server yet — the NVIDIA API key is missing (see docs/03-gemini-setup.md). Pick Auto or another model.",
      },
      { message: "Please sign in again to continue.", status: 401 },
      { message: "Project not found.", status: 404 },
      { message: "Invalid request body.", status: 400 },
      { message: "Forbidden", status: 403 },
    ];
    for (const c of cases) {
      expect(isNonRetryableGenerationError(c)).toBe(true);
      expect(
        autoResumeDecision({ path: "src/App.tsx", attemptsUsed: 0, ...c }),
      ).toEqual({ action: "manual", reason: "non-retryable" });
    }
  });

  it("Stop (aborted) cancels the auto loop immediately", () => {
    expect(
      autoResumeDecision({ ...truncated, attemptsUsed: 0, aborted: true }),
    ).toEqual({ action: "manual", reason: "aborted" });
  });

  it("zero-token / Failed-to-fetch failures cap at 3 auto attempts", () => {
    expect(AUTO_RESUME_ZERO_TOKEN_MAX_ATTEMPTS).toBe(3);
    for (const input of [
      { message: "Failed to fetch" },
      {
        message:
          "GLM 5.3 Flash (free) couldn't answer after 1 attempt (sent no tokens (no first token within 20s)).",
      },
      { message: "whatever", tokensReceived: 0 },
    ]) {
      expect(isZeroTokenFailure(input)).toBe(true);
      expect(
        autoResumeDecision({
          path: "src/App.tsx",
          attemptsUsed: AUTO_RESUME_ZERO_TOKEN_MAX_ATTEMPTS - 1,
          ...input,
        }),
      ).toMatchObject({ action: "auto-resume", attempt: 3 });
      expect(
        autoResumeDecision({
          path: "src/App.tsx",
          attemptsUsed: AUTO_RESUME_ZERO_TOKEN_MAX_ATTEMPTS,
          ...input,
        }),
      ).toEqual({ action: "manual", reason: "exhausted" });
    }
  });

  it("failures that streamed tokens keep the 10-attempt budget", () => {
    // Partial kept from an earlier attempt: not zero-token.
    expect(isZeroTokenFailure(truncated)).toBe(false);
    expect(
      autoResumeDecision({ ...truncated, attemptsUsed: 9 }),
    ).toMatchObject({ action: "auto-resume", attempt: 10 });
    // This attempt streamed chars before dying.
    expect(
      isZeroTokenFailure({ message: "Failed to fetch", tokensReceived: 120 }),
    ).toBe(false);
    expect(
      autoResumeDecision({
        path: "src/App.tsx",
        attemptsUsed: 5,
        message: "Failed to fetch",
        tokensReceived: 120,
      }),
    ).toMatchObject({ action: "auto-resume", attempt: 6 });
  });

  it("transient HTTP failures stay retryable", () => {
    for (const status of [429, 500, 502, 503]) {
      expect(
        autoResumeDecision({
          path: "src/App.tsx",
          attemptsUsed: 0,
          message: "busy",
          status,
        }),
      ).toMatchObject({ action: "auto-resume" });
    }
  });
});

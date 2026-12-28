import { describe, expect, it } from "vitest";
import {
  buildEditPrompt,
  editInstructionSchema,
  mergeEditedFiles,
  repairErrorSchema,
  selectEditContext,
  validateEditOutput,
} from "./edit";
import type { GeneratedFile } from "./files";

const existing: GeneratedFile[] = [
  { path: "index.html", content: '<div id="root"></div>' },
  { path: "src/main.tsx", content: 'import "./styles.css";' },
  { path: "src/App.tsx", content: "export default function App() { return <h1>Hi</h1>; }" },
  { path: "src/styles.css", content: "h1 { color: red; }" },
  {
    path: "package.json",
    content: JSON.stringify({
      name: "site",
      dependencies: { react: "^19.0.0", "react-dom": "^19.0.0", "lucide-react": "^0.469.0" },
    }),
  },
  { path: "README.md", content: "# Site" },
];

describe("edit instruction validation", () => {
  it("accepts a normal instruction and trims it", () => {
    expect(editInstructionSchema.parse("  make the hero dark  ")).toBe(
      "make the hero dark",
    );
  });
  it("rejects too-short and too-long instructions", () => {
    expect(editInstructionSchema.safeParse("hi").success).toBe(false);
    expect(editInstructionSchema.safeParse("x".repeat(2001)).success).toBe(false);
  });
  it("validates repair error text", () => {
    expect(repairErrorSchema.safeParse("App is not defined").success).toBe(true);
    expect(repairErrorSchema.safeParse("").success).toBe(false);
    expect(repairErrorSchema.safeParse("x".repeat(4001)).success).toBe(false);
  });
});

describe("mergeEditedFiles", () => {
  it("replaces changed files and preserves omitted files untouched", () => {
    const result = mergeEditedFiles(
      existing,
      [{ path: "src/styles.css", content: "h1 { color: blue; }" }],
      "Made headings blue.",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.changedPaths).toEqual(["src/styles.css"]);
    expect(result.data.addedPaths).toEqual([]);
    const byPath = new Map(result.data.files.map((f) => [f.path, f.content]));
    expect(byPath.get("src/styles.css")).toBe("h1 { color: blue; }");
    // Omitted files are never deleted or altered.
    expect(byPath.get("src/App.tsx")).toBe(existing[2].content);
    expect(byPath.get("README.md")).toBe("# Site");
    expect(result.data.files).toHaveLength(existing.length);
  });

  it("adds new files within limits", () => {
    const result = mergeEditedFiles(
      existing,
      [{ path: "src/components/Pricing.tsx", content: "export const Pricing = () => null;" }],
      "Added pricing.",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.addedPaths).toEqual(["src/components/Pricing.tsx"]);
    expect(result.data.changedPaths).toEqual(["src/components/Pricing.tsx"]);
    expect(result.data.files).toHaveLength(existing.length + 1);
  });

  it("rejects an edit that changes nothing", () => {
    const result = mergeEditedFiles(
      existing,
      [{ path: "src/styles.css", content: "h1 { color: red; }" }],
      "No-op.",
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problem).toMatch(/identical/);
  });

  it("sanitises package.json dependency changes", () => {
    const result = mergeEditedFiles(
      existing,
      [
        {
          path: "package.json",
          content: JSON.stringify({
            name: "site",
            dependencies: { react: "^19.0.0", axios: "^1.0.0" },
          }),
        },
      ],
      "Added axios.",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const pkg = result.data.files.find((f) => f.path === "package.json");
    expect(pkg?.content).not.toContain("axios");
    expect(result.data.notes.join(" ")).toMatch(/axios/);
  });
});

describe("validateEditOutput", () => {
  it("parses delimiter output and merges", () => {
    const text = [
      "SUMMARY: Dark hero.",
      "===FILE: src/styles.css===",
      "h1 { color: white; background: black; }",
      "===END===",
    ].join("\n");
    const result = validateEditOutput(text, existing);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.summary).toBe("Dark hero.");
    expect(result.data.changedPaths).toEqual(["src/styles.css"]);
  });

  it("rejects path traversal with a named problem", () => {
    const text = [
      "SUMMARY: Evil.",
      "===FILE: ../secret.txt===",
      "nope",
      "===END===",
    ].join("\n");
    const result = validateEditOutput(text, existing);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.problem).toContain("../secret.txt");
  });

  it("rejects prose with no file blocks", () => {
    const result = validateEditOutput("Sure! I made it dark.", existing);
    expect(result.ok).toBe(false);
  });
});

describe("buildEditPrompt", () => {
  it("includes instruction, current files and history", () => {
    const prompt = buildEditPrompt({
      projectName: "Discover Assam",
      planSummary: "Discover Assam — Gateway to the Northeast.",
      files: existing,
      history: [
        { role: "user", content: "make the hero dark" },
        { role: "assistant", content: "Dark hero done. (version 2)" },
      ],
      instruction: "now add a pricing section",
      mode: "edit",
    });
    expect(prompt).toContain("now add a pricing section");
    expect(prompt).toContain("===FILE: src/App.tsx===");
    expect(prompt).toContain("make the hero dark");
    expect(prompt).toContain("Discover Assam");
  });

  it("repair prompt frames the preview error and minimal fix", () => {
    const prompt = buildEditPrompt({
      projectName: "Discover Assam",
      files: existing,
      history: [],
      instruction: "Pricing is not defined (src/App.tsx)",
      mode: "repair",
    });
    expect(prompt).toContain("live preview shows this error");
    expect(prompt).toContain("Pricing is not defined");
    expect(prompt).toContain("smallest possible change");
  });

  it("omits oversized context files but names them", () => {
    const big: GeneratedFile[] = [
      ...existing,
      { path: "src/big.ts", content: "x".repeat(60_000) },
    ];
    const { included, omittedPaths } = selectEditContext(big);
    expect(omittedPaths).toContain("src/big.ts");
    expect(included.map((f) => f.path)).toContain("src/App.tsx");
    const prompt = buildEditPrompt({
      projectName: "Site",
      files: big,
      history: [],
      instruction: "make it blue",
      mode: "edit",
    });
    expect(prompt).toContain("src/big.ts");
    expect(prompt).toContain("kept unchanged");
    expect(prompt).not.toContain("x".repeat(1000));
  });
});

import { describe, expect, it, vi } from "vitest";
import { generateText, type GeminiClient } from "./gemini";
import { createOpenRouterClient } from "./openrouter";
import { parseGeneratedFiles, validateGeneratedFiles } from "./parse-files";
import { GENERATE_SYSTEM_PROMPT } from "./prompts";

const SITE = `SUMMARY: A warm photography portfolio.
===FILE: index.html===
<!doctype html>
<html><head><title>Lens</title></head>
<body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>
===FILE: src/main.tsx===
import { createRoot } from "react-dom/client";
import App from "./App";
import "./styles.css";
createRoot(document.getElementById("root")!).render(<App />);
===FILE: src/App.tsx===
export default function App() {
  const label = "Quotes \\"and\\" backticks \`stay raw\`";
  return <main><h1>{label}</h1></main>;
}
===FILE: src/styles.css===
body { margin: 0; }
===END===`;

describe("parseGeneratedFiles", () => {
  it("parses the delimiter format with raw unescaped content", () => {
    const result = parseGeneratedFiles(SITE);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.data.summary).toBe("A warm photography portfolio.");
    expect(result.data.files.map((f) => f.path)).toEqual([
      "index.html",
      "src/main.tsx",
      "src/App.tsx",
      "src/styles.css",
    ]);
    expect(result.data.files[2].content).toContain("backticks `stay raw`");
    expect(result.data.files[0].content).not.toContain("===END===");
  });

  it("tolerates a markdown fence around the whole response", () => {
    const result = parseGeneratedFiles("```\n" + SITE + "\n```");
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.files).toHaveLength(4);
  });

  it("tolerates prose before SUMMARY and after END", () => {
    const result = parseGeneratedFiles(
      "Here is your website:\n\n" + SITE + "\nHope you like it!",
    );
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.summary).toBe("A warm photography portfolio.");
      expect(result.data.files[3].content).toBe("body { margin: 0; }");
    }
  });

  it("tolerates a missing END marker", () => {
    const result = parseGeneratedFiles(SITE.replace("\n===END===", ""));
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.files).toHaveLength(4);
  });

  it("tolerates CRLF line endings", () => {
    const result = parseGeneratedFiles(SITE.replace(/\n/g, "\r\n"));
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.data.files[1].content).not.toContain("\r");
      expect(result.data.summary).toBe("A warm photography portfolio.");
    }
  });

  it("defaults the summary when SUMMARY is missing", () => {
    const result = parseGeneratedFiles(
      SITE.replace("SUMMARY: A warm photography portfolio.\n", ""),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.summary).toBe("Generated website.");
  });

  it("reports a specific problem when no file blocks exist", () => {
    const result = parseGeneratedFiles('{"summary":"json","files":[]}');
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toContain("===FILE:");
  });
});

describe("validateGeneratedFiles", () => {
  it("accepts a valid site", () => {
    expect(validateGeneratedFiles(SITE).ok).toBe(true);
  });

  it("names missing required files", () => {
    const result = validateGeneratedFiles(
      SITE.replace(/===FILE: src\/App\.tsx===[\s\S]*?(?====FILE:)/, ""),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toContain("src/App.tsx");
  });

  it("rejects disallowed paths naming the file", () => {
    const result = validateGeneratedFiles(
      SITE.replace("===END===", "===FILE: ../evil.ts===\nx\n===END==="),
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.problem).toContain("../evil.ts");
  });
});

function mockClient(impl: GeminiClient["generate"]): GeminiClient {
  return { generate: vi.fn(impl) };
}
const okResult = (text: string, model: string) => ({
  text,
  usage: { model, inputTokens: 10, outputTokens: 20 },
});

describe("generateText chain", () => {
  it("requests text format and falls back on overload", async () => {
    const seenFormats: string[] = [];
    const client = mockClient(async ({ model, format }) => {
      seenFormats.push(format);
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("503 high demand"), { status: 503 });
      }
      return okResult(SITE, model);
    });
    const result = await generateText({
      systemInstruction: GENERATE_SYSTEM_PROMPT,
      prompt: "build it",
      validate: validateGeneratedFiles,
      maxOutputTokens: 1000,
      client,
      env: {},
      overloadRetryDelayMs: 0,
    });
    // Primary 503, one same-step overload retry, then Flash-Lite.
    expect(seenFormats).toEqual(["text", "text", "text"]);
    expect(result.usedFallback).toBe(true);
    expect(result.data.files).toHaveLength(4);
  });

  it("repair retry feeds the validation problem back", async () => {
    const prompts: string[] = [];
    let calls = 0;
    const client = mockClient(async ({ prompt, model }) => {
      prompts.push(prompt);
      calls++;
      return okResult(calls === 1 ? "sorry, here is JSON {}" : SITE, model);
    });
    const result = await generateText({
      systemInstruction: "s",
      prompt: "build it",
      validate: validateGeneratedFiles,
      repairHint: "Use ===FILE: path=== blocks.",
      maxOutputTokens: 1000,
      client,
      env: {},
    });
    expect(calls).toBe(2);
    expect(prompts[1]).toContain("===FILE:");
    expect(result.data.summary).toContain("photography");
  });

  it("prompt demands the delimiter format, not JSON", () => {
    expect(GENERATE_SYSTEM_PROMPT).toContain("===FILE: index.html===");
    expect(GENERATE_SYSTEM_PROMPT).toContain("===END===");
    expect(GENERATE_SYSTEM_PROMPT).toContain("no JSON");
  });

  it("OpenRouter omits response_format for text format", async () => {
    const fetchFn = vi.fn(async () =>
      new Response(
        JSON.stringify({
          model: "vendor/model:free",
          choices: [{ message: { content: SITE } }],
          usage: { prompt_tokens: 1, completion_tokens: 2 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const client = createOpenRouterClient("k", fetchFn as never);
    await client.generate({
      model: "openrouter/free",
      systemInstruction: "s",
      prompt: "p",
      maxOutputTokens: 10,
      format: "text",
      signal: new AbortController().signal,
    });
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.response_format).toBeUndefined();
  });
});

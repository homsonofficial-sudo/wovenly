import { describe, expect, it, vi } from "vitest";
import {
  buildEditPrompt,
  editSystemPrompt,
  EDIT_SYSTEM_PROMPT,
  REPAIR_SYSTEM_PROMPT,
} from "./edit";
import { generateText, type GeminiClient } from "./gemini";
import { usesCompactProfile } from "./models";
import {
  COMPACT_MAX_FILES,
  COMPACT_MAX_TOTAL_CHARS,
  GENERATE_SYSTEM_PROMPT,
  generateSystemPrompt,
  generateUserPrompt,
} from "./prompts";
import { validateGeneratedFiles } from "./parse-files";
import type { WebsitePlan } from "../validations/plan";

const plan: WebsitePlan = {
  siteName: "Discover Assam",
  tagline: "Gateway to the Northeast",
  audience: "Travellers",
  summary: "Destinations, packages and contact.",
  sections: [{ name: "Hero", purpose: "Introduce", content: "Headline" }],
  design: {
    direction: "Green editorial",
    colors: [{ name: "Forest", hex: "#14532D", usage: "Primary" }],
    typography: "Fraunces + Inter",
  },
  features: ["Enquiry form"],
};

const ALL_ENV = {
  GEMINI_API_KEY: "g-key",
  NVIDIA_API_KEY: "test-nvidia-key",
};

describe("compact profile selection", () => {
  it("NVIDIA models are compact; Gemini keeps the full profile", () => {
    expect(usesCompactProfile("nemotron-super")).toBe(true);
    expect(usesCompactProfile("glm-flash")).toBe(true);
    expect(usesCompactProfile("minimax-flash")).toBe(true);
    expect(usesCompactProfile("laguna-xs")).toBe(true);
    expect(usesCompactProfile("kimi-k3")).toBe(true);
    expect(usesCompactProfile("gemini-flash")).toBe(false);
    expect(usesCompactProfile("gemini-flash-lite")).toBe(false);
  });
});

describe("compact generation prompt", () => {
  it("full profile is unchanged: 8 files, 32k budget, README required", () => {
    expect(generateSystemPrompt()).toBe(GENERATE_SYSTEM_PROMPT);
    expect(GENERATE_SYSTEM_PROMPT).toContain("Maximum 8 files");
    expect(GENERATE_SYSTEM_PROMPT).toContain("32,000 characters");
    expect(GENERATE_SYSTEM_PROMPT).toContain("===FILE: README.md===");
  });

  it("compact: 5 files, ~10k budget, concise CSS, no README block", () => {
    const compact = generateSystemPrompt({ compact: true });
    expect(COMPACT_MAX_FILES).toBe(5);
    expect(COMPACT_MAX_TOTAL_CHARS).toBe(10_000);
    expect(compact).toContain("Exactly these 5 files");
    expect(compact).toContain("10,000 characters");
    expect(compact).toContain("concise CSS");
    expect(compact).toContain("no README.md");
    expect(compact).not.toContain("===FILE: README.md===");
    expect(compact).not.toContain("32,000");
    // Required compact files are still all named.
    for (const path of [
      "index.html",
      "src/main.tsx",
      "src/App.tsx",
      "src/styles.css",
      "package.json",
    ]) {
      expect(compact).toContain(`===FILE: ${path}===`);
    }
  });

  it("compact user prompt repeats the budget and uses unpretty plan JSON", () => {
    const full = generateUserPrompt({
      name: "Assam",
      description: null,
      prompt: "tourist site",
      plan,
    });
    const compact = generateUserPrompt({
      name: "Assam",
      description: null,
      prompt: "tourist site",
      plan,
      compact: true,
    });
    expect(compact).toContain("Compact profile: exactly 5 files");
    expect(compact).toContain("10,000 characters total");
    expect(compact).not.toContain('\n  "siteName"');
    expect(full).toContain('\n  "siteName"');
    expect(full).not.toContain("Compact profile");
  });

  it("compact 5-file output (no README) passes existing validation", () => {
    const text = [
      "SUMMARY: Compact Assam site.",
      "===FILE: index.html===",
      '<html><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>',
      "===FILE: src/main.tsx===",
      'import { createRoot } from "react-dom/client"; import "./styles.css"; createRoot(document.getElementById("root")!).render(<App />);',
      "===FILE: src/App.tsx===",
      "export default function App() { return <main>Assam</main>; }",
      "===FILE: src/styles.css===",
      "body { margin: 0; }",
      "===FILE: package.json===",
      '{"dependencies":{"react":"^19.0.0"}}',
      "===END===",
    ].join("\n");
    const result = validateGeneratedFiles(text);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.data.files).toHaveLength(5);
  });
});

describe("compact edit/repair prompts", () => {
  it("full edit/repair constants keep the 8-file rule", () => {
    expect(editSystemPrompt({ mode: "edit" })).toBe(EDIT_SYSTEM_PROMPT);
    expect(editSystemPrompt({ mode: "repair" })).toBe(REPAIR_SYSTEM_PROMPT);
    expect(EDIT_SYSTEM_PROMPT).toContain("Maximum 8 files per edit");
    expect(EDIT_SYSTEM_PROMPT).toContain("ONLY files you changed");
  });

  it("compact edit/repair: 3 files, 12k budget, concise CSS, changed only", () => {
    for (const mode of ["edit", "repair"] as const) {
      const compact = editSystemPrompt({ mode, compact: true });
      expect(compact).toContain("Maximum 3 files per edit");
      expect(compact).toContain("12,000 characters");
      expect(compact).toContain("concise CSS");
      expect(compact).toContain("ONLY files you changed");
      expect(compact).not.toContain("Maximum 8 files");
    }
  });

  it("compact buildEditPrompt shrinks context and repeats the budget", () => {
    const files = [
      { path: "src/App.tsx", content: "a".repeat(20_000) },
      { path: "src/styles.css", content: "b".repeat(20_000) },
      { path: "index.html", content: "c".repeat(1_000) },
    ];
    const history = Array.from({ length: 8 }, (_, i) => ({
      role: "user" as const,
      content: `message ${i} ${"x".repeat(400)}`,
    }));
    const base = {
      projectName: "Assam",
      files,
      history,
      instruction: "Make the hero dark green",
      mode: "edit" as const,
    };
    const full = buildEditPrompt(base);
    const compact = buildEditPrompt({ ...base, compact: true });
    expect(compact.length).toBeLessThan(full.length);
    expect(compact).toContain("Compact profile: at most 3 files");
    expect(compact).toContain("12,000 characters total");
    expect(full).not.toContain("Compact profile");
  });
});

interface RecordedCall {
  model: string;
  systemInstruction: string;
  prompt: string;
  maxOutputTokens: number;
}

function recordingClient(
  calls: RecordedCall[],
  behaviour: (model: string, attempt: number) => string,
): GeminiClient {
  let attempt = 0;
  return {
    generate: vi.fn(async (params) => {
      calls.push({
        model: params.model,
        systemInstruction: params.systemInstruction,
        prompt: params.prompt,
        maxOutputTokens: params.maxOutputTokens,
      });
      attempt++;
      return {
        text: behaviour(params.model, attempt),
        usage: { model: params.model, inputTokens: 1, outputTokens: 2 },
      };
    }),
  };
}

const buildPrompt = ({ compact }: { compact: boolean }) => ({
  systemInstruction: generateSystemPrompt({ compact }),
  prompt: generateUserPrompt({
    name: "Assam",
    description: null,
    prompt: "tourist site",
    plan,
    compact,
  }),
});

describe("compact threading through the chain", () => {
  it("strict Nemotron gets the compact prompt and capped output tokens", async () => {
    const calls: RecordedCall[] = [];
    const nvidiaClient = recordingClient(calls, () => "ok");
    const result = await generateText({
      modelChoice: "nemotron-super",
      systemInstruction: generateSystemPrompt(),
      prompt: "full prompt",
      buildPrompt,
      validate: (text) => ({ ok: true, data: text }),
      maxOutputTokens: 32768,
      env: ALL_ENV,
      nvidiaClient,
    });
    expect(result.actualModelChoice).toBe("nemotron-super");
    expect(calls).toHaveLength(1);
    expect(calls[0].systemInstruction).toContain("Exactly these 5 files");
    expect(calls[0].prompt).toContain("Compact profile");
    expect(calls[0].maxOutputTokens).toBe(4_096);
  });

  it("strict Gemini keeps the full prompt and full token budget", async () => {
    const calls: RecordedCall[] = [];
    const client = recordingClient(calls, () => "ok");
    await generateText({
      modelChoice: "gemini-flash-lite",
      systemInstruction: generateSystemPrompt(),
      prompt: "full prompt",
      buildPrompt,
      validate: (text) => ({ ok: true, data: text }),
      maxOutputTokens: 32768,
      env: ALL_ENV,
      client,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].systemInstruction).toContain("Maximum 8 files");
    expect(calls[0].prompt).not.toContain("Compact profile");
    expect(calls[0].maxOutputTokens).toBe(32768);
  });

  it("Auto: Gemini steps full, NVIDIA step compact", async () => {
    const calls: RecordedCall[] = [];
    const fail = () => {
      throw Object.assign(new Error("429 quota"), { status: 429 });
    };
    const client = recordingClient(calls, fail);
    const nvidiaClient = recordingClient(calls, () => "ok");
    const result = await generateText({
      modelChoice: "auto",
      systemInstruction: generateSystemPrompt(),
      prompt: "full prompt",
      buildPrompt,
      validate: (text) => ({ ok: true, data: text }),
      maxOutputTokens: 32768,
      env: ALL_ENV,
      client,
      nvidiaClient,
    });
    expect(result.actualModelChoice).toBe("nemotron-super");
    expect(calls.map((c) => c.model)).toEqual([
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "nvidia/nemotron-3.5-super-vl-120b-a12b",
    ]);
    expect(calls[0].systemInstruction).toContain("Maximum 8 files");
    expect(calls[1].systemInstruction).toContain("Maximum 8 files");
    expect(calls[2].systemInstruction).toContain("Exactly these 5 files");
    expect(calls[2].prompt).toContain("Compact profile");
    expect(calls[2].maxOutputTokens).toBe(4_096);
  });

  it("compact repair retry rebuilds from the compact base prompt", async () => {
    const calls: RecordedCall[] = [];
    let attempt = 0;
    const nvidiaClient = recordingClient(calls, () => {
      attempt++;
      return attempt === 1 ? "garbage" : "ok";
    });
    const result = await generateText({
      modelChoice: "nemotron-super",
      systemInstruction: generateSystemPrompt(),
      prompt: "full prompt",
      buildPrompt,
      validate: (text) =>
        text === "ok"
          ? { ok: true, data: text }
          : { ok: false, problem: "no file blocks" },
      maxOutputTokens: 32768,
      env: ALL_ENV,
      overloadRetryDelayMs: 0,
      nvidiaClient,
    });
    expect(result.data).toBe("ok");
    expect(calls).toHaveLength(2);
    expect(calls[1].prompt).toContain("Compact profile");
    expect(calls[1].prompt).toContain("previous response was rejected");
    expect(calls[1].systemInstruction).toContain("Exactly these 5 files");
  });
});

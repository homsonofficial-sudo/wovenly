import { describe, expect, it, vi } from "vitest";
import { planSchema } from "../validations/plan";
import { generateJson, type GeminiClient } from "./gemini";
import {
  MODEL_CHOICE_IDS,
  MODEL_OPTIONS,
  fallbackNotice,
  isModelChoice,
  isModelConfigured,
  modelChoiceSchema,
  orderedModelIds,
  type ConcreteModelId,
  type ModelChoiceId,
} from "./models";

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

const ALL_ENV = {
  GEMINI_API_KEY: "g-key",
  NVIDIA_API_KEY: "test-nvidia-key",
};

const MODEL_BY_CHOICE: Record<ConcreteModelId, string> = {
  "gemini-flash": "gemini-3.8-flash",
  "gemini-flash-lite": "gemini-3.5-flash-lite",
  "glm-flash": "z-ai/glm-5.3-flash",
  "minimax-flash": "minimaxai/minimax-m3.1-flash",
  "laguna-xs": "poolside/laguna-xs-2.1",
  "kimi-k3": "moonshotai/kimi-k3.1-pro",
  "nemotron-super": "nvidia/nemotron-3.5-super-vl-120b-a12b",
};

describe("model catalog", () => {
  it("has unique ids, labels and descriptions for every choice", () => {
    expect(MODEL_OPTIONS.map((o) => o.id)).toEqual([...MODEL_CHOICE_IDS]);
    expect(new Set(MODEL_OPTIONS.map((o) => o.id)).size).toBe(
      MODEL_OPTIONS.length,
    );
    for (const option of MODEL_OPTIONS) {
      expect(option.label.length).toBeGreaterThan(0);
      expect(option.description.length).toBeGreaterThan(0);
    }
    expect(MODEL_OPTIONS[0].id).toBe("auto");
  });

  it("validates choices with the API schema (invalid -> rejected)", () => {
    for (const id of MODEL_CHOICE_IDS) {
      expect(modelChoiceSchema.safeParse(id).success).toBe(true);
      expect(isModelChoice(id)).toBe(true);
    }
    expect(modelChoiceSchema.safeParse("gpt-9-ultra").success).toBe(false);
    expect(modelChoiceSchema.safeParse(42).success).toBe(false);
    expect(isModelChoice("")).toBe(false);
    expect(isModelChoice(undefined)).toBe(false);
  });

  it("auto orders the full chain; a specific choice is strict (only itself)", () => {
    expect(orderedModelIds("auto")).toEqual([
      "gemini-flash",
      "gemini-flash-lite",
      "nemotron-super",
    ]);
    expect(orderedModelIds()).toEqual(orderedModelIds("auto"));
    for (const id of MODEL_CHOICE_IDS) {
      if (id !== "auto") expect(orderedModelIds(id)).toEqual([id]);
    }
  });

  it("reports per-model configured state from env", () => {
    expect(isModelConfigured("auto", {})).toBe(false);
    expect(isModelConfigured("auto", ALL_ENV)).toBe(true);
    expect(isModelConfigured("gemini-flash", ALL_ENV)).toBe(true);
    expect(isModelConfigured("gemini-flash-lite", {})).toBe(false);
    expect(isModelConfigured("nemotron-super", ALL_ENV)).toBe(true);
    // Every NVIDIA choice shares the one NVIDIA_API_KEY.
    for (const id of [
      "glm-flash",
      "minimax-flash",
      "laguna-xs",
      "kimi-k3",
    ] as const) {
      expect(isModelConfigured(id, ALL_ENV)).toBe(true);
      expect(isModelConfigured(id, { GEMINI_API_KEY: "x" })).toBe(false);
    }
    expect(
      isModelConfigured("nemotron-super", { GEMINI_API_KEY: "x" }),
    ).toBe(false);
    expect(
      isModelConfigured("auto", { NVIDIA_API_KEY: "x" }),
    ).toBe(true);
    expect(isModelConfigured("gemini-flash", { GEMINI_API_KEY: " " })).toBe(
      false,
    );
  });

  it("fallback notice is Auto-only; strict choice never has one", () => {
    expect(
      fallbackNotice({ choice: "auto", usedFallback: false }),
    ).toBeNull();
    // Even if a caller claimed a fallback, a specific choice is
    // strict — there is no other model to name.
    expect(
      fallbackNotice({
        choice: "gemini-flash",
        usedFallback: true,
        actualChoice: "gemini-flash-lite",
        actualModel: "gemini-3.5-flash-lite",
      }),
    ).toBeNull();
    expect(
      fallbackNotice({
        choice: "auto",
        usedFallback: true,
        actualChoice: "gemini-flash-lite",
        actualModel: "gemini-3.5-flash-lite",
        reason: "overloaded",
      }),
    ).toContain("Gemini 3.5 Flash-Lite");
  });
});

function recordingClients(calls: string[], failModels: Set<string>) {
  const make = (): GeminiClient => ({
    generate: vi.fn(async ({ model }: { model: string }) => {
      calls.push(model);
      if (failModels.has(model)) {
        throw Object.assign(new Error("429 quota"), { status: 429 });
      }
      return {
        text: JSON.stringify(validPlan),
        usage: { model, inputTokens: 10, outputTokens: 20 },
      };
    }),
  });
  return { client: make(), nvidiaClient: make() };
}

describe("user-chosen model chain order", () => {
  it.each(MODEL_CHOICE_IDS)(
    "choice %s: auto walks the chain, specific retries only itself 3x",
    async (choice: ModelChoiceId) => {
      const calls: string[] = [];
      const allModels = new Set(Object.values(MODEL_BY_CHOICE));
      const clients = recordingClients(calls, allModels);
      const attempt = generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: choice,
        env: ALL_ENV,
        overloadRetryDelayMs: 0,
        ...clients,
      });
      if (choice === "auto") {
        await expect(attempt).rejects.toBeTruthy();
        expect(calls).toEqual(
          orderedModelIds(choice).map((id) => MODEL_BY_CHOICE[id]),
        );
      } else {
        await expect(attempt).rejects.toThrow(
          /couldn't answer after 3 attempts \(out of free quota\)\. Pick Auto or another model, or try again\./,
        );
        // Same model three times; the other model is never called.
        expect(calls).toEqual([
          MODEL_BY_CHOICE[choice],
          MODEL_BY_CHOICE[choice],
          MODEL_BY_CHOICE[choice],
        ]);
      }
    },
  );

  it("chosen model succeeding means no fallback notice", async () => {
    const calls: string[] = [];
    const clients = recordingClients(calls, new Set());
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "gemini-flash-lite",
      env: ALL_ENV,
      ...clients,
    });
    expect(calls).toEqual([MODEL_BY_CHOICE["gemini-flash-lite"]]);
    expect(result.usedFallback).toBe(false);
    expect(result.fallbackNotice).toBeNull();
    expect(result.requestedModel).toBe("gemini-flash-lite");
    expect(result.actualModelChoice).toBe("gemini-flash-lite");
    expect(result.usage.model).toBe(MODEL_BY_CHOICE["gemini-flash-lite"]);
  });

  it("strict choice retries the same model, then succeeds — no switching", async () => {
    const calls: string[] = [];
    let attempts = 0;
    const client: GeminiClient = {
      generate: vi.fn(async ({ model }: { model: string }) => {
        calls.push(model);
        attempts++;
        if (attempts < 3) {
          throw Object.assign(new Error("503 overloaded"), { status: 503 });
        }
        return {
          text: JSON.stringify(validPlan),
          usage: { model, inputTokens: 10, outputTokens: 20 },
        };
      }),
    };
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "gemini-flash-lite",
      env: ALL_ENV,
      overloadRetryDelayMs: 0,
      client,
    });
    expect(calls).toEqual([
      MODEL_BY_CHOICE["gemini-flash-lite"],
      MODEL_BY_CHOICE["gemini-flash-lite"],
      MODEL_BY_CHOICE["gemini-flash-lite"],
    ]);
    expect(result.usedFallback).toBe(false);
    expect(result.fallbackNotice).toBeNull();
    expect(result.actualModelChoice).toBe("gemini-flash-lite");
  });

  it("strict invalid output: repair retries count within the 3 attempts", async () => {
    const calls: string[] = [];
    const prompts: string[] = [];
    let attempts = 0;
    const client: GeminiClient = {
      generate: vi.fn(
        async ({ model, prompt }: { model: string; prompt: string }) => {
          calls.push(model);
          prompts.push(prompt);
          attempts++;
          return {
            text: attempts < 3 ? "not json at all" : JSON.stringify(validPlan),
            usage: { model, inputTokens: 10, outputTokens: 20 },
          };
        },
      ),
    };
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "original prompt",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "gemini-flash-lite",
      env: ALL_ENV,
      overloadRetryDelayMs: 0,
      client,
    });
    expect(attempts).toBe(3);
    expect(new Set(calls)).toEqual(new Set([MODEL_BY_CHOICE["gemini-flash-lite"]]));
    expect(prompts[0]).toBe("original prompt");
    expect(prompts[1]).toContain("previous response was rejected");
    expect(prompts[2]).toContain("previous response was rejected");
    expect(result.actualModelChoice).toBe("gemini-flash-lite");
    expect(result.fallbackNotice).toBeNull();
  });

  it("strict choice exhausting invalid output errors naming model + reason", async () => {
    const calls: string[] = [];
    const client: GeminiClient = {
      generate: vi.fn(async ({ model }: { model: string }) => {
        calls.push(model);
        return {
          text: "still not json",
          usage: { model, inputTokens: 10, outputTokens: 20 },
        };
      }),
    };
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: "gemini-flash-lite",
        env: ALL_ENV,
        overloadRetryDelayMs: 0,
        client,
      }),
    ).rejects.toThrow(
      "Gemini 3.5 Flash-Lite couldn't answer after 3 attempts (returned unusable output). Pick Auto or another model, or try again.",
    );
    expect(calls).toHaveLength(3);
    expect(new Set(calls)).toEqual(new Set([MODEL_BY_CHOICE["gemini-flash-lite"]]));
  });

  it("strict long timeout is final: one 50s attempt, no retry, no switching", async () => {
    vi.useFakeTimers();
    try {
      const calls: string[] = [];
      const client: GeminiClient = {
        // Never answers; only the strict attempt timeout's abort
        // signal ends the call (like the real fetch client).
        generate: vi.fn(
          ({ model, signal }: { model: string; signal: AbortSignal }) => {
            calls.push(model);
            return new Promise<never>((_resolve, reject) => {
              signal.addEventListener("abort", () =>
                reject(
                  Object.assign(new Error("aborted"), {
                    name: "AbortError",
                  }),
                ),
              );
            });
          },
        ),
      };
      const attempt = generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: "gemini-flash",
        env: ALL_ENV,
        overloadRetryDelayMs: 0,
        client,
      });
      const assertion = expect(attempt).rejects.toThrow(
        /couldn't answer after 1 attempt \(timed out\)\. Pick Auto or another model, or try again\./,
      );
      // Still running just before the 50s strict leash expires —
      // the old 35s cut-off would already have aborted it.
      await vi.advanceTimersByTimeAsync(49_999);
      expect(calls).toEqual([MODEL_BY_CHOICE["gemini-flash"]]);
      await vi.advanceTimersByTimeAsync(1);
      await assertion;
      // Exactly one attempt; no retry, no other model.
      expect(calls).toEqual([MODEL_BY_CHOICE["gemini-flash"]]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("strict GLM choice calls only GLM 5.3 Flash via NVIDIA", async () => {
    const calls: string[] = [];
    const clients = recordingClients(calls, new Set());
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "glm-flash",
      env: ALL_ENV,
      overloadRetryDelayMs: 0,
      ...clients,
    });
    expect(calls).toEqual(["z-ai/glm-5.3-flash"]);
    expect(result.actualModelChoice).toBe("glm-flash");
    expect(result.usedFallback).toBe(false);
  });

  it("auto still falls back across models with a notice", async () => {
    const calls: string[] = [];
    const clients = recordingClients(
      calls,
      new Set([MODEL_BY_CHOICE["gemini-flash"]]),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "auto",
      env: ALL_ENV,
      overloadRetryDelayMs: 0,
      ...clients,
    });
    expect(calls).toEqual([
      MODEL_BY_CHOICE["gemini-flash"],
      MODEL_BY_CHOICE["gemini-flash-lite"],
    ]);
    expect(result.usedFallback).toBe(true);
    expect(result.actualModelChoice).toBe("gemini-flash-lite");
    expect(result.fallbackNotice).toContain("Gemini 3.5 Flash-Lite");
  });

  it("unconfigured chosen model errors clearly, naming the model", async () => {
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: "gemini-flash",
        env: {},
      }),
    ).rejects.toThrow(/Gemini 3\.8 Flash isn't configured/);
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: "nemotron-super",
        env: { GEMINI_API_KEY: "x" },
      }),
    ).rejects.toThrow(
      /NVIDIA Nemotron 3\.5 Super \(free\) isn't configured.*NVIDIA API key is missing/,
    );
  });

  it("auto reaches Nemotron Super when both Gemini models fail", async () => {
    const calls: string[] = [];
    const clients = recordingClients(
      calls,
      new Set([
        MODEL_BY_CHOICE["gemini-flash"],
        MODEL_BY_CHOICE["gemini-flash-lite"],
      ]),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "auto",
      env: ALL_ENV,
      overloadRetryDelayMs: 0,
      ...clients,
    });
    expect(calls).toEqual([
      MODEL_BY_CHOICE["gemini-flash"],
      MODEL_BY_CHOICE["gemini-flash-lite"],
      MODEL_BY_CHOICE["nemotron-super"],
    ]);
    expect(result.usedFallback).toBe(true);
    expect(result.actualModelChoice).toBe("nemotron-super");
    expect(result.fallbackNotice).toContain(
      "NVIDIA Nemotron 3.5 Super (free)",
    );
  });

  it("auto skips Nemotron when NVIDIA is not configured", async () => {
    const calls: string[] = [];
    const clients = recordingClients(
      calls,
      new Set([MODEL_BY_CHOICE["gemini-flash"]]),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "auto",
      env: { GEMINI_API_KEY: "x" },
      overloadRetryDelayMs: 0,
      client: clients.client,
    });
    expect(calls).toEqual([
      MODEL_BY_CHOICE["gemini-flash"],
      MODEL_BY_CHOICE["gemini-flash-lite"],
    ]);
    expect(result.actualModelChoice).toBe("gemini-flash-lite");
  });
});

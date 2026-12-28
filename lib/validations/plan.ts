import { z } from "zod";

/**
 * The structured website plan Gemini returns before generation.
 * Validated with Zod before it is saved to projects.plan — AI output is
 * never trusted as-is.
 */
export const planSectionSchema = z.object({
  name: z.string().trim().min(1).max(80),
  purpose: z.string().trim().min(1).max(300),
  content: z.string().trim().min(1).max(600),
});

export const planSchema = z.object({
  siteName: z.string().trim().min(1).max(120),
  tagline: z.string().trim().min(1).max(200),
  audience: z.string().trim().min(1).max(300),
  summary: z.string().trim().min(1).max(800),
  sections: z.array(planSectionSchema).min(2).max(10),
  design: z.object({
    direction: z.string().trim().min(1).max(400),
    colors: z
      .array(
        z.object({
          name: z.string().trim().min(1).max(40),
          hex: z
            .string()
            .trim()
            .regex(/^#[0-9a-fA-F]{6}$/, "hex must look like #RRGGBB"),
          usage: z.string().trim().min(1).max(120),
        }),
      )
      .min(2)
      .max(8),
    typography: z.string().trim().min(1).max(300),
  }),
  features: z.array(z.string().trim().min(1).max(160)).min(1).max(12),
  /** Server-stamped when the plan was generated (sync banner). */
  generatedAt: z.string().datetime().optional(),
});

export type WebsitePlan = z.infer<typeof planSchema>;

function clampString(value: unknown, max: number): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  if (trimmed.length <= max) return trimmed;
  return trimmed.slice(0, max).trimEnd();
}

function normalizeHex(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  const shortMatch = trimmed.match(/^#([0-9a-fA-F]{3})$/);
  if (shortMatch) {
    const [r, g, b] = shortMatch[1].split("");
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return trimmed;
}

function setIfPresent(
  target: Record<string, unknown>,
  key: string,
  value: unknown,
) {
  if (key in target) target[key] = value;
}

/**
 * Gently normalize minor LLM output glitches before strict planSchema
 * validation: clamp slightly overlong strings/arrays to the schema
 * caps and expand 3-digit hex codes (#fff -> #ffffff). Missing or
 * structurally invalid fields are left untouched so Zod rejects them.
 */
export function normalizePlanCandidate(value: unknown): unknown {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const out: Record<string, unknown> = { ...(value as Record<string, unknown>) };

  setIfPresent(out, "siteName", clampString(out.siteName, 120));
  setIfPresent(out, "tagline", clampString(out.tagline, 200));
  setIfPresent(out, "audience", clampString(out.audience, 300));
  setIfPresent(out, "summary", clampString(out.summary, 800));

  if (Array.isArray(out.sections)) {
    out.sections = out.sections.slice(0, 10).map((item) => {
      if (!item || typeof item !== "object" || Array.isArray(item)) return item;
      const s: Record<string, unknown> = { ...(item as Record<string, unknown>) };
      setIfPresent(s, "name", clampString(s.name, 80));
      setIfPresent(s, "purpose", clampString(s.purpose, 300));
      setIfPresent(s, "content", clampString(s.content, 600));
      return s;
    });
  }

  if (out.design && typeof out.design === "object" && !Array.isArray(out.design)) {
    const d: Record<string, unknown> = { ...(out.design as Record<string, unknown>) };
    setIfPresent(d, "direction", clampString(d.direction, 400));
    setIfPresent(d, "typography", clampString(d.typography, 300));
    if (Array.isArray(d.colors)) {
      d.colors = d.colors.slice(0, 8).map((item) => {
        if (!item || typeof item !== "object" || Array.isArray(item)) return item;
        const c: Record<string, unknown> = { ...(item as Record<string, unknown>) };
        setIfPresent(c, "name", clampString(c.name, 40));
        setIfPresent(c, "hex", normalizeHex(c.hex));
        setIfPresent(c, "usage", clampString(c.usage, 120));
        return c;
      });
    }
    out.design = d;
  }

  if (Array.isArray(out.features)) {
    out.features = out.features.slice(0, 12).map((item) => clampString(item, 160));
  }

  return out;
}

/** Parse a plan stored in projects.plan (JSONB); null when absent/invalid. */
export function parseStoredPlan(value: unknown): WebsitePlan | null {
  if (!value || typeof value !== "object") return null;
  const parsed = planSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

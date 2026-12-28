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

/** Parse a plan stored in projects.plan (JSONB); null when absent/invalid. */
export function parseStoredPlan(value: unknown): WebsitePlan | null {
  if (!value || typeof value !== "object") return null;
  const parsed = planSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

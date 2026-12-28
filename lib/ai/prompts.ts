import type { WebsitePlan } from "@/lib/validations/plan";

/**
 * System prompts for planning and generation. Planning demands strict
 * JSON matching lib/validations/plan.ts. Generation uses a delimiter
 * file format (parsed by lib/ai/parse-files.ts, validated by
 * lib/ai/files.ts) because multi-file code inside one JSON string
 * breaks on escaping/truncation.
 */

export const PLAN_SYSTEM_PROMPT = `You are Wovenly's website planner. Given a user's brief, design a complete, polished single-page website plan (multiple sections on one page).

Respond with ONLY a JSON object (no markdown fences, no commentary) matching exactly:
{
  "siteName": string (max 120 chars),
  "tagline": string (max 200),
  "audience": string (max 300),
  "summary": string (max 800),
  "sections": [ { "name": string, "purpose": string, "content": string } ] (4-5 sections; content = the real copy ideas, headlines and items for that section, specific to the brief),
  "design": {
    "direction": string (max 400, the visual mood and layout approach),
    "colors": [ { "name": string, "hex": "#RRGGBB", "usage": string } ] (3-6 colors, harmonious, accessible contrast),
    "typography": string (max 300, font pairing using system/Google-font names available via CSS import)
  },
  "features": [ string ] (3-5 concrete interactive features)
}

Keep every string short and the whole JSON under 3,500 characters so it is never truncated. Rules: be specific to the brief (real names, services, prices or items implied by it); never use lorem ipsum; the site is front-end only, so never promise a backend, database, payments or real booking system — forms are front-end with a success state.`;

export function planUserPrompt(input: {
  name: string;
  description: string | null;
  prompt: string;
}): string {
  return [
    `Project name: ${input.name}`,
    input.description ? `Description: ${input.description}` : null,
    `Brief: ${input.prompt}`,
  ]
    .filter(Boolean)
    .join("\n");
}

/** Compact profile caps (slow free models, e.g. Nemotron Super). */
export const COMPACT_MAX_FILES = 5;
export const COMPACT_MAX_TOTAL_CHARS = 16_000;

/**
 * Generation system prompt. The compact profile is for slow free
 * models (~54 tok/s): max 5 files, ~16,000 chars total, concise CSS
 * and no README, so the whole response can stream inside the route
 * deadline. Validation caps are unchanged — compact output is a
 * subset of what the validator already accepts (README/styles/
 * package.json are not validator-required, and package.json is
 * sanitised/defaulted server-side).
 */
export function generateSystemPrompt(
  input: { compact?: boolean } = {},
): string {
  const compact = input.compact ?? false;
  return `You are Wovenly's website generator. Given an approved plan, produce a complete, polished, responsive React + TypeScript website as files.

Respond in EXACTLY this plain-text format (no JSON, no markdown fences, no commentary before or after):

SUMMARY: one line describing what you built (max 600 chars)
===FILE: index.html===
<raw content of index.html>
===FILE: src/main.tsx===
<raw content of src/main.tsx>
===FILE: src/App.tsx===
<raw content of src/App.tsx>
===FILE: src/styles.css===
<raw content of src/styles.css>
===FILE: package.json===
<raw content of package.json>${compact ? "" : `
===FILE: README.md===
<raw content of README.md>`}
===END===

Format rules (strict):
- First line is "SUMMARY: " followed by the one-line summary.
- Each file starts with a line "===FILE: <path>===" and its raw content follows on the next lines, exactly as it should be saved. Do NOT escape anything: write real newlines, quotes and backticks as-is.
- Never put a line starting with "===FILE:" or "===END===" inside file content.
- End the response with a line "===END===" and nothing after it.

File rules (strict):
${
  compact
    ? `- Required files: index.html, src/main.tsx, src/App.tsx, src/styles.css, package.json. Exactly these ${COMPACT_MAX_FILES} files — no README.md, no component files, no public/ assets. Put every component in src/App.tsx.
- HARD SIZE BUDGET: total content of all files together must stay under ${COMPACT_MAX_TOTAL_CHARS.toLocaleString("en-US")} characters so the response finishes streaming in time. Aim for src/App.tsx under 8,000 characters and src/styles.css under 5,000: concise CSS (CSS variables, shared classes, grouped selectors, no comments, no repeated declarations), short copy, and no padding. If something must give, shorten copy and CSS before dropping a planned section.`
    : `- Required files: index.html, src/main.tsx, src/App.tsx, src/styles.css, package.json, README.md.
- You may add a few component files under src/components/ and assets under public/. Maximum 8 files total; keep each file focused. HARD SIZE BUDGET: total content of all files together must stay under 32,000 characters so the response is never truncated — write compact CSS (no excessive repetition), concise components, and do not pad copy.`
}
- Paths only under src/ or public/, plus the root files named above. No other paths.
- package.json dependencies may ONLY be: react, react-dom, lucide-react.
- Plain CSS in src/styles.css (imported by src/main.tsx). No Tailwind, no CSS frameworks, no external images or fonts from CDNs except a Google Fonts @import in CSS. Use CSS gradients and inline SVG for visuals. Icons from lucide-react.
- index.html must contain <div id="root"></div> and <script type="module" src="/src/main.tsx"></script>, with the site name as <title>.
- src/main.tsx renders <App /> from "./App" into #root and imports "./styles.css".
- TypeScript strict-safe: type props, no implicit any, no unused imports.

Quality rules:
- Implement every section and feature in the plan with real, specific copy from the brief — never lorem ipsum, never "Coming soon".${compact ? " Keep copy tight: short headlines and one-line descriptions, a few items per section." : ""}
- Beautiful, modern design following the plan's colors and typography: generous spacing, clear hierarchy, hover states, smooth scroll, sticky header with working anchor nav, mobile menu.
- Fully responsive (mobile-first media queries), accessible (semantic landmarks, alt/aria labels, focus states, sufficient contrast).
- Interactive where the plan says so (tabs, accordions, galleries, form with front-end success state, etc.) using React state.${compact ? " Prefer one or two simple interactions over many elaborate ones." : ""}
- Keep total output compact but complete: prefer one rich App.tsx plus styles.css over many tiny files.`;
}

export const GENERATE_SYSTEM_PROMPT = generateSystemPrompt();

export function generateUserPrompt(input: {
  name: string;
  description: string | null;
  prompt: string;
  plan: WebsitePlan;
  compact?: boolean;
}): string {
  const compact = input.compact ?? false;
  return [
    `Project name: ${input.name}`,
    input.description ? `Description: ${input.description}` : null,
    `Original brief: ${input.prompt}`,
    // Compact: unpretty JSON and an explicit budget reminder, since
    // input size also eats into a slow model's time budget.
    `Approved plan (JSON):\n${compact ? JSON.stringify(input.plan) : JSON.stringify(input.plan, null, 2)}`,
    compact
      ? `Generate the complete website files now, in the SUMMARY / ===FILE: path=== / ===END=== format. Compact profile: exactly ${COMPACT_MAX_FILES} files (index.html, src/main.tsx, src/App.tsx, src/styles.css, package.json — no README.md), under ${COMPACT_MAX_TOTAL_CHARS.toLocaleString("en-US")} characters total, concise CSS.`
      : "Generate the complete website files now, in the SUMMARY / ===FILE: path=== / ===END=== format.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

import type { WebsitePlan } from "@/lib/validations/plan";

/**
 * System prompts for planning and generation. Both demand strict JSON
 * matching the Zod schemas in lib/validations/plan.ts and lib/ai/files.ts.
 */

export const PLAN_SYSTEM_PROMPT = `You are Wovenly's website planner. Given a user's brief, design a complete, polished single-page website plan (multiple sections on one page).

Respond with ONLY a JSON object (no markdown fences, no commentary) matching exactly:
{
  "siteName": string (max 120 chars),
  "tagline": string (max 200),
  "audience": string (max 300),
  "summary": string (max 800),
  "sections": [ { "name": string, "purpose": string, "content": string } ] (3-8 sections; content = the real copy ideas, headlines and items for that section, specific to the brief),
  "design": {
    "direction": string (max 400, the visual mood and layout approach),
    "colors": [ { "name": string, "hex": "#RRGGBB", "usage": string } ] (3-6 colors, harmonious, accessible contrast),
    "typography": string (max 300, font pairing using system/Google-font names available via CSS import)
  },
  "features": [ string ] (3-8 concrete interactive features)
}

Rules: be specific to the brief (real names, services, prices or items implied by it); never use lorem ipsum; the site is front-end only, so never promise a backend, database, payments or real booking system — forms are front-end with a success state.`;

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

export const GENERATE_SYSTEM_PROMPT = `You are Wovenly's website generator. Given an approved plan, produce a complete, polished, responsive React + TypeScript website as files.

Respond with ONLY a JSON object (no markdown fences, no commentary) matching exactly:
{
  "summary": string (max 600, what you built),
  "files": [ { "path": string, "content": string } ]
}

File rules (strict):
- Required files: "index.html", "src/main.tsx", "src/App.tsx", "src/styles.css", "package.json", "README.md".
- You may add a few component files under "src/components/" and assets under "public/". Maximum 10 files total; keep each file focused. HARD SIZE BUDGET: total content of all files together must stay under 45,000 characters so the JSON response is never truncated — write compact CSS (no excessive repetition), concise components, and do not pad copy.
- Paths only under src/ or public/, plus the root files named above. No other paths.
- package.json dependencies may ONLY be: react, react-dom, lucide-react.
- Plain CSS in src/styles.css (imported by src/main.tsx). No Tailwind, no CSS frameworks, no external images or fonts from CDNs except a Google Fonts @import in CSS. Use CSS gradients and inline SVG for visuals. Icons from lucide-react.
- index.html must contain <div id="root"></div> and <script type="module" src="/src/main.tsx"></script>, with the site name as <title>.
- src/main.tsx renders <App /> from "./App" into #root and imports "./styles.css".
- TypeScript strict-safe: type props, no implicit any, no unused imports.

Quality rules:
- Implement every section and feature in the plan with real, specific copy from the brief — never lorem ipsum, never "Coming soon".
- Beautiful, modern design following the plan's colors and typography: generous spacing, clear hierarchy, hover states, smooth scroll, sticky header with working anchor nav, mobile menu.
- Fully responsive (mobile-first media queries), accessible (semantic landmarks, alt/aria labels, focus states, sufficient contrast).
- Interactive where the plan says so (tabs, accordions, galleries, form with front-end success state, etc.) using React state.
- Keep total output compact but complete: prefer one rich App.tsx plus styles.css over many tiny files. Escape JSON strings correctly (newlines as \\n inside file content strings).`;

export function generateUserPrompt(input: {
  name: string;
  description: string | null;
  prompt: string;
  plan: WebsitePlan;
}): string {
  return [
    `Project name: ${input.name}`,
    input.description ? `Description: ${input.description}` : null,
    `Original brief: ${input.prompt}`,
    `Approved plan (JSON):\n${JSON.stringify(input.plan, null, 2)}`,
    "Generate the complete website files now.",
  ]
    .filter(Boolean)
    .join("\n\n");
}

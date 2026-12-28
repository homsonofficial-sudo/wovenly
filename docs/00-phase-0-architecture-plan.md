# Wovenly — Phase 0 Architecture Plan

Source: `MUSE_AI_Full_Project_Guideline.pdf` (uploaded 2026-12-28).
Status: renamed from "MUSE AI" to Wovenly on 2026-12-28 (name-collision check passed: no exact AI-website-builder collision found). Milestone 1 in progress.

## Product in one line
Describe a website in plain words → get a structured plan → Gemini generates
real React/TypeScript files → live isolated preview → edit by chat or code →
version history → export ZIP. Portfolio-grade, no fake features.

## Decisions made in this plan (changeable before Phase 1)

1. **Free-tier route throughout** (Homson's standing preference):
   - Gemini API free tier via Google AI Studio key, server-side only.
     Model is configurable (`GEMINI_MODEL`); default to a free-tier Flash-class
     model and verify the exact model ID in AI Studio at Phase 3, because
     Google rotates model names and free-tier eligibility.
   - Supabase free tier (new project, separate from NEXORA so RLS and auth
     settings never interfere). Note: Supabase free plan allows 2 active
     projects per organisation — NEXORA is one, this would be the second.
   - Vercel Hobby for hosting; Sandpack (open source) for preview.
   - No payment method anywhere. If a step asks for a card, stop and reroute.
2. **Generated code is untrusted.** It only ever runs inside Sandpack's
   isolated iframe bundler, never in the Wovenly app context, never on the
   server. Dependencies are allowlisted (react, react-dom, lucide-react);
   Gemini is instructed to write plain CSS files instead of pulling Tailwind
   or arbitrary npm packages into generated sites.
3. **Structured AI output, always validated.** Planner, generator, editor and
   repair each return JSON validated with Zod before anything touches the
   database. File operations are `CREATE_FILE / UPDATE_FILE / DELETE_FILE /
   RENAME_FILE` with path-traversal checks (`..`, absolute paths, and paths
   outside `src/` + `public/` are rejected).
4. **Snapshots, not diffs, for versions.** Each successful generation/edit
   stores a full file snapshot (JSONB) in `project_versions`. Restore is a
   copy-back, so the only working copy is never overwritten. Generated sites
   are small (tens of files), so snapshots are cheap and simple.
5. **Benefit-led public copy.** Landing page sells what a visitor gets
   ("Describe it. Watch it weave. Ship it."), tech stack lives in the README
   for recruiters — same rule as NEXORA.
6. **Name: Wovenly** — *"Weave words into websites."* Chosen 2026-12-28 after checking candidates against existing AI/web companies; the guideline's original name collided with Meta's Muse and other brands.

## Stack
Next.js App Router + React + TypeScript strict + Tailwind + shadcn/ui ·
Supabase Auth/Postgres/Storage with RLS · `@google/genai` server-side ·
Monaco Editor · Sandpack preview · Zod · Vitest + Playwright · Vercel.

Design tokens from the guideline: bg `#090B10`, panel `#11151D`,
elevated `#1B2230`, accent violet `#8B7CFF`, accent mint `#42D6B0`,
text `#F4F5F7` / `#A0A8B7`, border `#252C39`. Geist/Inter UI,
JetBrains Mono for code. 8px spacing, 8–12px radii, subtle borders.

## Folder structure (Phase 1+)
```
app/
  (marketing)/            landing page
  (auth)/login, register, reset-password, auth/callback
  dashboard/              project list, search, usage summary
  projects/new/           prompt composer + templates
  projects/[id]/          three-panel workspace
  api/ai/plan|generate|edit|repair/route.ts
lib/
  ai/gemini.ts planner.ts generator.ts editor.ts repair.ts prompts.ts schemas.ts
  supabase/client.ts server.ts middleware helpers
  projects/files.ts versions.ts export.ts   (path safety, snapshots, ZIP)
  security/rate-limit.ts allowlist.ts
components/ workspace/ (explorer, preview, chat) ui/ (shadcn)
supabase/migrations/      SQL in this repo, run once in Supabase SQL editor
tests/ unit/ e2e/
```

## Database (see supabase/migrations/0001_init.sql)
`profiles`, `projects`, `project_files`, `project_versions`,
`ai_conversations`, `ai_messages`, `project_assets`, `usage_records`,
`shared_projects`. RLS on every table: owner full access; shared viewers
read-only; shared editors can edit files/chat but not delete the project or
manage sharing. Storage bucket `project-assets` with policies tied to
project ownership.

## API design (all authenticated, rate-limited, usage-recorded)
- `POST /api/ai/plan` — prompt → validated plan JSON (no files written).
- `POST /api/ai/generate` — plan → file operations → validate → persist →
  snapshot v1. Streams status events to the workspace.
- `POST /api/ai/edit` — instruction + selected file/element → targeted file
  operations only; unrelated files untouched; new snapshot.
- `POST /api/ai/repair` — preview build error + relevant files → minimal fix;
  max 2 repair loops, then surface the error honestly.
Every route: auth check → project ownership check → context selection
(relevant files only, not the whole project) → Gemini → Zod validation →
path/allowlist checks → apply → snapshot → usage record.

## Milestones and phase gates
1. **Foundation** — Next.js app, design system, landing, Supabase auth
   (email + Google), protected dashboard shell.
   Gate: register → verify → login → dashboard works on the live URL.
2. **Project management** — create/rename/duplicate/delete, persistence, RLS
   verified with a second account.
   Gate: cross-user access attempts fail.
3. **Gemini planning + generation** — AI service layer, schemas, first real
   generation into `project_files`. Needs Homson's free AI Studio key placed
   in Vercel env vars (never pasted in chat).
   Gate: a prompt produces validated React files.
4. **Workspace** — three-panel layout, explorer, Monaco, Sandpack preview,
   device switcher.
   Gate: generated site renders; files inspectable/editable; manual edit
   reflects in preview.
5. **Editing engine** — context-aware edits, chat history, repair loop.
   Gate: "make the hero headline bigger" changes only the hero.
6. **Advanced** — visual element selection, assets, version compare/restore,
   undo/redo, ZIP export.
   Gate: export unzips to a runnable project.
7. **Production readiness** — security audit, Playwright journey tests,
   demo account with seeded project, README + screenshots, deploy
   integration only if a free provider API genuinely supports it.

## Known risks / honest limits
- Free-tier Gemini rate limits will cap generations per day; the UI must show
  real quota/error states, never fake success.
- Sandpack preview ≠ production build; exported ZIP is the source of truth.
- Generated sites are front-end only (no backend/database for the generated
  site) in this scope — say so in the product, don't imply otherwise.
- Email verification needs the same treatment as NEXORA: production Site URL
  + redirect allowlist set before first test, Brevo SMTP for branded mail.

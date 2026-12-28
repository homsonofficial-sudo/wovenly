# Wovenly — Weave words into websites

Wovenly is an AI website builder: describe a website in plain words, get a
structured plan, generate real React/TypeScript files, preview them live in
an isolated runtime, refine with AI or by editing code, restore earlier
versions, and export the complete project as a ZIP.

It is a portfolio project built phase by phase to a production standard:
no fake features, no feature shown as working before it actually works.
The full plan is in [`docs/00-phase-0-architecture-plan.md`](docs/00-phase-0-architecture-plan.md).

## Status: Milestone 6 — version history, restore and ZIP export

Live at https://wovenly-gamma.vercel.app (Google sign-in verified).

**What works now:**

- Landing page with the Wovenly design system (dark violet/mint).
- Email + password registration, email verification, login, password reset.
- Google sign-in through Supabase Auth.
- Protected dashboard — signed-out visitors are redirected to login.
- **Project management**: create a website project (name, description,
  prompt brief — prefilled from the landing composer), list/search/sort
  your projects, open a project page, edit its brief, duplicate it, and
  delete it with type-to-confirm. All mutations are server actions scoped
  to the owner, with Postgres RLS as the backstop.
- Database schema with Row Level Security on all 9 tables
  (`supabase/migrations/0001_init.sql`): profiles, projects, project files,
  versions, AI conversations/messages, assets, usage records, sharing.
- **AI planning + generation** (Milestone 3): from a project brief,
  Gemini produces a structured plan (sections, palette, typography,
  features) you approve, then generates real React/TypeScript/CSS files
  — validated with Zod (path allowlist, size caps, dependency allowlist:
  react, react-dom, lucide-react), saved to `project_files` with a
  version snapshot, conversation log and usage record. Free-tier aware:
  primary model with automatic fallback chain (Gemini Flash-Lite, then
  OpenRouter free models when configured) on quota/overload/timeout,
  honest quota/error
  states. No in-app per-user cap — provider quotas are the only limit.
  Setup:
  [`docs/03-gemini-setup.md`](docs/03-gemini-setup.md). (BYOK — users
  bringing their own API key — is planned for later.)
- **Workspace** (Milestone 4): `/dashboard/projects/[id]/workspace`
  — three panels on desktop (file tree, Monaco code editor, live
  preview), Preview/Code/Files tabs on mobile, desktop/tablet/mobile
  preview widths, preview refresh. Preview runs in Sandpack's
  isolated iframe (generated code never runs in the app context or
  on the server); editor edits preview live and **Save changes**
  persists them owner-scoped with the same path/dependency
  validation as generation, as a new version snapshot.
- **AI editing chat + repair** (Milestone 5): in the workspace, ask
  for a change in plain words ("make the hero dark") — the AI gets
  the current files plus recent chat history and returns only changed
  or new files (delimiter format, same validation as generation);
  omitted files are preserved untouched (no deletions), each edit is
  a new version snapshot, and a failed edit leaves the previous
  version live with the honest provider error shown. When the
  preview itself errors, a **Fix with AI** button sends the error to
  `POST /api/ai/repair` for a minimal fix. Unsaved manual edits block
  AI edits until saved, so neither overwrites the other.
- **Version history + ZIP export** (Milestone 6): the workspace has
  a **Versions** tab listing every snapshot (generation, manual
  save, AI edit, restore) newest first, with the current one
  marked. Restoring a version re-validates its snapshot, makes it
  live, and appends it as a brand-new version ("Restored version
  N") — history is append-only, nothing is ever deleted. Unsaved
  manual edits block restore until saved. **Export ZIP** (workspace
  header + project page, `GET /api/projects/[id]/export`,
  owner-scoped) downloads the saved files as a runnable Vite +
  React + TypeScript project: the exported `package.json` gains
  the Vite build tooling the stored allowlisted copy lacks, plus a
  `vite.config.ts` and run instructions if missing — unzip,
  `npm install`, `npm run dev`.
- Cross-user RLS verification script + guide:
  [`docs/02-rls-verification.md`](docs/02-rls-verification.md)
  (`node scripts/verify-rls.mjs`, two test accounts, anon key only).

**What's next:**

- Later milestones: visual element selection and asset uploads
  (deferred from Milestone 6 — not built yet), version compare
  (diff view), production hardening.

## Run locally

Requirements: Node.js 20+ and npm. Everything runs on free tiers; no
payment method is needed anywhere in this project.

```bash
npm install
cp .env.example .env.local   # then fill in the Supabase values (see below)
npm run dev                  # http://localhost:3000
```

Other commands:

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript strict check
npm test            # Vitest unit tests
npm run build       # production build
```

`.env.local` is never committed. Gemini variables are server-side only
(see `docs/03-gemini-setup.md`).

## Supabase setup (next step)

Auth and the dashboard need a Supabase project before sign-in works:

1. Create a **new free** Supabase project named `wovenly` (separate from
   any other project).
2. Run `supabase/migrations/0001_init.sql` once in the SQL editor.
3. Set the Site URL and redirect URLs under Authentication → URL
   Configuration.
4. Copy the Project URL and anon/publishable key into `.env.local` as
   `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
5. Enable the Google provider.

Full click-by-click instructions, including the Google OAuth callback,
cross-device email links, and optional branded email via Brevo:
[`docs/01-supabase-setup.md`](docs/01-supabase-setup.md).

## Tech stack

For recruiters reading the code:

| Layer | Choice |
| --- | --- |
| Framework | Next.js (App Router) + React |
| Language | TypeScript, strict mode |
| UI | Tailwind CSS + shadcn/ui, Geist/Inter + JetBrains Mono |
| Auth & database | Supabase Auth, Postgres, Storage — Row Level Security on every table |
| AI (Milestone 3+) | Google Gemini API + OpenRouter free-model fallback, server-side only; plan as structured JSON, generated files in a delimiter text format, both validated with Zod before anything is persisted |
| Code editing (Milestone 4+) | Monaco Editor |
| Preview (Milestone 4+) | Sandpack — generated code runs only inside its isolated iframe, never in the app context or on the server |
| Tests | Vitest (unit), Playwright (end-to-end journeys) |
| Hosting | Vercel (Hobby, free tier) |

Design decisions worth noting:

- **Generated code is untrusted.** It only ever runs in Sandpack's isolated
  bundler, dependencies are allowlisted, and file operations are checked
  for path traversal before they touch the database.
- **Snapshots, not diffs, for versions.** Each generation/edit stores a
  full file snapshot, so restore is a copy-back and the only working copy
  is never overwritten.
- **RLS is the security boundary.** Owners have full access to their
  projects; shared viewers are read-only; shared editors can edit files
  and chat but cannot delete the project or manage sharing.
- **Free-tier route throughout** — Gemini free tier, Supabase free tier,
  Vercel Hobby. Real quota and error states are shown honestly instead of
  faked success.

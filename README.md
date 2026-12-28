# Wovenly — Weave words into websites

**Describe the website you want in plain words. Wovenly plans it, builds
real editable code, shows it live, and lets you refine it just by
asking — then export everything and own it.**

🔗 **Live:** https://wovenly-gamma.vercel.app
(register with email or Google sign-in; a demo account may be listed on
the login page)

No templates, no locked-in page builder, no screenshot pretending to be
a website. Every site Wovenly makes is a real React + TypeScript
project you can read, edit, version, download as a ZIP, and run
anywhere with `npm install && npm run dev`.

Built milestone by milestone to a production standard: no fake
features, nothing shown as working before it actually works, honest
error states when free-tier AI providers are busy. The full plan is in
[`docs/00-phase-0-architecture-plan.md`](docs/00-phase-0-architecture-plan.md).

## What you can do

- **Describe → plan → approve.** Type a brief ("a café site with menu,
  timings and WhatsApp ordering") and get a structured plan — sections,
  palette, typography, features — before any code is written.
- **Generate real files.** Approve the plan and get a complete
  React/TypeScript/CSS project, validated before it's saved.
- **See it live.** A three-panel workspace (file tree · code editor ·
  live preview) with desktop/tablet/mobile widths. Edit code and watch
  the preview update.
- **Edit by asking.** AI chat in the workspace: "make the hero dark",
  "add a pricing section". Only the needed files change; everything
  else is preserved. If the preview ever breaks, **Fix with AI** sends
  the error for a minimal repair.
- **Pick your AI model.** Auto, Gemini Flash / Flash-Lite, NVIDIA
  Nemotron 3.5 Lightning, or Flint 1.1 free. Auto falls back across
  free models; picking a specific model uses only that model (one
  long attempt with nearly the full time budget; quick failures
  retry up to 3 attempts, never switching).
- **Version history.** Every generation, save, AI edit and restore is a
  snapshot. Restore any version — history is append-only, nothing is
  ever deleted.
- **Export & own your code.** One-click ZIP of a runnable Vite project.
- **Your account, your data.** Email + Google sign-in, projects scoped
  to you with Postgres Row Level Security, usage page showing your AI
  activity.

## Screenshots

| Landing | Sign in |
| --- | --- |
| ![Wovenly landing page](docs/screenshots/landing.png) | ![Wovenly sign-in page](docs/screenshots/login.png) |

> Screenshots are from Milestone 1 and predate the 3D hero, workspace
> and navigation refresh — refresh pending. The live site is the
> current truth.

## How it works

```mermaid
flowchart LR
  A[Describe it] --> B[AI plan<br/>structured JSON, Zod-validated]
  B --> C{Approve?}
  C -->|yes| D[Generate files<br/>delimiter format, validated]
  D --> E[(Supabase<br/>files + version snapshot)]
  E --> F[Workspace<br/>Monaco + Sandpack preview]
  F --> G[AI chat edit / repair]
  G --> E
  F --> H[Version restore]
  H --> E
  F --> I[ZIP export<br/>runnable Vite project]
```

**AI provider chain (free-tier honest):** Gemini Flash → Gemini
Flash-Lite → NVIDIA Nemotron (NIM free endpoints) → OpenRouter free
models, advancing automatically on quota, overload (503), timeout or
empty responses, with per-provider diagnostics in error messages.
Free tiers are genuinely limited — Flash is ~20 requests/day,
Flash-Lite ~500/day, NVIDIA NIM free endpoints have a ~40
requests/minute ceiling, OpenRouter free ~50/day — and one shared
platform key serves all users, so quota
exhaustion is a real, honestly-reported state, not a hidden failure.
A Google AI Pro subscription does **not** raise API-key quota (separate
billing); see [`docs/03-gemini-setup.md`](docs/03-gemini-setup.md).

## Security model

Full audit: [`docs/05-security-audit.md`](docs/05-security-audit.md).

- **Generated code is untrusted.** It runs only inside Sandpack's
  isolated cross-origin iframe — never in the app origin, never on the
  server. No `eval` / `dangerouslySetInnerHTML` anywhere.
- **AI output is always validated** (Zod): path allowlist with
  traversal rejection, size caps, required files, dependency allowlist
  (`react`, `react-dom`, `lucide-react`) with disallowed deps stripped
  and reported. Manual saves and restores re-validate too.
- **RLS is the boundary.** Row Level Security on all 9 tables;
  every query is also owner-scoped in app code, and another user's
  project returns 404 (no existence leak). Runnable cross-user check:
  [`docs/02-rls-verification.md`](docs/02-rls-verification.md).
- **Keys stay server-side.** Gemini/NVIDIA/OpenRouter keys are never
  `NEXT_PUBLIC_`, never sent to the browser, and stripped from logs/
  errors. The service-role key is used only by the owner-run demo seed
  script, never by the app.
- Security headers (HSTS, frame denial, referrer/permissions policy)
  plus a Content-Security-Policy in report-only mode pending a clean
  live report period (Sandpack/Monaco make enforcing CSP easy to get
  subtly wrong — rationale in the audit).

## Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js 16 (App Router) + React 19 |
| Language | TypeScript, strict mode |
| UI | Tailwind CSS 4 + shadcn/ui, Geist + JetBrains Mono, Three.js hero |
| Auth & database | Supabase Auth + Postgres, RLS on every table |
| AI | `@google/genai` (Gemini) + NVIDIA NIM + OpenRouter fallbacks, server-side only |
| Code editing | Monaco Editor |
| Preview | Sandpack (isolated iframe bundler) |
| Validation | Zod everywhere AI or user input crosses a boundary |
| Tests | Vitest unit tests + Playwright smoke e2e |
| Hosting | Vercel (Hobby, free tier) |

## Run locally

Requirements: Node.js 20+, npm, and free Supabase + Gemini accounts.
No payment method is needed anywhere in this project.

```bash
npm install
cp .env.example .env.local   # fill in the values below
npm run dev                  # http://localhost:3000
```

1. **Supabase** — create a free project, run
   `supabase/migrations/0001_init.sql` once, set auth URLs, enable
   Google. Click-by-click: [`docs/01-supabase-setup.md`](docs/01-supabase-setup.md).
2. **Gemini** — create a free AI Studio key, set `GEMINI_API_KEY`.
   Optional NVIDIA Nemotron (NIM) and OpenRouter free keys as
   further fallbacks:
   [`docs/03-gemini-setup.md`](docs/03-gemini-setup.md).
3. **Demo account (optional)** — seed a recruiter demo:
   [`docs/06-demo-account.md`](docs/06-demo-account.md).

### Environment variables

| Variable | Where | Purpose |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | browser + server | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | browser + server | Publishable key (RLS protects data) |
| `NEXT_PUBLIC_SITE_URL` | browser + server | Canonical site URL for auth links |
| `NEXT_PUBLIC_DEMO_EMAIL` | browser + server | Optional demo email shown on login (never a password) |
| `GEMINI_API_KEY` | **server only** | Gemini API key |
| `GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` | server only | Primary / fallback model IDs |
| `NVIDIA_API_KEY` | **server only** | Optional third AI fallback (Nemotron) |
| `NVIDIA_MODEL` | server only | Free Nemotron model ID |
| `OPENROUTER_API_KEY` | **server only** | Optional fourth AI fallback |
| `OPENROUTER_MODEL` | server only | Free model ID (roster rotates) |

`.env.local` is never committed. Server-only keys must never get a
`NEXT_PUBLIC_` prefix.

## Testing

```bash
npm run lint        # ESLint
npm run typecheck   # TypeScript strict
npm test            # Vitest unit tests (112)
npm run build       # production build
npm run test:e2e    # Playwright smoke tests (needs build first locally,
                    # or PLAYWRIGHT_BASE_URL=<deployment>)
```

First e2e run needs the browser once: `npx playwright install chromium`.
Smoke tests are signed-out only (landing, composer chips, login,
auth redirects, export 401, branded 404) — safe against production,
no AI quota spent.

## Milestones

| # | Milestone | State |
| --- | --- | --- |
| 1 | Foundation, landing, auth, dashboard shell | ✅ live |
| 2 | Project management + RLS verification | ✅ live |
| 3 | Gemini planning + generation (fallback chain) | ✅ live |
| 4 | Workspace: Monaco editor + Sandpack preview | ✅ live |
| 5 | AI editing chat + repair | ✅ live |
| 6 | Version history, restore, ZIP export | ✅ live |
| 7 | Security audit, Playwright e2e, demo seed, final README | ✅ this release |

Plus, between milestones: a full UI/UX audit + polish pass
([`docs/04-ui-ux-audit.md`](docs/04-ui-ux-audit.md)), a Three.js
woven-thread hero, and a navigation fix (real Websites/Usage pages,
mobile tab bar).

## Roadmap / deferred honestly

- Visual element selection (click an element, ask AI to change it)
- Asset/image uploads (schema exists; UI not built)
- Version compare (diff view)
- BYOK — bring your own AI API key (built once, removed by choice;
  design noted for later)
- One-click deploy of generated sites
- Enforcing CSP after a clean report-only period
- Per-user AI caps / paid tier if shared free quota becomes the limit

Generated sites are front-end only (no backend/database for the
generated site itself) — stated in the product, not hidden.

## License

Portfolio project by Homson — all rights reserved. Code is public to
read and learn from; please don't redeploy it as your own product.
Generated websites belong to the user who generated them.

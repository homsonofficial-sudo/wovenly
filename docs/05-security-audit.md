# Wovenly — Security Audit (Milestone 7)

Date: 2026-12-28. Scope: the whole app as deployed (M1–M6 + UI polish,
3D hero, navigation fix). Method: code review of every page, server
action, API route, AI module and the SQL migration; grep for dangerous
sinks; header review. This is a self-audit, not a penetration test.

## Summary

The security model was sound going in: owner-scoped queries everywhere,
RLS as backstop, generated code isolated in Sandpack, AI output always
validated, keys server-side only. The audit found no critical holes.
It did find several hardening gaps, all fixed in this milestone
(marked **FIXED**), plus residual risks documented honestly at the end.

## Findings

### Auth & authorization

- Every dashboard page calls `requireDashboardUser()` (`getUser()`,
  server-side) or the equivalent; `proxy.ts` refreshes the session and
  bounces signed-out visitors, but is never the only boundary.
- Every server action (`actions/projects.ts`, `workspace.ts`,
  `versions.ts`) re-authenticates and scopes by `owner_id`; zero-row
  update/delete is reported, never silently successful.
- Every API route (`/api/ai/*`, `/api/projects/[id]/export`) goes
  through `requireAiContext` or an equivalent auth + owner check.
  Another user's project returns **404**, so existence doesn't leak.
  Invalid UUIDs are rejected by Zod before any query.
- Auth callback (`app/auth/callback/route.ts`) handles PKCE codes and
  `token_hash` email links; `type` is passed to Supabase
  `verifyOtp`, which validates it server-side.

### Row Level Security

- RLS is enabled on all 9 tables in `0001_init.sql`, with
  owner/editor/viewer policies via `security definer` helpers
  (`project_role`, `can_read_project`, `can_edit_project`) and Data API
  grants for the `authenticated` role only. Anonymous table access is
  denied (verified live in M1).
- Cross-user behaviour has a runnable check:
  `scripts/verify-rls.mjs` + `docs/02-rls-verification.md` (anon key +
  two self-registered accounts; never the service-role key).
- The app itself only ever uses the anon/publishable key with the
  user's session. The service-role key is used by exactly one thing —
  the owner-run demo seed script (`docs/06-demo-account.md`) — and is
  never read by app code.

### Generated-code isolation

- Grep confirms **no** `dangerouslySetInnerHTML`, `eval`, or
  `new Function` anywhere in `app/`, `components/`, `lib/`, `actions/`.
- Generated sites run only inside Sandpack's isolated iframe bundler —
  never in the Wovenly origin, never on the server. AI output is
  treated as data: delimiter-format parsing, then Zod validation
  (path allowlist `src/` + `public/` + root files, traversal/hidden
  file rejection, size caps, required files), then dependency
  allowlisting (`react`, `react-dom`, `lucide-react`; anything else is
  stripped and reported). `package.json` is re-sanitised on generation,
  AI edit, manual save, restore and export.
- Manual editor saves and version restores re-validate with the same
  schemas — a stored snapshot is never trusted just because we wrote it.

### Secrets

- `GEMINI_API_KEY` is read only in `lib/ai/gemini.ts` and
  `OPENROUTER_API_KEY` only in the AI chain/`lib/ai/openrouter.ts`
  (server modules), never `NEXT_PUBLIC_`, never sent to the browser.
  `sanitizeForLog` strips key-shaped strings (`AIza…`, `sk-or-…`,
  `Bearer …`, `key=…`) from anything logged or surfaced; chain
  diagnostics show model/failure kind, never credentials. (Direct
  NVIDIA NIM was removed 2026-12-28; Nemotron now runs via
  OpenRouter — see docs/03-gemini-setup.md §3a.)
- `lib/supabase/env.ts` keeps the direct
  `process.env.NEXT_PUBLIC_…` references Next.js needs for browser
  inlining (the M1 Google-sign-in bug). Only public values live there:
  Supabase URL, anon key, site URL, optional demo email.
- `.env*` is gitignored except `.env.example`, which contains names
  and placeholders only.

### Open redirects — FIXED (hardened)

`safeRedirectPath` already rejected absolute and protocol-relative
URLs. It now also rejects backslashes anywhere, whitespace/control
characters, and percent-encoded slashes/backslashes (`%2f`, `%5c`),
which some browsers/proxies normalise into protocol-relative URLs.
Covered by new unit tests.

### Error-message leakage — FIXED

Several actions/routes interpolated raw database error messages into
client responses (`Could not create project: ${error.message}`, restore
and snapshot notes, export failures). Those now return generic,
actionable messages; details go to server logs (`console.error`)
only. Supabase Auth messages (e.g. "Invalid login credentials") are
still shown — they are user-facing by design and reveal nothing about
internals. AI provider errors are mapped to honest quota/overload/
timeout copy with sanitized diagnostics.

### Request abuse — FIXED (basic)

- AI routes previously parsed JSON bodies of any size. They now cap
  bodies at 64 KB (`parseAiBody` in `lib/ai/service.ts`); legitimate
  bodies are tiny (project id + ≤2000-char instruction).
- There is deliberately **no daily per-user AI cap** (owner's
  decision; provider free-tier quotas are the limit). Added a basic
  in-memory per-user cooldown (`lib/ai/cooldown.ts`, one AI call per
  2.5 s per user per instance, 429 with honest copy) so a tight loop
  can't burn the shared quota instantly. This is a speed bump, not a
  billing control — serverless instances don't share memory.

### Security headers & CSP — FIXED (report-only CSP)

Already present: `nosniff`, `Referrer-Policy`, `X-Frame-Options: DENY`,
`Permissions-Policy` (camera/mic/geolocation off). Added in M7:
HSTS, `Cross-Origin-Opener-Policy: same-origin-allow-popups`,
`X-Permitted-Cross-Domain-Policies: none`, and a
**Content-Security-Policy in report-only mode**.

Why not enforcing yet: Sandpack loads its bundler in a cross-origin
iframe (`*.codesandbox.io`), Monaco loads workers from a CDN
(`cdn.jsdelivr.net`), and Next.js injects inline bootstrap scripts.
The shipped policy is the intended enforcing policy, but promoting it
without a live report period risks silently breaking preview/editor
for real users. Next step: watch reports on the live site, fix any
violations, then rename the header to `Content-Security-Policy`.

### ZIP export

Paths are re-validated against the allowlist before zipping
(traversal/absolute/duplicate entries throw); the exported
`package.json` gains Vite tooling in the export copy only — stored
files are never mutated. Export is owner-scoped, `no-store`, and the
filename is slugified.

## Residual risks (honest list)

1. **Shared AI quota.** One platform Gemini key serves all
   users; a heavy user (or demo-account visitor) can exhaust the free
   daily quota for everyone. Mitigations today: fallback chain,
   cooldown, honest quota UI. Real fixes later: BYOK, paid tier, or
   per-user caps.
2. **CSP is report-only.** Until promoted, it detects but does not
   block injection. The main XSS surface (generated code) is already
   isolated by Sandpack's cross-origin iframe.
3. **Cooldown is per-instance.** See above; not a rate limiter in the
   distributed sense.
4. **Demo account.** Anyone with the demo password acts as that user,
   including spending AI quota and deleting demo projects. Rotate the
   password when not actively sharing (docs/06-demo-account.md).
5. **Free-tier provider.** Gemini free endpoints may retain prompts
   per their terms; users shouldn't paste secrets into
   briefs. Generated sites are front-end only.
6. **No audit log / 2FA / session management UI.** Supabase Auth
   defaults apply. Acceptable for a portfolio project; would be
   required before real multi-tenant launch.
7. **RLS script not yet run against production** with two accounts
   (it needs accounts only the owner can create). Policies were
   reviewed and anonymous denial verified live; run
   `scripts/verify-rls.mjs` before sharing widely.


## Update 2026-12-28 — P0+P1 audit fixes

- **Owner action:** run `supabase/migrations/0003_rls_hardening.sql`
  once in the Supabase SQL editor (editor owner-escalation pin,
  versions `created_by` check, no forged `system` messages, length
  caps). App writes already comply.
- AI chain now falls back on any provider error; dependency
  versions are semver-validated (export re-sanitises); generate uses
  a status CAS and version snapshots retry on unique violation;
  60/hour anti-script AI guard; `/api/ai/status` requires auth;
  raw DB/auth errors no longer reach clients.

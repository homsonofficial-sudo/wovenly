# Wovenly — Gemini setup (Milestone 3)

Milestone 3 adds AI planning and website generation. It needs a free
Gemini API key. The key is **server-side only**: it lives in Vercel
environment variables (and `.env.local` for local dev), never in browser
code, never in the repo, and never pasted into chat.

## 1. Get a free key from Google AI Studio

1. Go to [aistudio.google.com](https://aistudio.google.com) and sign in
   with your Google account.
2. Click **Get API key** (left sidebar or top right).
3. Click **Create API key** and pick your existing Google Cloud project
   (the same one used for Google sign-in is fine) or let it create one.
4. Copy the key. No payment method is needed for the free tier — if a
   screen asks for a card, stop; you're on the wrong path.

## 2. Add the environment variables in Vercel

Vercel → wovenly project → **Settings → Environment Variables**. Add all three, for **Production and Preview** (the default):

| Name | Value |
| --- | --- |
| `GEMINI_API_KEY` | the key from AI Studio |
| `GEMINI_MODEL` | `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` |

Then **Deployments → latest → ⋯ → Redeploy** so the new variables are
picked up.

For local development, put the same lines in `.env.local`
(gitignored). See `.env.example`.

## 3. Free-tier limits (honest numbers)

- `gemini-3.8-flash` (primary): roughly **20 requests/day** on the free
  tier. A plan is 1 request; a generation is 1 request (plus a possible
  repair retry if the first output is invalid).
- `gemini-3.5-flash-lite` (fallback): roughly **500 requests/day**. In
  Auto mode, when the primary model is out of quota, overloaded,
  times out or returns nothing, Wovenly advances to Flash-Lite and
  tells you it did. Quality is a bit lower; availability is much
  higher. Picking a specific model in the picker is strict: only
  that model is tried (one long attempt; quick failures retry up to
  3 attempts, never switching).
- The quota above is **shared by all users** (one platform key) and
  there is no in-app per-user cap, so one heavy user can drain the
  shared free quota for everyone until it resets. Usage is still
  recorded in `usage_records` for visibility. Note the primary
  model's ~20/day is shared, so
  busy days will mostly run on the Flash-Lite fallback.
- When quota is truly exhausted, the UI shows a clear quota error —
  never a fake success.

Google rotates model names and free-tier eligibility. If a model starts
returning errors, check the current free models in AI Studio and update
`GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` in Vercel — no code change
needed.

## 3a. OpenRouter — Nemotron 3.5 Super (free), optional

The picker also offers **NVIDIA Nemotron 3.5 Super (free)**
(`nvidia/nemotron-3.5-super-vl:free`) via
[OpenRouter](https://openrouter.ai). It is the third step in Auto
mode (short 12s plan / 15s generation slot, only when configured)
and a strict picker choice gets one long attempt like the Gemini
models. To enable it, create a free OpenRouter API key (no card)
and add in Vercel (Production + Preview), then redeploy:

| Name | Value |
| --- | --- |
| `OPENROUTER_API_KEY` | the key from OpenRouter |
| `OPENROUTER_MODEL` | `nvidia/nemotron-3.5-super-vl:free` (optional override) |

OpenRouter free models share a small daily request cap (50/day on
`:free` models at last check) and can return empty responses when
drained — Auto then reports the fallback honestly, and strict mode
names the failure instead of switching. Without the key, the
picker shows Nemotron as "not configured" and Auto runs
Gemini-only.

Nemotron streams slowly (~54 tok/s), so whenever it serves a
generation or edit — strict choice, or Auto reaching the
OpenRouter step — Wovenly uses a **compact profile**: generation
is capped at 5 files / ~16,000 characters with concise CSS and no
README (Gemini: 8 files / 32,000), and edits return at most 3
changed files / ~12,000 characters. Plans are already small and
use the same prompt for every model.

Even compact, a whole site can exceed the 60s route limit at
54 tok/s, so a **strict Nemotron generation runs file by file**:
`POST /api/ai/generate-file` streams one file at a time
(index.html → src/main.tsx → src/App.tsx ~6k chars →
src/styles.css ~4k; package.json is templated) to a live code
pane in the project panel, each request well under the limit.
Completed files are kept in the browser, so a failure resumes
from the failed file; `POST /api/ai/generate-complete` then
re-validates the whole set and persists files + version exactly
like single-shot generation. Gemini/Auto keep single-shot.

**Removed (2026-12-28):** the direct NVIDIA NIM integration
(`integrate.api.nvidia.com`) and the earlier OpenRouter free
models (Flint/GLM) — Nemotron via NIM never completed a request
in live testing (timeouts/empty), and Flint/GLM returned empty
responses once quota drained. `NVIDIA_API_KEY` / `NVIDIA_MODEL`
are no longer read and can be deleted from Vercel.

## 4. Test it live

1. Open a project that has a brief/prompt.
2. Click **Generate plan** → a structured plan appears (sections,
   palette, typography, features).
3. Click **Approve plan & generate website** → generated files are
   listed with sizes; the project status becomes `ready`.
4. Regenerate any time; each generation saves a new version snapshot.

Live preview and code editing of the generated files arrive in
Milestone 4 (Sandpack + Monaco). Generated code is stored as data and
is never executed in the Wovenly app or on the server.

## 5. BYOK (planned, not built yet)

Letting users bring their own Gemini/OpenAI/Anthropic API key is
planned for a later milestone. For now every generation uses the
platform key and the fair-use caps above.

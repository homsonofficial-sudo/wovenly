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

## 3a. NVIDIA NIM — free coding models, optional

The picker also offers free models direct from NVIDIA's official
hosted NIM endpoint
(`https://integrate.api.nvidia.com/v1/chat/completions`, streaming,
per NVIDIA's official sample), all on **one** `NVIDIA_API_KEY`
(the key is account-level, not tied to one model):

| Picker choice | NIM model id | Notes |
| --- | --- | --- |
| GLM 5.3 Flash (free) | `z-ai/glm-5.3-flash` | Recommended fast coding |
| MiniMax M3.1 Flash (free) | `minimaxai/minimax-m3.1-flash` | Recommended fast coding |
| Laguna XS 2.1 (free) | `poolside/laguna-xs-2.1` | Fast coding specialist |
| Kimi K3.1 Pro (free) | `moonshotai/kimi-k3.1-pro` | Highest quality, slowest |
| NVIDIA Nemotron 3.5 Super (free) | `nvidia/nemotron-3.5-super-vl-120b-a12b` | Also Auto's third step |

Nemotron is the third step in Auto mode (short 12s plan / 15s
generation slot, only when configured); the other NVIDIA models
are strict picker choices only. A strict choice gets one long
attempt like the Gemini models and never switches. GLM/Kimi are
sent bare (no reasoning extras — those coincided with zero-token
hangs; models rejecting extra fields get one bare retry).

To enable them, create a free API key at
[build.nvidia.com](https://build.nvidia.com) (NVIDIA Developer
Program account) and add in Vercel (Production + Preview), then
redeploy:

| Name | Value |
| --- | --- |
| `NVIDIA_API_KEY` | the key from build.nvidia.com |
| `NVIDIA_MODEL` | `nvidia/nemotron-3.5-super-vl-120b-a12b` (optional Nemotron-only override) |

The free NIM endpoint is rate-limited and can be slow or return
empty responses under load — Auto then reports the fallback
honestly, and strict mode names the failure instead of switching.
Without the key, the picker shows the NVIDIA models as "not
configured" and Auto runs Gemini-only.

NVIDIA models stream slowly, so whenever one serves a generation
or edit — strict choice, or Auto reaching the NVIDIA step —
Wovenly uses a **compact profile**: generation is capped at 5
files / ~10,000 characters with concise CSS and no README
(Gemini: 8 files / 32,000), and edits return at most 3 changed
files / ~12,000 characters. Plans are already small and use the
same prompt for every model.

Even compact, a whole site can exceed the 60s route limit at NIM
streaming speed, so a **strict NVIDIA generation runs file by
file**: `POST /api/ai/generate-file` streams one file at a time
(index.html, src/main.tsx and package.json are templated locally;
the AI writes src/App.tsx and src/styles.css) to a live code pane
in the project panel, each request well under the limit.
Completed files and partials are stored in Supabase (mediator), a
truncated file auto-continues from its partial (auto-resume, up
to 10 attempts per file — only 3 when the model sent zero
tokens; the route sends an SSE heartbeat every 10s and aborts
a streaming attempt that sends no first token within 20s), and
`POST /api/ai/generate-complete`
then re-validates the whole set and persists files + version
exactly like single-shot generation. Gemini/Auto keep single-shot.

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

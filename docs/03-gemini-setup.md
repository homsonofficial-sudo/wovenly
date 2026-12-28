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

Vercel → wovenly project → **Settings → Environment Variables**. Add all
three, for **Production and Preview** (the default):

| Name | Value |
| --- | --- |
| `GEMINI_API_KEY` | the key from AI Studio |
| `GEMINI_MODEL` | `gemini-3.8-flash` |
| `GEMINI_FALLBACK_MODEL` | `gemini-3.5-flash-lite` |
| `NVIDIA_API_KEY` | optional — free key from build.nvidia.com (see §3a) |
| `NVIDIA_MODEL` | `nvidia/nemotron-3.5-lightning-30b-a3b` (optional; this is the default) |
| `OPENROUTER_API_KEY` | optional — free key from openrouter.ai (see §3b) |
| `OPENROUTER_MODEL` | `recursive/flint-v1.1:free` (optional; this is the default) |

Then **Deployments → latest → ⋯ → Redeploy** so the new variables are
picked up.

For local development, put the same lines in `.env.local`
(gitignored). See `.env.example`.

## 3. Free-tier limits (honest numbers)

- `gemini-3.8-flash` (primary): roughly **20 requests/day** on the free
  tier. A plan is 1 request; a generation is 1 request (plus a possible
  repair retry if the first output is invalid).
- `gemini-3.5-flash-lite` (fallback): roughly **500 requests/day**. When
  the primary model's daily quota is exhausted, Wovenly automatically
  retries once on the fallback and tells you it did. Quality is a bit
  lower; availability is much higher.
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

## 3a. NVIDIA Nemotron free endpoints (third fallback, optional)

Wovenly's AI chain is:

```
Gemini 3.8 Flash (~20/day) -> Gemini 3.5 Flash-Lite (~500/day)
  -> NVIDIA Nemotron via NIM free endpoints (~40/min ceiling)
  -> OpenRouter free models (~50/day)
```

Quota or timeout on one step automatically advances to the next. A
Gemini 503 overload first retries the same model once after ~3 seconds
(overload spikes are often transient), then advances. The NVIDIA and
OpenRouter steps only run when their keys are set; without them, the
chain ends at Flash-Lite exactly as before.

NVIDIA's hosted NIM endpoints are OpenAI-compatible and free for
Developer Program members — this is the biggest free headroom in the
chain (published ceiling ~40 requests/minute, up to ~10,000/day per
account; varies by model and throttling is possible).

1. Go to [build.nvidia.com](https://build.nvidia.com), create a free
   NVIDIA Developer Program account. **Phone verification is
   required; no payment card.** If a screen asks for a card, stop —
   you're on the wrong path.
2. Open a Nemotron model page marked **Free Endpoint** (e.g.
   Nemotron 3.5 Lightning) and click **Get API Key** / generate a
   key. Copy it — it starts with `nvapi-`.
3. Add `NVIDIA_API_KEY` in Vercel (Production + Preview), never in
   chat or the repo. Optionally `NVIDIA_MODEL` — default
   `nvidia/nemotron-3.5-lightning-30b-a3b` (fast: 3B active
   params; the larger Super VL timed out at 25s on code edits in
   live testing 2026-12-28, even with thinking disabled).
   For maximum quality try `moonshotai/kimi-k3.1-pro`,
   `nvidia/nemotron-3-ultra-550b-a55b`, or
   `nvidia/nemotron-3.5-super-vl-120b-a12b` (all slower). Only models
   marked Free Endpoint are free — catalog membership alone doesn't
   mean free access.
4. Redeploy.

## 3b. OpenRouter free models (fourth fallback, optional)

1. Create a free account at [openrouter.ai](https://openrouter.ai) and
   generate an API key (no payment method needed for `:free` models).
2. Add `OPENROUTER_API_KEY` in Vercel (Production + Preview), and
   optionally `OPENROUTER_MODEL` — default `recursive/flint-v1.1:free`, a
   specific strong free coding model. (The `openrouter/free` router
   returned empty responses live, so it is no longer the default.)
   In Auto mode each request also sends OpenRouter's `models`
   fallback array — `prime-intellect/intellect-4:free`,
   `z-ai/glm-5.3:free`, then `google/gemma-4-31b-it:free` — so
   OpenRouter itself tries the next free model when one is down.
   Picking Flint specifically in the model picker is strict: only
   Flint is sent with nearly the full time budget for one long
   attempt; only quick failures retry (up to 3 attempts), and it
   never switches to another model. The free roster rotates: if a model
   disappears, set `OPENROUTER_MODEL` to a current `:free` model in
   Vercel, no code change needed.
3. Redeploy.

Free limits: roughly **50 requests/day** on `:free` models, rising to
**1,000/day** once the account has ever bought $10 of credits (one-time;
spending them doesn't drop you back). Open models are weaker at
multi-file code generation than Gemini, so this is a last-resort
fallback — output still goes through the same Zod validation and repair
retry before anything is saved, and `usage_records` logs the actual
model OpenRouter actually used.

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

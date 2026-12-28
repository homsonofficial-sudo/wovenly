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
| `OPENROUTER_API_KEY` | optional — free key from openrouter.ai (see §3a) |
| `OPENROUTER_MODEL` | `openrouter/free` (optional; this is the default) |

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
- The quota above is **shared by all users** (one platform key), so
  Wovenly caps each user at **6 AI calls/day** in-app
  (`PER_USER_DAILY_AI_LIMIT` in `lib/ai/limits.ts`; plan, generate and
  regenerations each count as one call, recorded in `usage_records`).
  A user who hits their cap sees a clear "today's free generation
  limit" message and can generate again tomorrow — other users keep
  their own allowance. Note the primary model's ~20/day is shared, so
  busy days will mostly run on the Flash-Lite fallback.
- When quota is truly exhausted, the UI shows a clear quota error —
  never a fake success.

Google rotates model names and free-tier eligibility. If a model starts
returning errors, check the current free models in AI Studio and update
`GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` in Vercel — no code change
needed.

## 3a. OpenRouter free models (third fallback, optional)

Wovenly's AI chain is:

```
Gemini 3.8 Flash (~20/day) -> Gemini 3.5 Flash-Lite (~500/day)
  -> OpenRouter free models (~50/day)
```

Quota, overload (503) or timeout on one step automatically advances to
the next. The OpenRouter step only runs when `OPENROUTER_API_KEY` is
set; without it, the chain ends at Flash-Lite exactly as before.

1. Create a free account at [openrouter.ai](https://openrouter.ai) and
   generate an API key (no payment method needed for `:free` models).
2. Add `OPENROUTER_API_KEY` in Vercel (Production + Preview), and
   optionally `OPENROUTER_MODEL` — default `openrouter/free`, their
   router that picks an available free model per request. You can pin a
   specific `:free` model instead if you prefer.
3. Redeploy.

Free limits: roughly **50 requests/day** on `:free` models, rising to
**1,000/day** once the account has ever bought $10 of credits (one-time;
spending them doesn't drop you back). Open models are weaker at
multi-file code generation than Gemini, so this is a last-resort
fallback — output still goes through the same Zod validation and repair
retry before anything is saved, and `usage_records` logs the actual
model the router picked.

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

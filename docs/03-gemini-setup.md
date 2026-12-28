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

Also add the BYOK encryption key (server-side only):

| Name | Value |
| --- | --- |
| `BYOK_ENCRYPTION_KEY` | output of `openssl rand -base64 32` |

Then **Deployments → latest → ⋯ → Redeploy** so the new variables are
picked up.

For local development, put the same three lines in `.env.local`
(gitignored). See `.env.example`.

## 3. Free-tier limits (honest numbers)

- `gemini-3.8-flash` (primary): roughly **20 requests/day** on the free
  tier. A plan is 1 request; a generation is 1 request (plus a possible
  repair retry if the first output is invalid).
- `gemini-3.5-flash-lite` (fallback): roughly **500 requests/day**. When
  the primary model's daily quota is exhausted, Wovenly automatically
  retries once on the fallback and tells you it did. Quality is a bit
  lower; availability is much higher.
- Wovenly also caps each user at 40 AI calls/day in-app
  (`DAILY_AI_LIMIT` in `lib/ai/service.ts`) and records every call in
  `usage_records`.
- When quota is truly exhausted, the UI shows a clear quota error —
  never a fake success.

Google rotates model names and free-tier eligibility. If a model starts
returning errors, check the current free models in AI Studio and update
`GEMINI_MODEL` / `GEMINI_FALLBACK_MODEL` in Vercel — no code change
needed.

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

## 5. BYOK — users bring their own key

Signed-in users can save their own Gemini API key under
**Dashboard → Settings → AI provider**. When a user has a saved key:

- Their generations run on **their** key and chosen model (including
  premium models their key unlocks, via the custom-model option), so
  they spend their own quota instead of the shared platform quota.
- If their key hits its quota, Wovenly says so plainly — it never
  silently falls back to the platform key.
- Without a saved key, the platform key + Flash-Lite fallback above
  applies, with a 40-calls/day in-app cap (200/day for BYOK users).

Security design:

- Keys are verified with one minimal Gemini call before saving, then
  encrypted with **AES-256-GCM** (`lib/ai/crypto.ts`) using
  `BYOK_ENCRYPTION_KEY`. Only ciphertext is stored
  (`supabase/migrations/0002_user_ai_keys.sql` — run it once in the
  Supabase SQL editor after 0001). The browser only ever sees the last
  4 characters.
- Rotating `BYOK_ENCRYPTION_KEY` invalidates saved user keys; affected
  users simply re-enter their key in Settings.
- If `BYOK_ENCRYPTION_KEY` is missing, saving a key returns a clear
  "BYOK is not configured on the server" error and the platform-key
  path keeps working.

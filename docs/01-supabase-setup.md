# Wovenly — Supabase setup (Milestone 1)

Do these steps once, in order. This connects the local app to a new free
Supabase project so registration, email verification, Google sign-in, and
the protected dashboard work.

Rules for the whole guide:

- **Free tier only.** No step here needs a payment method. If any screen
  asks for a card, stop — something is on the wrong plan.
- **Never paste secrets in chat** — no database password, no
  `service_role`/secret key, no Google client secret, no SMTP key. Keys go
  only into `.env.local` or the Supabase fields named below.
- Wovenly gets its **own** Supabase project, separate from NEXORA, so auth
  and database settings never interfere. The Supabase free plan allows
  **2 active projects** per organisation — NEXORA is one, Wovenly is the
  second.

## 1. Create the Supabase project

1. Go to [supabase.com/dashboard](https://supabase.com/dashboard) and sign
   in with the same account you used for NEXORA.
2. Click **New project**.
3. Set **Name** to `wovenly`.
4. Click **Generate a password** for the database password, then copy it
   into your password manager. You will not need it for Milestone 1, and
   it must never go in chat or in the repo.
5. Set **Region** to the one closest to you (Mumbai, `ap-south-1`, if it
   is offered).
6. Confirm the plan shows **Free**, then click **Create new project**.
7. Wait until the project finishes setting up and the dashboard opens.

Note your **project ref**: it is the subdomain in your Project URL
(`https://<project-ref>.supabase.co`) and also shown under
**Project Settings → General → Reference ID**. You need it in step 5.

## 2. Run the database migration — once

1. In the left sidebar, click **SQL Editor**.
2. Click **New query**.
3. Open `supabase/migrations/0001_init.sql` from this repo, copy the
   **entire** file, and paste it into the editor.
4. Click **Run** (bottom right), or press `Ctrl+Enter`.
5. You should see a success message with no rows returned. That is
   expected — the script creates tables and policies, it does not return
   data.

**Run it only once.** The script is not idempotent: running it again fails
with errors like `relation "profiles" already exists`. That error means
the first run already succeeded — do not keep re-running it.

### Verify it worked

1. Click **Table Editor** in the left sidebar. Under the `public` schema
   you should see 9 tables: `profiles`, `projects`, `project_files`,
   `project_versions`, `ai_conversations`, `ai_messages`,
   `project_assets`, `usage_records`, `shared_projects`.
2. Each table should show Row Level Security as **enabled** (the Table
   Editor shows an RLS indicator on the table; you can also open
   **Authentication → Policies** to see the policies per table).
3. Optional exact check — in **SQL Editor**, run this read-only query:

   ```sql
   select tablename, rowsecurity
   from pg_tables
   where schemaname = 'public'
   order by tablename;
   ```

   All 9 tables should list `rowsecurity = true`.

## 3. Set the auth URLs

1. In the left sidebar, click **Authentication**, then **URL
   Configuration**.
2. Set **Site URL** to:

   ```
   http://localhost:3000
   ```

   Click **Save**. (At deploy time, change this to the Vercel URL, e.g.
   `https://wovenly-....vercel.app` — verification emails use this URL, so
   it must be updated before anyone else registers.)
3. Under **Redirect URLs**, click **Add URL** and add:

   ```
   http://localhost:3000/auth/callback
   ```

   Click **Save**.
4. Wildcard note: `http://localhost:3000/**` would allow any local path
   after sign-in, but the exact `/auth/callback` URL above is all Wovenly
   needs — prefer the exact URL. At deploy time, add the production
   equivalent (`https://<your-vercel-domain>/auth/callback`) the same way,
   and keep the localhost entry so local development keeps working.

## 4. Put the project keys in `.env.local`

1. In the left sidebar, click the gear icon (**Project Settings**), then
   **API** (in the newer dashboard this may be labelled **API Keys**).
2. Copy the **Project URL**.
3. Copy the **anon public** key (newer projects call it the
   **publishable** key). This key is safe in the browser — Row Level
   Security is what protects the data.
4. In the repo, copy `.env.example` to `.env.local` if you have not
   already, and fill in:

   ```
   NEXT_PUBLIC_SUPABASE_URL=https://<project-ref>.supabase.co
   NEXT_PUBLIC_SUPABASE_ANON_KEY=<anon/publishable key>
   NEXT_PUBLIC_SITE_URL=http://localhost:3000
   ```

5. Leave the `GEMINI_*` lines empty — they are Milestone 3.

**Never** use the `service_role` (secret) key here. It bypasses Row Level
Security completely, must never appear in browser code or any
`NEXT_PUBLIC_` variable, and Wovenly does not need it. Never paste any of
these values in chat or in a screenshot.

## 5. Enable Google sign-in (reuse the NEXORA OAuth client)

You do not need a new Google Cloud project or a payment method. The same
OAuth client from NEXORA can serve both apps — it just needs Wovenly's
callback URL added.

First, get Wovenly's callback URL. It is always:

```
https://<project-ref>.supabase.co/auth/v1/callback
```

(Supabase also shows it under **Authentication → Providers → Google** as
**Callback URL (for OAuth)**.)

### In Google Cloud Console

1. Go to [console.cloud.google.com](https://console.cloud.google.com) and
   select the **same project** you used for NEXORA (project picker at the
   top).
2. Open **APIs & Services → Credentials**.
3. Under **OAuth 2.0 Client IDs**, click your existing **Web application**
   client (the NEXORA one).
4. Under **Authorized redirect URIs**, click **+ ADD URI** and paste
   Wovenly's callback URL from above.
5. Click **Save**. Do not delete the existing NEXORA URI — both apps keep
   working side by side.

One cosmetic note: the Google consent screen name belongs to the Google
Cloud project, so the sign-in screen may still show the old app name.
Renaming it would also change what NEXORA users see, so leave it for now.

### In Supabase

1. Go to **Authentication → Providers** and click **Google** to expand it.
2. Turn on **Enable Sign in with Google**.
3. Paste the **Client ID** and **Client Secret** from the same Google
   OAuth client page (step 3 above shows both). The secret goes only into
   this Supabase field — never into chat or `.env.local`.
4. Leave the other options (such as nonce checks) at their defaults.
5. Click **Save**.

## 6. Email templates — make verification links work cross-device

Recommended before your first test registration.

**Why:** the default `{{ .ConfirmationURL }}` link uses a code verifier
stored in the browser that requested it. If you register on your laptop
but open the email on your phone (or the other way round), verification
fails and you land on the login page with no explanation — the exact
problem hit during NEXORA setup. The `{{ .TokenHash }}` form is verified
server-side by the app's `/auth/callback` route, so the link works on any
device.

1. Go to **Authentication → Email Templates**.
2. Open **Confirm signup**. Find the confirmation link (it contains
   `{{ .ConfirmationURL }}`) and replace just that URL with:

   ```
   {{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=email
   ```

   Keep the rest of the template text as it is. Click **Save changes**.
3. Open **Reset password** and do the same replacement with:

   ```
   {{ .SiteURL }}/auth/callback?token_hash={{ .TokenHash }}&type=recovery
   ```

   Click **Save changes**.

Note: `{{ .SiteURL }}` is the Site URL from step 3, so while it is
`http://localhost:3000` the email links only open on your own computer.
That is fine for local testing — update the Site URL at deploy time and
the same templates keep working.

## 7. Branded email via Brevo — optional, later

Skip this for Milestone 1. Supabase's built-in email works for testing,
but it sends from a Supabase address and is heavily rate-limited. Before
sharing the live app, switch to the same free Brevo account used for
NEXORA so mail comes from Wovenly:

1. In Brevo, make sure your sender address is verified, and create an
   **SMTP key** (Brevo → SMTP & API → SMTP). Use the SMTP key, not your
   Brevo account password.
2. In Supabase, go to **Authentication → SMTP Settings** and enable
   **Custom SMTP**.
3. Fill in:
   - **Sender email**: your Brevo-verified sender address
   - **Sender name**: `Wovenly`
   - **Host**: `smtp-relay.brevo.com`
   - **Port**: `587`
   - **Username**: your Brevo SMTP login
   - **Password**: the Brevo SMTP key (only into this field, never chat)
4. Click **Save**, then optionally raise the email limits under
   **Authentication → Rate Limits**.

## 8. Restart and test the full flow

Environment variables are read at startup, so restart the dev server:

1. In the terminal running the app, press `Ctrl+C`, then run
   `npm run dev` again.
2. Open [http://localhost:3000](http://localhost:3000).
3. Click **Register**, create an account with a real email you can open,
   and submit.
4. Open the verification email (check spam/promotions too) and click the
   link. You should land back in the app signed in, or on the login page
   ready to sign in.
5. Sign in with email + password and confirm the **dashboard** loads.
6. Sign out, then sign in with **Continue with Google** and confirm you
   reach the dashboard again.
7. While signed out, try opening `http://localhost:3000/dashboard`
   directly — it should redirect you to login.
8. In Supabase, check **Authentication → Users** shows your user, and
   **Table Editor → profiles** has a matching row (created automatically
   by the signup trigger).

### If something fails

| Symptom | Likely cause |
| --- | --- |
| `relation ... already exists` in SQL editor | Migration already ran — that is fine, do not re-run it. |
| "Invalid redirect URL" / sign-in bounces to an error | The redirect URL in step 3 is missing or does not match exactly, including `http` vs `https` and the port. |
| Verification email link opens `localhost` on your phone | Expected while Site URL is localhost — open it on your computer, or wait until deploy. |
| Verification link lands on login and does nothing | The email templates in step 6 were not switched, and the link was opened in a different browser than the one that registered. |
| Google shows `redirect_uri_mismatch` | Wovenly's callback URL was not added to the Google OAuth client, or has a typo — it must match `https://<project-ref>.supabase.co/auth/v1/callback` exactly. |
| No verification email arrives | Check spam first; Supabase's built-in mail is rate-limited, so repeated test signups can be delayed. The Brevo step (7) fixes this properly. |
| `permission denied` errors after signing in | The migration's grants did not run — check step 2 completed with success before testing. |

When all of step 8 passes, Milestone 1's gate is met locally:
register → verify → login → dashboard. Tell Muse it worked (no keys or
passwords needed) and Milestone 2 — project creation — can start.

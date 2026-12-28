# Wovenly — Demo account guide (Milestone 7)

A demo account lets recruiters sign in and explore a real project —
workspace, live preview, AI chat, versions, ZIP export — without
registering. The seed creates one polished sample project
("Brew & Bean — Demo Café") with plan, files and version 1.

## Option A — seed script (recommended)

You run this **yourself, once, locally**. It needs the Supabase
service-role key, which bypasses Row Level Security — treat it like a
master password:

- Never commit it, never put it in Vercel env, never paste it in chat.
- The Wovenly app itself never uses this key; only this script does.
- Clear it from your shell history afterwards.

1. Supabase dashboard → your `wovenly` project → Settings → API →
   copy the **service_role** key (not the anon/publishable one).
2. Choose a demo email (e.g. `demo@your-domain` or a spare Gmail) and a
   strong password (12+ characters) that you're willing to share.
3. Run:

   ```bash
   SUPABASE_URL=https://YOUR-PROJECT.supabase.co \
   SUPABASE_SERVICE_ROLE_KEY=... \
   DEMO_EMAIL=demo@example.com \
   DEMO_PASSWORD='the-password-you-chose' \
   node scripts/seed-demo.mjs
   ```

   Re-running is safe: it finds the existing demo user/project and
   refreshes the seeded files instead of duplicating them. (It does
   not reset the password of an existing user — change that in the
   Supabase dashboard if needed.)
4. In Vercel → wovenly → Settings → Environment Variables, add
   `NEXT_PUBLIC_DEMO_EMAIL` = the demo email (**email only — never the
   password**), then redeploy. The login page will show a
   "Try the demo" hint with that email.

## Option B — manual

1. Supabase dashboard → Authentication → Users → Add user: demo email +
   password, auto-confirm.
2. Sign in to Wovenly as the demo user, create a project, generate a
   site (spends a little AI quota), and leave it ready.
3. Set `NEXT_PUBLIC_DEMO_EMAIL` in Vercel as above and redeploy.

## Sharing with recruiters

Put something like this in the README / your application:

> Live demo: https://wovenly-gamma.vercel.app — sign in with
> `demo@example.com` / `<password you share>`, or register your own
> account (Google sign-in works too).

## Quota warning — read this

Demo visitors are real signed-in users on the shared platform AI key.
They can generate/edit sites and **spend the free daily Gemini/
OpenRouter quota** that your own account also uses, and they can
delete the demo project. Mitigations:

- Share the password only where you mean to (applications, portfolio),
  not on public posts you can't edit.
- Rotate the password (Supabase dashboard → Authentication → Users)
  whenever you stop sharing, and re-run the seed to restore the
  sample project if someone deletes or mangles it.
- If quota abuse becomes real, remove `NEXT_PUBLIC_DEMO_EMAIL`,
  change the password, and rely on registration instead. Longer term:
  BYOK or a paid AI tier (see docs/05-security-audit.md).

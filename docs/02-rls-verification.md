# Verifying Row Level Security (Milestone 2 gate)

Wovenly's promise: one user can never read, change, or delete another
user's projects. The app enforces this twice — server actions scope every
query by `owner_id`, and Postgres Row Level Security (RLS) policies reject
anything else at the database. This script proves the database layer with
two real accounts, using only the public anon/publishable key.

## What you need

1. **Two test accounts** registered in the live app
   (https://wovenly-gamma.vercel.app/register) with emails you control,
   e.g. `you+test-a@example.com` and `you+test-b@example.com`. Verify both
   emails so sign-in works. (Google accounts also work, but the script
   signs in with email + password, so register these two with passwords.)
2. Your Supabase **Project URL** and **anon/publishable key** (the same
   values already in `.env.local` / Vercel). Never the `service_role` key —
   it bypasses RLS and would make this test meaningless.

## Run it

From the repo root, in a terminal (passwords stay in your shell history
only if you type them inline — prefer exporting them for the session):

```bash
export NEXT_PUBLIC_SUPABASE_URL="https://<project-ref>.supabase.co"
export NEXT_PUBLIC_SUPABASE_ANON_KEY="<publishable key>"
export RLS_USER_A_EMAIL="you+test-a@example.com"
export RLS_USER_A_PASSWORD="<password A>"
export RLS_USER_B_EMAIL="you+test-b@example.com"
export RLS_USER_B_PASSWORD="<password B>"
node scripts/verify-rls.mjs
```

## What it checks

- User A creates a throwaway project.
- User B **cannot** read, update, or delete A's project.
- User B **cannot** insert a project claiming A as owner.
- A signed-out (anonymous) client **cannot** read the project.
- A still sees its own project, unchanged.
- The test project is deleted at the end.

Expected output ends with `All RLS checks passed.` and exit code 0.
Any `FAIL` line means stop and investigate before sharing the app —
do not work around it by loosening policies.

/**
 * Cross-user RLS verification for Wovenly projects (Milestone 2 gate).
 *
 * Uses ONLY the anon/publishable key plus two real test accounts you
 * create yourself. Never use the service_role key here.
 *
 * Setup (see docs/02-rls-verification.md):
 *   1. Register two accounts in the live app (e.g. you+test-a@… and
 *      you+test-b@…) and verify their emails.
 *   2. Run with env vars (never commit real passwords):
 *
 *   NEXT_PUBLIC_SUPABASE_URL=... NEXT_PUBLIC_SUPABASE_ANON_KEY=... \
 *   RLS_USER_A_EMAIL=... RLS_USER_A_PASSWORD=... \
 *   RLS_USER_B_EMAIL=... RLS_USER_B_PASSWORD=... \
 *   node scripts/verify-rls.mjs
 *
 * Exit code 0 = every cross-user attempt was blocked.
 */
import { createClient } from "@supabase/supabase-js";

const {
  NEXT_PUBLIC_SUPABASE_URL: url,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: anonKey,
  RLS_USER_A_EMAIL: emailA,
  RLS_USER_A_PASSWORD: passwordA,
  RLS_USER_B_EMAIL: emailB,
  RLS_USER_B_PASSWORD: passwordB,
} = process.env;

if (!url || !anonKey || !emailA || !passwordA || !emailB || !passwordB) {
  console.error(
    "Missing env vars. See docs/02-rls-verification.md for how to run this.",
  );
  process.exit(2);
}

let failures = 0;
function check(label, condition) {
  console.log(`${condition ? "PASS" : "FAIL"}  ${label}`);
  if (!condition) failures += 1;
}

async function signIn(email, password) {
  const client = createClient(url, anonKey);
  const { data, error } = await client.auth.signInWithPassword({ email, password });
  if (error || !data.user) throw new Error(`Sign-in failed for ${email}: ${error?.message}`);
  return { client, user: data.user };
}

const a = await signIn(emailA, passwordA);
const b = await signIn(emailB, passwordB);
check("two distinct accounts", a.user.id !== b.user.id);

// A creates a project.
const { data: created, error: createError } = await a.client
  .from("projects")
  .insert({ owner_id: a.user.id, name: "RLS check (safe to delete)", status: "draft" })
  .select("id")
  .single();
if (createError || !created) {
  console.error("Could not create test project as user A:", createError?.message);
  process.exit(1);
}
const projectId = created.id;
console.log(`Created test project ${projectId} as user A`);

try {
  // B must not read it.
  const { data: bRead } = await b.client
    .from("projects")
    .select("id")
    .eq("id", projectId);
  check("user B cannot read user A's project", (bRead ?? []).length === 0);

  // B must not update it.
  const { data: bUpdate } = await b.client
    .from("projects")
    .update({ name: "hijacked" })
    .eq("id", projectId)
    .select("id");
  check("user B cannot update user A's project", (bUpdate ?? []).length === 0);

  // B must not delete it.
  const { data: bDelete } = await b.client
    .from("projects")
    .delete()
    .eq("id", projectId)
    .select("id");
  check("user B cannot delete user A's project", (bDelete ?? []).length === 0);

  // B must not create a project owned by A.
  const { error: bInsertError } = await b.client
    .from("projects")
    .insert({ owner_id: a.user.id, name: "spoofed owner", status: "draft" })
    .select("id");
  check("user B cannot insert a project owned by user A", Boolean(bInsertError));

  // Anonymous (signed-out) client must not read it.
  const anon = createClient(url, anonKey);
  const { data: anonRead, error: anonError } = await anon
    .from("projects")
    .select("id")
    .eq("id", projectId);
  check(
    "anonymous client cannot read the project",
    Boolean(anonError) || (anonRead ?? []).length === 0,
  );

  // A can still read its own project, unchanged.
  const { data: aRead } = await a.client
    .from("projects")
    .select("name")
    .eq("id", projectId)
    .maybeSingle();
  check("user A still sees its own project unchanged", aRead?.name === "RLS check (safe to delete)");
} finally {
  const { error } = await a.client.from("projects").delete().eq("id", projectId);
  console.log(error ? `Cleanup failed: ${error.message}` : "Cleaned up test project");
  await a.client.auth.signOut();
  await b.client.auth.signOut();
}

console.log(failures === 0 ? "\nAll RLS checks passed." : `\n${failures} RLS check(s) FAILED.`);
process.exit(failures === 0 ? 0 : 1);

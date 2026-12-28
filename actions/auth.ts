"use server";

import { redirect } from "next/navigation";
import { createClientOrNull } from "@/lib/supabase/server";
import { siteUrl } from "@/lib/supabase/env";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  safeRedirectPath,
} from "@/lib/validations/auth";

export type ActionResult =
  | { ok: true; message?: string; needsVerification?: boolean }
  | { ok: false; error: string };

const NOT_CONNECTED =
  "Wovenly isn't connected to its database yet, so accounts can't be created in this preview. Setup steps are in docs/01-supabase-setup.md.";

export async function registerAction(
  input: unknown,
  next?: string,
): Promise<ActionResult> {
  const parsed = registerSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const supabase = await createClientOrNull();
  if (!supabase) return { ok: false, error: NOT_CONNECTED };
  const target = safeRedirectPath(next);
  const { data, error } = await supabase.auth.signUp({
    email: parsed.data.email,
    password: parsed.data.password,
    options: {
      data: { full_name: parsed.data.fullName },
      emailRedirectTo: `${siteUrl()}/auth/callback?flow=signup&next=${encodeURIComponent(target)}`,
    },
  });
  if (error) {
    // Generic message: never confirm whether an account exists.
    console.error("[wovenly] register:", error.message);
    return {
      ok: false,
      error: "We couldn't create your account. Check your details, or try signing in if you already have one.",
    };
  }
  if (data.user && data.user.identities?.length === 0) {
    // Existing account: respond exactly like a fresh signup so the
    // form cannot be used to enumerate registered emails.
    return {
      ok: true,
      needsVerification: true,
      message:
        "Check your email — we sent a verification link. Open it to confirm your account, then you'll land back here ready to sign in.",
    };
  }
  if (data.session) redirect(target);
  return {
    ok: true,
    needsVerification: true,
    message:
      "Check your email — we sent a verification link. Open it to confirm your account, then you'll land back here ready to sign in.",
  };
}

export async function loginAction(
  input: unknown,
  next?: string,
): Promise<ActionResult> {
  const parsed = loginSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const supabase = await createClientOrNull();
  if (!supabase) return { ok: false, error: NOT_CONNECTED };
  const { error } = await supabase.auth.signInWithPassword(parsed.data);
  if (error) {
    return {
      ok: false,
      error: error.message.toLowerCase().includes("email not confirmed")
        ? "Please verify your email first — check your inbox for the confirmation link."
        : "Invalid email or password.",
    };
  }
  redirect(safeRedirectPath(next));
}

export async function logoutAction() {
  const supabase = await createClientOrNull();
  if (supabase) await supabase.auth.signOut();
  redirect("/login");
}

export async function forgotPasswordAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = forgotPasswordSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const supabase = await createClientOrNull();
  if (!supabase) return { ok: false, error: NOT_CONNECTED };
  await supabase.auth.resetPasswordForEmail(parsed.data.email, {
    redirectTo: `${siteUrl()}/auth/callback?next=/reset-password`,
  });
  return {
    ok: true,
    message:
      "If an account exists for that email, a password reset link is on its way. Check your inbox.",
  };
}

export async function resetPasswordAction(
  input: unknown,
): Promise<ActionResult> {
  const parsed = resetPasswordSchema.safeParse(input);
  if (!parsed.success)
    return { ok: false, error: parsed.error.issues[0]?.message ?? "Invalid input" };
  const supabase = await createClientOrNull();
  if (!supabase) return { ok: false, error: NOT_CONNECTED };
  const { data } = await supabase.auth.getUser();
  if (!data.user)
    return {
      ok: false,
      error: "Your reset link has expired or was already used. Request a new one.",
    };
  const { error } = await supabase.auth.updateUser({
    password: parsed.data.password,
  });
  if (error) {
    console.error("[wovenly] reset password:", error.message);
    return { ok: false, error: "We couldn't update your password. Please try again." };
  }
  redirect("/dashboard?notice=password-updated");
}

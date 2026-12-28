import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";
import { isSupabaseConfigured } from "@/lib/supabase/env";

// Env-dependent (Supabase connection state): render per request.
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Reset your password" };

export default function ForgotPasswordPage() {
  return <AuthForm mode="forgot" configured={isSupabaseConfigured()} />;
}

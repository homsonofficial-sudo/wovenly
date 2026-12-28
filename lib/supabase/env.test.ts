import { describe, expect, it } from "vitest";
import { getSupabaseEnv, isSupabaseConfigured, siteUrl } from "./env";

describe("getSupabaseEnv", () => {
  it("returns null when vars are absent", () => {
    expect(getSupabaseEnv({})).toBeNull();
    expect(isSupabaseConfigured({})).toBe(false);
  });

  it("returns null when only one var is set", () => {
    expect(
      getSupabaseEnv({ NEXT_PUBLIC_SUPABASE_URL: "https://x.supabase.co" }),
    ).toBeNull();
    expect(getSupabaseEnv({ NEXT_PUBLIC_SUPABASE_ANON_KEY: "key" })).toBeNull();
  });

  it("returns null for placeholder or malformed values", () => {
    expect(
      getSupabaseEnv({
        NEXT_PUBLIC_SUPABASE_URL: "https://YOUR-PROJECT.supabase.co",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "key",
      }),
    ).toBeNull();
    expect(
      getSupabaseEnv({
        NEXT_PUBLIC_SUPABASE_URL: "not-a-url",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "key",
      }),
    ).toBeNull();
    expect(
      getSupabaseEnv({
        NEXT_PUBLIC_SUPABASE_URL: "  ",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: "key",
      }),
    ).toBeNull();
  });

  it("returns trimmed values when configured", () => {
    expect(
      getSupabaseEnv({
        NEXT_PUBLIC_SUPABASE_URL: " https://abc.supabase.co ",
        NEXT_PUBLIC_SUPABASE_ANON_KEY: " anon ",
      }),
    ).toEqual({ url: "https://abc.supabase.co", anonKey: "anon" });
  });
});

describe("siteUrl", () => {
  it("defaults to localhost and strips trailing slashes", () => {
    expect(siteUrl({})).toBe("http://localhost:3000");
    expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "https://wovenly.example/" })).toBe(
      "https://wovenly.example",
    );
  });
});

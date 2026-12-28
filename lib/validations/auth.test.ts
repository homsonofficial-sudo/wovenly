import { describe, expect, it } from "vitest";
import {
  forgotPasswordSchema,
  loginSchema,
  registerSchema,
  resetPasswordSchema,
  safeRedirectPath,
} from "./auth";

describe("registerSchema", () => {
  it("accepts valid input and normalises email", () => {
    const parsed = registerSchema.parse({
      fullName: " Homson ",
      email: "  USER@Example.COM ",
      password: "long-enough",
    });
    expect(parsed.fullName).toBe("Homson");
    expect(parsed.email).toBe("user@example.com");
  });

  it("rejects short passwords, bad emails and missing names", () => {
    expect(
      registerSchema.safeParse({
        fullName: "Homson",
        email: "a@b.com",
        password: "short",
      }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({
        fullName: "Homson",
        email: "not-an-email",
        password: "long-enough",
      }).success,
    ).toBe(false);
    expect(
      registerSchema.safeParse({
        fullName: "H",
        email: "a@b.com",
        password: "long-enough",
      }).success,
    ).toBe(false);
  });
});

describe("loginSchema", () => {
  it("requires an email and a non-empty password", () => {
    expect(
      loginSchema.safeParse({ email: "a@b.com", password: "x" }).success,
    ).toBe(true);
    expect(
      loginSchema.safeParse({ email: "a@b.com", password: "" }).success,
    ).toBe(false);
  });
});

describe("forgotPasswordSchema", () => {
  it("validates the email", () => {
    expect(forgotPasswordSchema.safeParse({ email: "a@b.com" }).success).toBe(
      true,
    );
    expect(forgotPasswordSchema.safeParse({ email: "nope" }).success).toBe(
      false,
    );
  });
});

describe("resetPasswordSchema", () => {
  it("requires matching passwords of 8+ characters", () => {
    expect(
      resetPasswordSchema.safeParse({
        password: "long-enough",
        confirmPassword: "long-enough",
      }).success,
    ).toBe(true);
    expect(
      resetPasswordSchema.safeParse({
        password: "long-enough",
        confirmPassword: "different-one",
      }).success,
    ).toBe(false);
    expect(
      resetPasswordSchema.safeParse({
        password: "short",
        confirmPassword: "short",
      }).success,
    ).toBe(false);
  });
});

describe("safeRedirectPath", () => {
  it("allows internal paths", () => {
    expect(safeRedirectPath("/dashboard")).toBe("/dashboard");
    expect(safeRedirectPath("/dashboard?prompt=hi")).toBe(
      "/dashboard?prompt=hi",
    );
  });

  it("blocks open redirects", () => {
    expect(safeRedirectPath("https://evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("//evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("/\\evil.example")).toBe("/dashboard");
    expect(safeRedirectPath(null)).toBe("/dashboard");
    expect(safeRedirectPath(undefined, "/login")).toBe("/login");
    expect(safeRedirectPath("")).toBe("/dashboard");
    expect(safeRedirectPath("/%2f%2fevil.example")).toBe("/dashboard");
    expect(safeRedirectPath("/\\evil.example")).toBe("/dashboard");
    expect(safeRedirectPath("/dashboard\nhttps://evil.example")).toBe(
      "/dashboard",
    );
  });
});

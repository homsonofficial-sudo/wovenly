import { describe, expect, it } from "vitest";
import { DASHBOARD_NAV, MOBILE_NAV, isNavActive } from "./nav";
import { monthStartIso, summarizeUsage, type UsageRow } from "./usage";

describe("dashboard nav active state", () => {
  it("dashboard is exact-match only", () => {
    expect(isNavActive("/dashboard", "/dashboard")).toBe(true);
    expect(isNavActive("/dashboard/websites", "/dashboard")).toBe(false);
    expect(isNavActive("/dashboard/projects/abc", "/dashboard")).toBe(false);
  });

  it("websites covers the list and individual project pages", () => {
    expect(isNavActive("/dashboard/websites", "/dashboard/websites")).toBe(true);
    expect(
      isNavActive("/dashboard/projects/abc", "/dashboard/websites"),
    ).toBe(true);
    expect(
      isNavActive("/dashboard/projects/new", "/dashboard/websites"),
    ).toBe(false);
  });

  it("new website and usage highlight only themselves", () => {
    expect(
      isNavActive("/dashboard/projects/new", "/dashboard/projects/new"),
    ).toBe(true);
    expect(isNavActive("/dashboard/usage", "/dashboard/usage")).toBe(true);
    expect(isNavActive("/dashboard/usage", "/dashboard/websites")).toBe(false);
  });

  it("every nav item points at a real distinct route", () => {
    const hrefs = DASHBOARD_NAV.map((i) => i.href);
    expect(new Set(hrefs).size).toBe(hrefs.length);
    expect(hrefs).toContain("/dashboard/websites");
    expect(MOBILE_NAV.map((i) => i.href)).toEqual([
      "/dashboard",
      "/dashboard/websites",
      "/dashboard/projects/new",
    ]);
  });
});

describe("usage summary", () => {
  const row = (partial: Partial<UsageRow>): UsageRow => ({
    kind: "plan",
    model: "gemini-3.8-flash",
    input_tokens: 100,
    output_tokens: 50,
    success: true,
    created_at: "2026-12-28T00:00:00.000Z",
    ...partial,
  });

  it("aggregates totals, kinds, tokens and models", () => {
    const summary = summarizeUsage([
      row({}),
      row({ kind: "generate", model: "recursive/flint-v1.1:free" }),
      row({ kind: "edit", success: false, input_tokens: null }),
      row({ kind: "unknown-kind", model: null, output_tokens: null }),
    ]);
    expect(summary.total).toBe(4);
    expect(summary.succeeded).toBe(3);
    expect(summary.failed).toBe(1);
    expect(summary.byKind).toEqual({
      plan: 1,
      generate: 1,
      edit: 1,
      repair: 0,
    });
    expect(summary.inputTokens).toBe(300);
    expect(summary.outputTokens).toBe(150);
    expect(summary.models[0]).toEqual({ model: "gemini-3.8-flash", calls: 2 });
  });

  it("handles no usage", () => {
    const summary = summarizeUsage([]);
    expect(summary.total).toBe(0);
    expect(summary.models).toEqual([]);
  });

  it("month start is the first of the month", () => {
    const start = new Date(monthStartIso(new Date(2026, 11, 28, 15, 0)));
    expect(start.getDate()).toBe(1);
    expect(start.getMonth()).toBe(11);
  });
});

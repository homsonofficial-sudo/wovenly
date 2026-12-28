import { describe, expect, it } from "vitest";
import {
  PER_USER_DAILY_AI_LIMIT,
  dailyLimitMessage,
  isOverDailyLimit,
  startOfUtcDay,
} from "./limits";

describe("per-user daily AI cap", () => {
  it("defaults to 6 calls per user per day", () => {
    expect(PER_USER_DAILY_AI_LIMIT).toBe(6);
  });

  it("allows calls under the limit and blocks at the limit", () => {
    expect(isOverDailyLimit(0)).toBe(false);
    expect(isOverDailyLimit(5)).toBe(false);
    expect(isOverDailyLimit(6)).toBe(true);
    expect(isOverDailyLimit(20)).toBe(true);
  });

  it("honours a custom limit", () => {
    expect(isOverDailyLimit(2, 3)).toBe(false);
    expect(isOverDailyLimit(3, 3)).toBe(true);
  });

  it("message is honest about the reset", () => {
    expect(dailyLimitMessage()).toContain("today's free generation limit");
    expect(dailyLimitMessage()).toContain("resets tomorrow");
  });

  it("startOfUtcDay zeroes the UTC time", () => {
    const start = startOfUtcDay(new Date("2026-12-28T13:45:30.000Z"));
    expect(start.toISOString()).toBe("2026-12-28T00:00:00.000Z");
  });
});

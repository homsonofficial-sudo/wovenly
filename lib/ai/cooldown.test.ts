import { describe, expect, it } from "vitest";
import { AI_COOLDOWN_MS, checkAiCooldown } from "./cooldown";

describe("checkAiCooldown", () => {
  it("allows the first call and blocks a rapid second call", () => {
    const store = new Map<string, number>();
    expect(checkAiCooldown("user-1", 1_000, store)).toBe(0);
    expect(checkAiCooldown("user-1", 1_500, store)).toBe(AI_COOLDOWN_MS - 500);
  });

  it("allows calls after the window and tracks users independently", () => {
    const store = new Map<string, number>();
    expect(checkAiCooldown("user-1", 0, store)).toBe(0);
    expect(checkAiCooldown("user-2", 100, store)).toBe(0);
    expect(checkAiCooldown("user-1", AI_COOLDOWN_MS, store)).toBe(0);
  });
});

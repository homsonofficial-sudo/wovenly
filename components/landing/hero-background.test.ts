import { describe, expect, it } from "vitest";
import {
  cappedPixelRatio,
  particleCountForWidth,
  threadCountForWidth,
} from "./hero-background-config";

describe("hero background sizing", () => {
  it("reduces thread and particle counts on small screens", () => {
    expect(threadCountForWidth(390)).toBeLessThan(threadCountForWidth(1440));
    expect(particleCountForWidth(390)).toBeLessThan(
      particleCountForWidth(1440),
    );
    expect(threadCountForWidth(800)).toBeGreaterThan(threadCountForWidth(390));
  });

  it("caps device pixel ratio at 1.5", () => {
    expect(cappedPixelRatio(3)).toBe(1.5);
    expect(cappedPixelRatio(1)).toBe(1);
    expect(cappedPixelRatio(0)).toBe(1);
    expect(cappedPixelRatio(Number.NaN)).toBe(1);
  });
});

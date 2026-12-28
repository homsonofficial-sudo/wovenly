/** Pure sizing helpers for the hero background (unit-tested). */

export function threadCountForWidth(width: number): number {
  if (width < 640) return 22;
  if (width < 1024) return 32;
  return 44;
}

export function particleCountForWidth(width: number): number {
  if (width < 640) return 140;
  if (width < 1024) return 240;
  return 380;
}

/** Cap DPR so retina screens don't quadruple fragment cost. */
export function cappedPixelRatio(devicePixelRatio: number): number {
  if (!Number.isFinite(devicePixelRatio) || devicePixelRatio <= 0) return 1;
  return Math.min(devicePixelRatio, 1.5);
}

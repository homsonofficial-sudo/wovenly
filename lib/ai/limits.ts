/**
 * Fair-use caps for the shared platform Gemini quota.
 *
 * All users share one platform API key: the primary model
 * (gemini-3.8-flash) allows roughly 20 requests/day in total, with a
 * Flash-Lite fallback of roughly 500/day. A per-user daily cap stops
 * one user from draining the shared quota before others get a turn.
 * Each plan, generation, and regeneration counts as one call
 * (recorded in usage_records).
 */
export const PER_USER_DAILY_AI_LIMIT = 6;

export function startOfUtcDay(now: Date = new Date()): Date {
  const start = new Date(now);
  start.setUTCHours(0, 0, 0, 0);
  return start;
}

export function isOverDailyLimit(
  callsToday: number,
  limit: number = PER_USER_DAILY_AI_LIMIT,
): boolean {
  return callsToday >= limit;
}

export function dailyLimitMessage(
  limit: number = PER_USER_DAILY_AI_LIMIT,
): string {
  return `You've reached today's free generation limit (${limit} AI calls). It resets tomorrow — your projects and generated files are saved.`;
}

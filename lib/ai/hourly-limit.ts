/**
 * Generous anti-script guard: max AI requests per user per rolling
 * hour, counted from usage_records. This is NOT a daily cap (owner
 * removed that); 60/hour is far above normal human use and only
 * stops a script draining shared free provider quota.
 */
export const HOURLY_AI_LIMIT = 60;

export function hourlyLimitExceeded(
  countLastHour: number,
  limit: number = HOURLY_AI_LIMIT,
): boolean {
  return countLastHour >= limit;
}

export function hourAgoIso(now: Date = new Date()): string {
  return new Date(now.getTime() - 60 * 60 * 1000).toISOString();
}

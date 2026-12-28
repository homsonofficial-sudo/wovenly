/**
 * Basic per-user AI cooldown (M7 security audit).
 *
 * There is deliberately no daily cap (owner's decision — provider
 * free-tier quotas are the limit), but a signed-in user could still
 * hammer the AI routes in a tight loop and burn the shared provider
 * quota for everyone. This in-memory cooldown allows one AI call per
 * user per window per server instance. It is a speed bump, not a
 * billing control: serverless instances don't share memory, so a
 * determined abuser can exceed it — real protection is provider
 * quotas plus, later, BYOK or a paid tier. Pure + injectable clock
 * so it is unit-testable.
 */
export const AI_COOLDOWN_MS = 2_500;

const lastCallAt = new Map<string, number>();

/** Returns ms to wait, or 0 when the call may proceed (and records it). */
export function checkAiCooldown(
  userId: string,
  now: number = Date.now(),
  store: Map<string, number> = lastCallAt,
): number {
  const last = store.get(userId);
  if (last !== undefined && now - last < AI_COOLDOWN_MS) {
    return AI_COOLDOWN_MS - (now - last);
  }
  store.set(userId, now);
  // Keep the map from growing without bound on a long-lived instance.
  if (store.size > 10_000) {
    for (const [key, at] of store) {
      if (now - at >= AI_COOLDOWN_MS) store.delete(key);
    }
  }
  return 0;
}

const requests = new Map<string, { count: number; resetsAt: number }>();
// Bounded the same way as BurstLimiter: a client-keyed map with no eviction is a leak the caller controls.
const MAX_KEYS = 10_000;
function sweep(now: number) {
  for (const [key, entry] of requests) if (entry.resetsAt <= now) requests.delete(key);
  if (requests.size >= MAX_KEYS) requests.clear();
}
export function checkAnalyticsRateLimit(key: string, limit = 30, windowMs = 60_000) {
  const now = Date.now(); const current = requests.get(key);
  if (!current && requests.size >= MAX_KEYS) sweep(now);
  if (!current || current.resetsAt <= now) { requests.set(key, { count: 1, resetsAt: now + windowMs }); return { allowed: true, retryAfterSeconds: 0 }; }
  if (current.count >= limit) return { allowed: false, retryAfterSeconds: Math.max(1, Math.ceil((current.resetsAt - now) / 1000)) };
  current.count += 1; return { allowed: true, retryAfterSeconds: 0 };
}

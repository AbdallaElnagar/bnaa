// In-memory fixed-window rate limiter (V-08). SERVER ONLY.
//
// Limitation: state lives in one server instance's memory, so on serverless
// (Vercel) each warm instance counts separately and limits reset on cold
// start. This still blunts single-source abuse loops (invite spam, checkout
// spam, export scraping, webhook floods) at zero cost/dependencies, but it is
// NOT a substitute for a shared store (Upstash/Redis) or platform/WAF limits
// before commercial launch — see DEPLOY.md §10. Keys must never contain
// secrets; use user/org ids or IPs only.

type Bucket = { count: number; resetAt: number };

const store: Map<string, Bucket> =
  ((globalThis as any).__benaaRateLimit ??= new Map<string, Bucket>());

const MAX_BUCKETS = 10_000;

export type RateLimitResult = { ok: boolean; retryAfterSec: number };

export function checkRateLimit(key: string, limit: number,
  windowMs: number): RateLimitResult {
  const now = Date.now();
  // Opportunistic cleanup so the map cannot grow without bound.
  if (store.size > MAX_BUCKETS) {
    for (const [k, b] of store) if (b.resetAt <= now) store.delete(k);
    // Evict oldest-inserted only; clearing all would reset every limit.
    while (store.size > MAX_BUCKETS) {
      const first = store.keys().next().value;
      if (first === undefined) break;
      store.delete(first);
    }
  }
  const bucket = store.get(key);
  if (!bucket || bucket.resetAt <= now) {
    store.set(key, { count: 1, resetAt: now + windowMs });
    return { ok: true, retryAfterSec: 0 };
  }
  bucket.count += 1;
  if (bucket.count > limit) {
    return { ok: false,
      retryAfterSec: Math.max(1, Math.ceil((bucket.resetAt - now) / 1000)) };
  }
  return { ok: true, retryAfterSec: 0 };
}

// Bilingual user-facing message for server actions.
export function rateLimitMessage(retryAfterSec: number): string {
  const mins = Math.max(1, Math.ceil(retryAfterSec / 60));
  return `طلبات كتير في وقت قصير، استنى حوالي ${mins} دقيقة وحاول تاني. `
    + `(Too many requests — please wait about ${mins} minute(s) and try again.)`;
}

// Best-effort client IP from proxy headers (Vercel sets x-forwarded-for).
// Only used as a rate-limit bucket key, never for authorization.
export function clientIp(request: Request): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim().slice(0, 64) || 'unknown';
  return request.headers.get('x-real-ip')?.slice(0, 64) || 'unknown';
}

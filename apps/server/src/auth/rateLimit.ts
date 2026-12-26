import type { MiddlewareHandler } from "hono";

export type RateLimitOptions = {
  windowMs: number;
  maxRequests: number;
  keyFn?: (ip: string) => string;
};

export function createRateLimiter(opts: RateLimitOptions): MiddlewareHandler {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  return async (c, next) => {
    const forwarded = c.req.header("x-forwarded-for");
    const ip = forwarded?.split(",")[0]?.trim() || c.req.header("x-real-ip") || "unknown";
    const key = opts.keyFn ? opts.keyFn(ip) : ip;
    const now = Date.now();

    const existing = buckets.get(key);
    if (!existing || existing.resetAt <= now) {
      buckets.set(key, { count: 1, resetAt: now + opts.windowMs });
      await next();
      return;
    }

    if (existing.count >= opts.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      c.header("Retry-After", String(retryAfterSec));
      return c.json(
        {
          error: {
            code: "RATE_LIMITED",
            message: "Too many requests. Please wait before requesting another eval token.",
            retryAfterSeconds: retryAfterSec,
          },
        },
        429,
      );
    }

    existing.count += 1;
    await next();
  };
}

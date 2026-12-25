// Per-IP rate limits for paid routes. Uses the shared server store when configured so the limit
// holds across Vercel instances; without it, keeps the local per-instance brake for development.
import { stateCommand, stateStore, type StateCtx } from "../ops/stateStore";
import type { RateLimitResult, RateLimiter } from "./rateLimit";

export type PaidRateLimitResult = RateLimitResult & { unavailable?: true };

const WINDOW_SCRIPT = `
local n = redis.call("INCR", KEYS[1])
if n == 1 then redis.call("EXPIRE", KEYS[1], ARGV[2]) end
if n > tonumber(ARGV[1]) then
  local ttl = redis.call("TTL", KEYS[1])
  if ttl < 1 then ttl = 1 end
  return {0, ttl}
end
return {1, 0}
`;

/** Checks one request against the shared bucket, or the local one when no shared store is set. */
export async function checkPaidRateLimit(
  local: RateLimiter,
  bucket: string,
  limit: number,
  windowMs: number,
  ctx: StateCtx = {},
): Promise<PaidRateLimitResult> {
  const store = stateStore(ctx.env ?? process.env);
  if (!store) return local.check(bucket);
  if (typeof bucket !== "string" || bucket.trim() === "") throw new Error("rateLimit: bucket must be non-empty");
  if (!Number.isInteger(limit) || limit < 1) throw new Error("rateLimit: limit must be a whole number >= 1");
  if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error("rateLimit: windowMs must be positive");
  const seconds = Math.max(1, Math.ceil(windowMs / 1000));
  try {
    const result = await stateCommand(
      store,
      ["EVAL", WINDOW_SCRIPT, 1, `sightwork:rate:${bucket}`, limit, seconds],
      ctx,
    );
    if (!Array.isArray(result) || result.length < 2) throw new Error("state store returned an invalid rate limit");
    const allowed = Number(result[0]) === 1;
    const retry = Math.max(0, Math.ceil(Number(result[1])));
    if (!Number.isFinite(retry)) throw new Error("state store returned an invalid retry time");
    return allowed ? { allowed: true, retryAfterSec: 0 } : { allowed: false, retryAfterSec: Math.max(1, retry) };
  } catch {
    // Never silently drop the brake. Paid routes turn this into a plain 503.
    return { allowed: false, retryAfterSec: 30, unavailable: true };
  }
}

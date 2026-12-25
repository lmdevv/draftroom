import type { IncomingMessage } from "node:http";

/** Configuration for a fixed-key sliding-window rate limiter. */
export interface SlidingWindowOptions {
  readonly windowMs: number;
  readonly maxRequests: number;
  readonly now?: () => number;
}

/** Result of checking or consuming quota in a sliding window. */
type RateLimitDecision =
  | { readonly allowed: true; readonly remaining: number }
  | { readonly allowed: false; readonly retryAfterMs: number };

/** Sliding-window rate limiter for brute-force auth protection and invitation throttling. */
export interface SlidingWindowLimiter {
  readonly check: (key: string, cost?: number) => RateLimitDecision;
  readonly consume: (key: string, cost?: number) => RateLimitDecision;
  readonly reset: (key?: string) => void;
}

/** Create an in-memory sliding-window rate limiter with bounded memory and injectable clock. */
export function createRateLimiter(options: SlidingWindowOptions): SlidingWindowLimiter {
  const windowMs = Math.max(100, options.windowMs);
  const maxRequests = Math.max(1, options.maxRequests);
  const now = options.now ?? (() => Date.now());
  const buckets = new Map<string, number[]>();

  function prune(key: string, currentMs: number): number[] {
    const existing = buckets.get(key);

    if (existing === undefined) return [];
    const cutoff = currentMs - windowMs;
    let firstValid = 0;

    while (firstValid < existing.length && (existing[firstValid] ?? 0) <= cutoff) {
      firstValid += 1;
    }

    if (firstValid === 0) return existing;

    if (firstValid >= existing.length) {
      buckets.delete(key);

      return [];
    }

    const trimmed = existing.slice(firstValid);
    buckets.set(key, trimmed);

    return trimmed;
  }

  function evaluate(
    entries: readonly number[],
    cost: number,
    currentMs: number,
  ): RateLimitDecision {
    if (entries.length + cost <= maxRequests) {
      return { allowed: true, remaining: maxRequests - entries.length - cost };
    }

    const oldest = entries[0] ?? currentMs;
    const retryAfterMs = Math.max(1, oldest + windowMs - currentMs);

    return { allowed: false, retryAfterMs };
  }

  return {
    check: (key, cost = 1) => {
      const currentMs = now();
      const entries = prune(key, currentMs);

      return evaluate(entries, Math.max(1, cost), currentMs);
    },
    consume: (key, cost = 1) => {
      const safeCost = Math.max(1, cost);
      const currentMs = now();
      const entries = prune(key, currentMs);
      const decision = evaluate(entries, safeCost, currentMs);

      if (!decision.allowed) return decision;

      const updated = entries.length === 0 ? [] : entries;

      for (let i = 0; i < safeCost; i += 1) updated.push(currentMs);
      buckets.set(key, updated);

      return decision;
    },
    reset: (key) => {
      if (key === undefined) buckets.clear();
      else buckets.delete(key);
    },
  };
}

/**
 * Address used to count one client's failed attempts. Behind a trusted proxy this is the last
 * `X-Forwarded-For` entry, which the proxy added itself. Earlier entries come from the client.
 */
export function clientAddress(req: IncomingMessage, trustProxy: boolean): string {
  if (trustProxy) {
    const header = req.headers["x-forwarded-for"];
    const raw = Array.isArray(header) ? header.join(",") : header;
    const last = raw?.split(",").at(-1)?.trim();

    if (last !== undefined && last.length > 0) return last;
  }

  return req.socket.remoteAddress ?? "unknown";
}

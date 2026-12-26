import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server';

const MAX_STORE_ENTRIES = 10_000;
const CLEANUP_INTERVAL_MS = 10 * 60 * 1000;
const CLEANUP_RETENTION_MS = 5 * 60 * 1000;

/**
 * Advanced Rate Limiter with Sliding Window and bounded memory storage.
 */

interface RateLimitEntry {
  count: number;
  resetAt: number;
  attempts: number[]; // Timestamp array untuk sliding window
}

class RateLimiter {
  private store = new Map<string, RateLimitEntry>();
  private cleanupInterval: NodeJS.Timeout | null = null;

  constructor() {
    this.cleanupInterval = setInterval(() => {
      this.cleanup();
    }, CLEANUP_INTERVAL_MS);
    this.cleanupInterval.unref?.();
  }

  /**
   * Check if a key is rate limited using sliding window algorithm
   * @param key - Unique identifier (e.g., username:ip)
   * @param limit - Maximum attempts allowed
   * @param windowMs - Time window in milliseconds
   * @returns true if rate limited, false otherwise
   */
  isRateLimited(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now();
    let entry = this.store.get(key);

    if (!entry) {
      if (this.store.size >= MAX_STORE_ENTRIES) {
        this.cleanup();
      }
      while (this.store.size >= MAX_STORE_ENTRIES) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey === undefined) break;
        this.store.delete(oldestKey);
      }
      entry = { count: 0, resetAt: now + windowMs, attempts: [] };
      this.store.set(key, entry);
    }

    entry.attempts = entry.attempts.filter(timestamp => now - timestamp < windowMs);
    entry.resetAt = now + windowMs;

    if (entry.attempts.length >= limit) {
      return true;
    }

    entry.attempts.push(now);
    entry.count = entry.attempts.length;

    return false;
  }

  /**
   * Get remaining attempts for a key
   */
  getRemainingAttempts(key: string, limit: number, windowMs: number): number {
    const now = Date.now();
    const entry = this.store.get(key);

    if (!entry) {
      return limit;
    }

    const validAttempts = entry.attempts.filter(timestamp => now - timestamp < windowMs);
    return Math.max(0, limit - validAttempts.length);
  }

  /**
   * Reset rate limit for a key (e.g., after successful login)
   */
  reset(key: string): void {
    this.store.delete(key);
  }

  /**
   * Cleanup expired entries
   */
  private cleanup(): void {
    const now = Date.now();
    for (const [key, entry] of this.store.entries()) {
      entry.attempts = entry.attempts.filter(t => t > now - CLEANUP_RETENTION_MS);
      if (entry.resetAt < now && entry.attempts.length === 0) {
        this.store.delete(key);
      }
    }
  }

  /**
   * Get time until reset in seconds
   */
  getTimeUntilReset(key: string, windowMs: number): number {
    const entry = this.store.get(key);
    if (!entry || entry.attempts.length === 0) {
      return 0;
    }

    const now = Date.now();
    const oldestAttempt = entry.attempts[0];
    const resetTime = oldestAttempt + windowMs;

    return Math.max(0, Math.ceil((resetTime - now) / 1000));
  }

  /**
   * Destroy the rate limiter and cleanup
   */
  destroy(): void {
    if (this.cleanupInterval) {
      clearInterval(this.cleanupInterval);
      this.cleanupInterval = null;
    }
    this.store.clear();
  }
}

export const rateLimiter = new RateLimiter();

/**
 * Rate limit configurations
 */
export const RATE_LIMITS = {
  LOGIN: { limit: 5, windowMs: 5 * 60 * 1000 }, // 5 attempts per 5 minutes
  API_GENERAL: { limit: 100, windowMs: 60 * 1000 }, // 100 requests per minute
  API_WRITE: { limit: 30, windowMs: 60 * 1000 }, // 30 writes per minute
  AI_COMMAND: { limit: 20, windowMs: 60 * 1000 }, // 20 AI prompts per minute
  WEBHOOK: { limit: 50, windowMs: 60 * 1000 }, // 50 webhooks per minute
} as const;

/**
 * Derives a stable, spoof-resistant rate-limit actor key.
 * Trusts proxy IP headers only when `TRUST_PROXY_HEADERS=true`; otherwise isolates LAN terminals by client fingerprint.
 *
 * @param req - Incoming HTTP request.
 * @returns Actor bucket key (`user:<id>`, `ip:<addr>`, or `client:<hash>`).
 * @example
 * const actor = getRateLimitActor(req);
 */
export function getRateLimitActor(req: Request): string {
  const userId = req.headers.get('x-user-id')?.trim();
  if (userId) {
    return `user:${userId}`;
  }

  if (process.env.TRUST_CLOUDFLARE_HEADERS === 'true') {
    const cfConnectingIp = req.headers.get('cf-connecting-ip')?.trim();
    if (cfConnectingIp) {
      return `ip:${cfConnectingIp}`;
    }
  }

  if (process.env.TRUST_PROXY_HEADERS === 'true') {
    const realIp = req.headers.get('x-real-ip')?.trim();
    const forwardedFor = req.headers.get('x-forwarded-for');
    const ip = realIp || forwardedFor?.split(',')[0]?.trim();
    if (ip) {
      return `ip:${ip}`;
    }
  }

  const fingerprintSeed = `${req.headers.get('user-agent') || 'ua'}|${req.headers.get('accept-language') || 'lang'}`;
  const hash = createHash('sha256').update(fingerprintSeed).digest('hex').slice(0, 12);
  return `client:${hash}`;
}

export function enforceRateLimit(
  req: Request,
  bucket: keyof typeof RATE_LIMITS,
  scope: string
) {
  const actor = getRateLimitActor(req);
  const { limit, windowMs } = RATE_LIMITS[bucket];
  const key = `${scope}:${actor}`;

  if (!rateLimiter.isRateLimited(key, limit, windowMs)) {
    return null;
  }

  const retryAfter = rateLimiter.getTimeUntilReset(key, windowMs);
  return NextResponse.json(
    {
      error: {
        code: 'rate_limited',
        message: `Terlalu banyak permintaan. Coba lagi dalam ${retryAfter} detik.`,
      },
    },
    {
      status: 429,
      headers: {
        'Retry-After': retryAfter.toString(),
      },
    }
  );
}

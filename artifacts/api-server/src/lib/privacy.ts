import crypto from "node:crypto";
import type { Request } from "express";

/**
 * Privacy & Anonymization Engine for Synquify.
 *
 * Guarantees:
 * 1. Location fuzzing / grid snapping:
 *    All submitted latitude & longitude coordinates are snapped to 3 decimal places
 *    (0.001° ≈ 111 m latitude, ~108 m longitude at Coimbatore's 11°N latitude, so
 *    any point is at most ~55–78 m from its grid node). Exact home or standing
 *    positions are discarded before any database write or broadcast.
 *
 * 2. Ephemeral HMAC-SHA256 rate limiting without storing raw IPs:
 *    To prevent spam without persisting IP addresses, cookies, or tracking IDs,
 *    each request IP is hashed strictly in memory using HMAC-SHA256 with a
 *    cryptographically random daily salt that rotates every UTC midnight.
 *    When the UTC day changes, the old salt and all rate-limit buckets are wiped
 *    from memory — making cross-day correlation impossible.
 */

const COORDINATE_PRECISION_FACTOR = 1000; // 3 decimal places (~50-100m grid)

/**
 * Snaps a coordinate to a ~50-100 meter grid (3 decimal places).
 * Always run before saving to PostgreSQL or returning to clients.
 */
export function fuzzCoordinate(coord: number): number {
  return Math.round(coord * COORDINATE_PRECISION_FACTOR) / COORDINATE_PRECISION_FACTOR;
}

/**
 * Snaps both latitude and longitude to the ~50-100m privacy grid.
 */
export function fuzzCoordinates(lat: number, lng: number): { lat: number; lng: number } {
  return {
    lat: fuzzCoordinate(lat),
    lng: fuzzCoordinate(lng),
  };
}

interface RateLimitBucket {
  timestamps: number[];
}

interface DailyRateLimiterState {
  utcDay: string;
  dailySalt: Buffer;
  checkinBuckets: Map<string, RateLimitBucket>;
  flagBuckets: Map<string, RateLimitBucket>;
  apiBuckets: Map<string, RateLimitBucket>;
  /** Tracks `(ephemeralHash:checkinId)` purely in memory for today to prevent duplicate flags */
  flaggedPairs: Set<string>;
  /** Tracks `(ephemeralHash:cityId)` purely in memory for today to prevent duplicate pledges */
  pledgedPairs: Set<string>;
}

function getCurrentUtcDay(): string {
  return new Date().toISOString().slice(0, 10);
}

let limiterState: DailyRateLimiterState = createFreshDailyState();

function createFreshDailyState(): DailyRateLimiterState {
  return {
    utcDay: getCurrentUtcDay(),
    // Random 32-byte secret salt generated purely in memory; never logged or persisted
    dailySalt: crypto.randomBytes(32),
    checkinBuckets: new Map(),
    flagBuckets: new Map(),
    apiBuckets: new Map(),
    flaggedPairs: new Set(),
    pledgedPairs: new Set(),
  };
}

/**
 * Ensures the daily salt rotates automatically at UTC midnight and wipes
 * all previous-day ephemeral hashes from memory.
 */
function ensureFreshDailyState(): DailyRateLimiterState {
  const today = getCurrentUtcDay();
  if (limiterState.utcDay !== today) {
    limiterState = createFreshDailyState();
  }
  return limiterState;
}

/**
 * Computes a daily-rotating ephemeral HMAC-SHA256 hash of the client IP.
 * Raw IP addresses are never stored, returned, or written to the database.
 */
function computeEphemeralIpHash(req: Request): string {
  const state = ensureFreshDailyState();
  // Rely strictly on Express's `trust proxy: 1` resolved req.ip so callers cannot
  // bypass rate limits by spoofing arbitrary leftmost X-Forwarded-For headers.
  const rawIp = req.ip || req.socket.remoteAddress || "unknown";

  return crypto
    .createHmac("sha256", state.dailySalt)
    .update(rawIp)
    .digest("hex");
}

function checkSlidingWindow(
  buckets: Map<string, RateLimitBucket>,
  key: string,
  maxRequests: number,
  windowMs: number,
): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - windowMs;
  const bucket = buckets.get(key) ?? { timestamps: [] };

  // Drop expired timestamps from the sliding window
  bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);

  if (bucket.timestamps.length >= maxRequests) {
    const oldest = bucket.timestamps[0] ?? now;
    const retryAfterSeconds = Math.max(1, Math.ceil((oldest + windowMs - now) / 1000));
    buckets.set(key, bucket);
    return { allowed: false, retryAfterSeconds };
  }

  bucket.timestamps.push(now);
  buckets.set(key, bucket);

  // Guard against unbounded memory growth under heavy traffic
  if (buckets.size > 10_000) {
    const firstKey = buckets.keys().next().value;
    if (firstKey) buckets.delete(firstKey);
  }

  return { allowed: true, retryAfterSeconds: 0 };
}

/**
 * Per-visitor request limits for the live endpoints. Trip planning and bus
 * journeys are the most expensive, so they get a lower limit. The limits are
 * generous because many mobile users can share one IP address.
 */
export function checkApiRateLimit(
  req: Request,
  expensive: boolean,
): { allowed: boolean; retryAfterSeconds: number } {
  const state = ensureFreshDailyState();
  const key = `${expensive ? "x" : "a"}:${computeEphemeralIpHash(req)}`;
  return checkSlidingWindow(state.apiBuckets, key, expensive ? 60 : 600, 60_000);
}

/**
 * Rate-limits anonymous check-in submissions: max 6 check-ins per 10 minutes
 * per ephemeral daily IP hash.
 */
export function checkCheckinRateLimit(req: Request): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const state = ensureFreshDailyState();
  const hash = computeEphemeralIpHash(req);
  return checkSlidingWindow(state.checkinBuckets, hash, 6, 10 * 60 * 1000);
}

/**
 * Rate-limits community "Outdated" flags:
 * - Max 12 flags per 10 minutes per ephemeral daily IP hash
 * - Max 1 flag per check-in ID per ephemeral daily IP hash (prevents single-user takedowns)
 */
export function checkFlagRateLimit(
  req: Request,
  checkinId: number,
): { allowed: boolean; duplicate: boolean; retryAfterSeconds: number } {
  const state = ensureFreshDailyState();
  const hash = computeEphemeralIpHash(req);
  const pairKey = `${hash}:${checkinId}`;

  if (state.flaggedPairs.has(pairKey)) {
    return { allowed: false, duplicate: true, retryAfterSeconds: 0 };
  }

  const windowResult = checkSlidingWindow(state.flagBuckets, hash, 12, 10 * 60 * 1000);
  if (!windowResult.allowed) {
    return {
      allowed: false,
      duplicate: false,
      retryAfterSeconds: windowResult.retryAfterSeconds,
    };
  }

  state.flaggedPairs.add(pairKey);
  if (state.flaggedPairs.size > 20_000) {
    state.flaggedPairs.clear();
  }

  return { allowed: true, duplicate: false, retryAfterSeconds: 0 };
}

/**
 * Rate-limits anonymous new-city pledges: 1 pledge per city per ephemeral daily IP hash.
 */
export function checkPledgeRateLimit(
  req: Request,
  cityId: string,
): { allowed: boolean; duplicate: boolean } {
  const state = ensureFreshDailyState();
  const hash = computeEphemeralIpHash(req);
  const pairKey = `${hash}:${cityId}`;

  if (state.pledgedPairs.has(pairKey)) {
    return { allowed: false, duplicate: true };
  }

  state.pledgedPairs.add(pairKey);
  if (state.pledgedPairs.size > 20_000) {
    state.pledgedPairs.clear();
  }

  return { allowed: true, duplicate: false };
}

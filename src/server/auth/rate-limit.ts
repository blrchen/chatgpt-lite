import type { NextRequest } from 'next/server'

if (typeof window !== 'undefined') {
  throw new Error('src/server/auth/rate-limit.ts must only run on the server')
}

interface RateBucket {
  failures: number
  resetAt: number
}

const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_IP_FAILURES = 5
const MAX_GLOBAL_FAILURES = 10
const GLOBAL_KEY = '__global__'

const globalForRateLimit = globalThis as typeof globalThis & {
  __n8nLoginRateBuckets?: Map<string, RateBucket>
}

function getBuckets(): Map<string, RateBucket> {
  if (!globalForRateLimit.__n8nLoginRateBuckets) {
    globalForRateLimit.__n8nLoginRateBuckets = new Map<string, RateBucket>()
  }
  return globalForRateLimit.__n8nLoginRateBuckets
}

function pruneExpired(buckets: Map<string, RateBucket>, now: number): void {
  if (buckets.size < 256) return
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key)
    }
  }
}

function getActiveBucket(
  buckets: Map<string, RateBucket>,
  key: string,
  now: number
): RateBucket | undefined {
  const existing = buckets.get(key)
  if (!existing) return undefined
  if (existing.resetAt <= now) {
    buckets.delete(key)
    return undefined
  }
  return existing
}

function incrementBucket(buckets: Map<string, RateBucket>, key: string, now: number): void {
  const active = getActiveBucket(buckets, key, now)
  if (!active) {
    buckets.set(key, { failures: 1, resetAt: now + WINDOW_MS })
    return
  }
  active.failures += 1
}

export function extractClientRateKey(req: NextRequest): string {
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return `ip:${realIp}`

  const forwardedFor = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
  if (forwardedFor) return `ip:${forwardedFor}`

  return 'ip:direct'
}

export function checkLoginRateLimit(
  key: string
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const now = Date.now()
  const buckets = getBuckets()
  pruneExpired(buckets, now)

  const ipBucket = getActiveBucket(buckets, key, now)
  const globalBucket = getActiveBucket(buckets, GLOBAL_KEY, now)

  const ipBlocked = ipBucket !== undefined && ipBucket.failures >= MAX_PER_IP_FAILURES
  const globalBlocked = globalBucket !== undefined && globalBucket.failures >= MAX_GLOBAL_FAILURES

  if (!ipBlocked && !globalBlocked) {
    return { allowed: true }
  }

  const resetAt = Math.max(ipBlocked ? ipBucket.resetAt : 0, globalBlocked ? globalBucket.resetAt : 0)
  const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000))
  return { allowed: false, retryAfterSeconds }
}

export function recordLoginFailure(key: string): void {
  const now = Date.now()
  const buckets = getBuckets()
  incrementBucket(buckets, key, now)
  incrementBucket(buckets, GLOBAL_KEY, now)
}

export function resetLoginRateLimit(key: string): void {
  const buckets = getBuckets()
  buckets.delete(key)
  buckets.delete(GLOBAL_KEY)
}

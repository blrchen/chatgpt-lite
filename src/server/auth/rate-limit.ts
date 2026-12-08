import type { NextRequest } from 'next/server'
import { withTransaction } from '@/server/db/sqlite'

if (typeof window !== 'undefined') {
  throw new Error('src/server/auth/rate-limit.ts must only run on the server')
}

const WINDOW_MS = 15 * 60 * 1000
const MAX_PER_IP_FAILURES = 5
const MAX_STORED_BUCKETS = 5000
const IP_CHAR_PATTERN = /^[0-9a-f:.]{1,64}$/

function normalizeClientIp(raw: string | undefined): string | null {
  if (!raw) return null
  let value = raw.trim().toLowerCase()
  if (!value) return null

  if (value.startsWith('[')) {
    const closingBracket = value.indexOf(']')
    if (closingBracket <= 1) return null
    const afterBracket = value.slice(closingBracket + 1)
    if (afterBracket && !/^:\d{1,5}$/.test(afterBracket)) {
      return null
    }
    value = value.slice(1, closingBracket)
  } else {
    const firstColon = value.indexOf(':')
    const lastColon = value.lastIndexOf(':')
    if (firstColon !== -1 && firstColon === lastColon) {
      // Single colon indicates IPv4:port; keep IPv6 addresses with multiple colons intact.
      const portPart = value.slice(firstColon + 1)
      if (!/^\d{1,5}$/.test(portPart)) return null
      value = value.slice(0, firstColon)
    }
  }

  if (!IP_CHAR_PATTERN.test(value)) {
    return null
  }
  return value
}

export function extractClientRateKey(req: NextRequest): string {
  const realIp = normalizeClientIp(req.headers.get('x-real-ip') ?? undefined)
  if (realIp) {
    return `ip:${realIp}`
  }

  const forwardedHeader = req.headers.get('x-forwarded-for')
  if (forwardedHeader) {
    const hops = forwardedHeader
      .split(',')
      .map((part) => part.trim())
      .filter((part) => part.length > 0)

    for (let i = hops.length - 1; i >= 0; i -= 1) {
      const normalized = normalizeClientIp(hops[i])
      if (normalized) {
        return `ip:${normalized}`
      }
    }
  }

  return 'ip:direct'
}

export function checkLoginRateLimit(
  key: string
): { allowed: true } | { allowed: false; retryAfterSeconds: number } {
  const now = Date.now()

  return withTransaction((db) => {
    const row = db
      .prepare('SELECT failures, reset_at FROM login_rate_limits WHERE rate_key = ?')
      .get(key) as { failures?: unknown; reset_at?: unknown } | undefined

    if (!row) {
      return { allowed: true }
    }

    const failures = Number(row.failures ?? 0)
    const resetAt = Number(row.reset_at ?? 0)

    if (!Number.isFinite(resetAt) || resetAt <= now) {
      db.prepare('DELETE FROM login_rate_limits WHERE rate_key = ?').run(key)
      return { allowed: true }
    }

    if (failures >= MAX_PER_IP_FAILURES) {
      const retryAfterSeconds = Math.max(1, Math.ceil((resetAt - now) / 1000))
      return { allowed: false, retryAfterSeconds }
    }

    return { allowed: true }
  })
}

export function recordLoginFailure(key: string): void {
  const now = Date.now()

  withTransaction((db) => {
    db.prepare('DELETE FROM login_rate_limits WHERE reset_at <= ?').run(now)

    const existing = db
      .prepare('SELECT reset_at FROM login_rate_limits WHERE rate_key = ?')
      .get(key) as { reset_at?: unknown } | undefined

    const existingResetAt = existing ? Number(existing.reset_at ?? 0) : 0
    if (!existing || !Number.isFinite(existingResetAt) || existingResetAt <= now) {
      db.prepare(
        `INSERT OR REPLACE INTO login_rate_limits (rate_key, failures, reset_at, updated_at)
         VALUES (?, 1, ?, ?)`
      ).run(key, now + WINDOW_MS, now)
    } else {
      db.prepare(
        `UPDATE login_rate_limits
         SET failures = failures + 1, updated_at = ?
         WHERE rate_key = ?`
      ).run(now, key)
    }

    const countRow = db.prepare('SELECT COUNT(*) AS count FROM login_rate_limits').get() as
      | { count?: unknown }
      | undefined
    const totalCount = Number(countRow?.count ?? 0)
    if (totalCount > MAX_STORED_BUCKETS) {
      const overflow = totalCount - MAX_STORED_BUCKETS
      db.prepare(
        `DELETE FROM login_rate_limits
         WHERE rate_key IN (
           SELECT rate_key FROM login_rate_limits
           WHERE rate_key != ?
           ORDER BY updated_at ASC
           LIMIT ?
         )`
      ).run(key, overflow)
    }
  })
}

export function resetLoginRateLimit(key: string): void {
  withTransaction((db) => {
    db.prepare('DELETE FROM login_rate_limits WHERE rate_key = ?').run(key)
  })
}

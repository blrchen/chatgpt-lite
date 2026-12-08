import fs from 'node:fs'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'

import { initSchema } from './schema'

if (typeof window !== 'undefined') {
  throw new Error('src/server/db/sqlite.ts must only run on the server')
}

const DEFAULT_SQLITE_PATH = './data/chat.sqlite'

const globalForSqlite = globalThis as typeof globalThis & {
  __n8nChatSqliteDb?: DatabaseSync
  __n8nChatSqlitePath?: string
}

export function getSqlitePath(): string {
  const configured = process.env.SQLITE_PATH?.trim()
  return configured && configured.length > 0 ? configured : DEFAULT_SQLITE_PATH
}

function openDatabase(dbPath: string): DatabaseSync {
  if (dbPath !== ':memory:') {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true })
  }

  const db = new DatabaseSync(dbPath)
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    PRAGMA busy_timeout = 5000;
  `)
  initSchema(db)
  return db
}

export function getDb(): DatabaseSync {
  const dbPath = getSqlitePath()

  if (globalForSqlite.__n8nChatSqliteDb && globalForSqlite.__n8nChatSqlitePath === dbPath) {
    return globalForSqlite.__n8nChatSqliteDb
  }

  if (globalForSqlite.__n8nChatSqliteDb) {
    try {
      globalForSqlite.__n8nChatSqliteDb.close()
    } catch {
      // Ignore close failure when re-opening under a changed path.
    }
  }

  const db = openDatabase(dbPath)
  globalForSqlite.__n8nChatSqliteDb = db
  globalForSqlite.__n8nChatSqlitePath = dbPath
  return db
}

export function withTransaction<T>(fn: (db: DatabaseSync) => T): T {
  const db = getDb()
  db.exec('BEGIN IMMEDIATE')
  try {
    const result = fn(db)
    db.exec('COMMIT')
    return result
  } catch (error) {
    try {
      db.exec('ROLLBACK')
    } catch {
      // Ignore rollback error if transaction already ended.
    }
    throw error
  }
}

export function checkDbHealth(): boolean {
  try {
    const db = getDb()
    const row = db.prepare('SELECT 1 AS ok').get()
    return Number(row?.ok) === 1
  } catch {
    return false
  }
}

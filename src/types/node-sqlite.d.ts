declare module 'node:sqlite' {
  export type SQLInputValue = null | number | bigint | string | NodeJS.ArrayBufferView
  export type SQLOutputValue = null | number | bigint | string | Uint8Array

  export interface RunResult {
    changes: number | bigint
    lastInsertRowid: number | bigint
  }

  export interface StatementSync {
    all(...namedOrPositionalParameters: SQLInputValue[]): Record<string, SQLOutputValue>[]
    get(...namedOrPositionalParameters: SQLInputValue[]): Record<string, SQLOutputValue> | undefined
    run(...namedOrPositionalParameters: SQLInputValue[]): RunResult
  }

  export interface DatabaseSyncOptions {
    open?: boolean
    readOnly?: boolean
    enableForeignKeyConstraints?: boolean
    enableDoubleQuotedStringLiterals?: boolean
  }

  export class DatabaseSync {
    constructor(location: string, options?: DatabaseSyncOptions)
    close(): void
    exec(sql: string): void
    prepare(sql: string): StatementSync
  }
}

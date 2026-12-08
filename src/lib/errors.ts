export type ErrorCode =
  // Server-side (API routes)
  | 'invalid_json'
  | 'invalid_request'
  | 'invalid_persona'
  | 'invalid_file'
  | 'file_too_large'
  | 'unauthorized'
  | 'forbidden_origin'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'auth_not_configured'
  | 'n8n_not_configured'
  | 'attachments_not_supported'
  | 'request_in_progress'
  | 'outcome_unknown_retry_blocked'
  | 'upstream_in_progress'
  | 'session_changed'
  | 'upstream_timeout'
  | 'upstream_error'
  | 'upstream_invalid_response'
  | 'request_aborted'
  | 'parse_error'
  | 'internal_error'
  // Client-side (storage / hydration)
  | 'storage_error'
  | 'corrupt_data'

export type ErrorSurface = 'api' | 'cache' | 'store' | 'stream'

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  invalid_json: 400,
  invalid_request: 400,
  invalid_persona: 400,
  invalid_file: 400,
  attachments_not_supported: 400,
  unauthorized: 401,
  forbidden_origin: 403,
  not_found: 404,
  conflict: 409,
  request_in_progress: 409,
  outcome_unknown_retry_blocked: 409,
  upstream_in_progress: 409,
  session_changed: 409,
  file_too_large: 413,
  rate_limited: 429,
  request_aborted: 499,
  parse_error: 500,
  internal_error: 500,
  storage_error: 500,
  corrupt_data: 500,
  upstream_error: 502,
  upstream_invalid_response: 502,
  auth_not_configured: 503,
  n8n_not_configured: 503,
  upstream_timeout: 504
}

export class AppError extends Error {
  readonly code: ErrorCode
  readonly statusCode: number
  readonly surface?: ErrorSurface

  constructor(code: ErrorCode, message: string, surface?: ErrorSurface) {
    super(message)
    this.name = 'AppError'
    this.code = code
    this.statusCode = STATUS_BY_CODE[code]
    this.surface = surface
  }

  toResponse(): Response {
    return Response.json({ code: this.code, message: this.message }, { status: this.statusCode })
  }

  static from(code: ErrorCode, error: unknown, fallbackMessage: string): AppError {
    const message = error instanceof Error ? error.message : fallbackMessage
    return new AppError(code, message)
  }

  /** Log a non-fatal error with structured context. Does not throw. */
  static warn(surface: ErrorSurface, code: ErrorCode, message: string, cause?: unknown): void {
    if (cause !== undefined) {
      console.warn(`[${surface}:${code}] ${message}`, cause)
    } else {
      console.warn(`[${surface}:${code}] ${message}`)
    }
  }
}

// Unified error types for the USR IoT server.

export class UsrError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
    this.name = 'UsrError'
  }
}

export class AuthError extends UsrError {
  constructor(message) {
    super('AUTH_ERROR', message)
  }
}

export class RateLimitError extends UsrError {
  constructor(message, retryAfterMs = 0) {
    super('RATE_LIMITED', message)
    this.retryAfterMs = retryAfterMs
  }
}

export class UpstreamError extends UsrError {
  constructor(httpStatus, message) {
    super('UPSTREAM_ERROR', message)
    this.httpStatus = httpStatus
  }
}

export class NetworkTimeoutError extends UsrError {
  constructor(message) {
    super('NETWORK_TIMEOUT', message)
  }
}

export class CredentialsMissingError extends UsrError {
  constructor() {
    super(
      'CREDENTIALS_MISSING',
      'USR_APP_KEY / USR_APP_SECRET not found. Set them in the plugin env block or in credentials.json.',
    )
  }
}

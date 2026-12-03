/**
 * HTTP wrapper for the USR IoT API.
 *
 * Adds a request timeout, maps the API's `status` field to typed errors, and
 * keeps tokens out of log output.
 */

import {
  AuthError,
  NetworkTimeoutError,
  RateLimitError,
  UpstreamError,
} from './errors.mjs'

const FETCH_TIMEOUT_MS = 15_000

/**
 * POST JSON and return the parsed body.
 *
 * @param {string} url
 * @param {import('./auth.mjs').UsrAuth} auth
 * @param {Record<string, unknown>} body
 * @param {{timeoutMs?: number}} [opts]
 * @returns {Promise<{status: number, body: any, latencyMs: number}>}
 */
export async function postJson(url, auth, body, opts = {}) {
  const startedAt = Date.now()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? FETCH_TIMEOUT_MS)

  try {
    await auth.getAuthToken()

    const res = await fetch(url, {
      method: 'POST',
      headers: auth.authHeaders(),
      body: JSON.stringify(body),
      signal: controller.signal,
    })

    const json = await res.json()
    const latencyMs = Date.now() - startedAt

    if (res.status === 429) {
      throw new RateLimitError(`Rate limited (HTTP 429) url=${url}`)
    }
    if (res.status >= 500) {
      throw new UpstreamError(res.status, `Upstream HTTP ${res.status} url=${url}`)
    }

    // USR semantics: status 0 means success, anything else is an error.
    if (json.status !== 0) {
      const message = `usr-api status=${json.status} info=${String(json.info ?? '').slice(0, 200)} url=${url}`

      // 1764: developer account verification failed. 1526: token acquisition failed.
      if (json.status === 1764 || json.status === 1526) {
        throw new AuthError(message)
      }
      // 5144: request too frequent (getAuthToken is limited to 3/min).
      if (json.status === 5144) {
        throw new RateLimitError(message, 60_000)
      }
      // 1902: the account has no 二次开发 permission.
      if (json.status === 1902) {
        throw new AuthError(
          `${message} — the account may not have 二次开发 enabled.`,
        )
      }
      throw new UpstreamError(json.status, message)
    }

    return { status: res.status, body: json, latencyMs }
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw new NetworkTimeoutError(
        `Request timed out after ${opts.timeoutMs ?? FETCH_TIMEOUT_MS}ms url=${url}`,
      )
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** Mask a token for logging: keep a short prefix, hide the rest. */
export function maskToken(token) {
  if (!token) return ''
  return token.length <= 12 ? `${token.slice(0, 4)}***` : `${token.slice(0, 12)}***`
}

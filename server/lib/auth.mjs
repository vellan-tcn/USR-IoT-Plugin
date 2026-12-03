/**
 * USR IoT authentication and endpoint discovery.
 *
 * Ported from the AC-Energy-Monitor `usr-iot-plugin` TypeScript source to
 * plain ESM so the bundle needs no build step and no dependencies.
 *
 * Official docs: cloud.usr.cn/document/1286 (getAuthToken),
 * doc/1483 (getHistoryServerAddress).
 */

import { Buffer } from 'node:buffer'

import { AuthError } from './errors.mjs'

export const API_BASE = 'https://openapi.mp.usr.cn/usrCloud/'

/**
 * Headers the official JS SDK sends. Reverse-engineered from that SDK — the
 * documented API omits them. End-to-end testing showed requests without
 * `u-source` / `sdk-version` come back with a non-zero `status`.
 */
export const SDK_HEADERS = {
  'Content-Type': 'application/json',
  'u-source': 'op-jssdk',
  'sdk-version': '2.2.1',
}

/** Tokens are valid for 2h; refresh at 90min. getAuthToken is limited to 3/min. */
const TOKEN_TTL_MS = 90 * 60 * 1000

/** The history scheduler address is cached for 2h, as the docs recommend. */
const HISTORY_ADDR_TTL_MS = 2 * 60 * 60 * 1000

export class UsrAuth {
  #appKey
  #appSecret
  #token = null
  #tokenAt = 0
  #historyAddr = null
  #historyAddrAt = 0
  /** Promise lock: concurrent callers must not each trigger getAuthToken. */
  #tokenLock = null

  /** `JWT` payload `sub` — the account name. */
  username = null

  constructor(appKey, appSecret) {
    if (!appKey || !appSecret) {
      throw new AuthError('USR_APP_KEY / USR_APP_SECRET not provided.')
    }
    this.#appKey = appKey
    this.#appSecret = appSecret
  }

  /** Get `X-Access-Token`, refreshing 30min before the official 2h expiry. */
  async getAuthToken(force = false) {
    if (!force && this.#token !== null && Date.now() - this.#tokenAt < TOKEN_TTL_MS) {
      return this.#token
    }
    if (this.#tokenLock !== null) return this.#tokenLock

    this.#tokenLock = (async () => {
      const res = await fetch(API_BASE + 'V6/user/getAuthToken', {
        method: 'POST',
        headers: SDK_HEADERS,
        body: JSON.stringify({ appKey: this.#appKey, appSecret: this.#appSecret }),
      })
      const body = await res.json()
      if (body.status !== 0) {
        throw new AuthError(
          `getAuthToken failed status=${body.status} info=${body.info ?? ''}`,
        )
      }
      const token = body.data?.['X-Access-Token']
      if (typeof token !== 'string' || token === '') {
        throw new AuthError('getAuthToken returned no X-Access-Token')
      }
      this.#token = token
      this.#tokenAt = Date.now()

      // Decode the JWT payload for the account name; failure is not fatal.
      try {
        const payload = JSON.parse(
          Buffer.from(token.split('.')[1], 'base64').toString('utf8'),
        )
        this.username = payload.sub ?? null
      } catch {
        this.username = null
      }

      return token
    })()

    try {
      return await this.#tokenLock
    } finally {
      this.#tokenLock = null
    }
  }

  /** Headers carrying the current token. */
  authHeaders() {
    if (this.#token === null) {
      throw new AuthError('Token not available. Call getAuthToken() first.')
    }
    return { ...SDK_HEADERS, 'X-Access-Token': this.#token }
  }

  /** Resolve the history scheduler address (two-hop history queries need it). */
  async getHistoryAddr(force = false) {
    if (
      !force &&
      this.#historyAddr !== null &&
      Date.now() - this.#historyAddrAt < HISTORY_ADDR_TTL_MS
    ) {
      return this.#historyAddr
    }

    await this.getAuthToken()
    const res = await fetch(API_BASE + 'V6/ucloudSdk/getHistoryServerAddress', {
      method: 'POST',
      headers: this.authHeaders(),
      body: '{}',
    })
    const body = await res.json()
    if (body.status !== 0) {
      throw new AuthError(
        `getHistoryServerAddress failed status=${body.status} info=${body.info ?? ''}`,
      )
    }
    const addr = body.data?.historyServerAddr
    if (typeof addr !== 'string' || addr === '') {
      throw new AuthError('getHistoryServerAddress returned an empty address')
    }
    this.#historyAddr = addr
    this.#historyAddrAt = Date.now()
    return addr
  }
}

/** Process-wide auth instance, created on first use. */
let defaultAuth = null

/**
 * Get the shared auth instance.
 *
 * @param {() => {appKey: string, appSecret: string}} loadCredentials
 * @returns {UsrAuth}
 */
export function getAuth(loadCredentials) {
  if (defaultAuth === null) {
    const { appKey, appSecret } = loadCredentials()
    defaultAuth = new UsrAuth(appKey, appSecret)
  }
  return defaultAuth
}

/** Drop the cached instance, so the next call re-reads credentials. */
export function resetAuth() {
  defaultAuth = null
}

/**
 * Credential loading for the USR IoT server.
 *
 * Two routes, in priority order:
 *
 *   1. environment — `USR_APP_KEY` / `USR_APP_SECRET`, supplied by the MCP
 *      client's `env` block in `cordis.patch.yml`;
 *   2. `credentials.json` in the bundle root — the gitignored file created
 *      from `credentials.example.json`.
 *
 * The MCP client scrubs ambient `*KEY*` / `*SECRET*` / `*TOKEN*` variables
 * from the child environment, so a shell export does not reach this process.
 * That is why route 2 exists: it is the only route that needs no YAML edit.
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CredentialsMissingError } from './errors.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
/** Bundle root: server/lib -> server -> <root>. */
const BUNDLE_ROOT = join(HERE, '..', '..')

/**
 * Read `credentials.json`, or `undefined` when it is absent or unusable.
 *
 * A malformed file is reported through the returned error rather than thrown,
 * so the caller can fall back to the environment and still produce a useful
 * diagnostic.
 */
export function readCredentialsFile(path = join(BUNDLE_ROOT, 'credentials.json')) {
  let raw
  try {
    raw = readFileSync(path, 'utf8')
  } catch {
    return { found: false }
  }

  try {
    const parsed = JSON.parse(raw)
    const appKey = typeof parsed.appKey === 'string' ? parsed.appKey.trim() : ''
    const appSecret = typeof parsed.appSecret === 'string' ? parsed.appSecret.trim() : ''
    if (!appKey || !appSecret) {
      return { found: true, error: `${path} is missing appKey or appSecret` }
    }
    return { found: true, appKey, appSecret, source: path }
  } catch (error) {
    return { found: true, error: `${path} is not valid JSON: ${error.message}` }
  }
}

/**
 * Resolve credentials from the environment, then the file.
 *
 * @returns {{appKey: string, appSecret: string, source: string}}
 * @throws {CredentialsMissingError} when neither route yields a usable pair
 */
export function loadCredentials(env = process.env) {
  const envKey = (env.USR_APP_KEY ?? '').trim()
  const envSecret = (env.USR_APP_SECRET ?? '').trim()
  if (envKey && envSecret) {
    return { appKey: envKey, appSecret: envSecret, source: 'environment' }
  }

  const file = readCredentialsFile()
  if (file.found && file.error === undefined) {
    return { appKey: file.appKey, appSecret: file.appSecret, source: file.source }
  }

  if (file.found && file.error !== undefined) {
    throw new CredentialsMissingError(
      `Credentials unusable: ${file.error}. Also set USR_APP_KEY / USR_APP_SECRET, or fix the file.`,
    )
  }

  throw new CredentialsMissingError()
}

/** Human-readable hint for the error a missing credential produces. */
export function credentialsHint() {
  return [
    'Provide USR IoT credentials in one of two ways:',
    '  1. set USR_APP_KEY / USR_APP_SECRET in the `env` block of cordis.patch.yml;',
    '  2. copy credentials.example.json to credentials.json in the bundle root and fill it in.',
    'Get the pair from 有人云控制台 → 扩展功能 → 功能中心 → 二次开发.',
  ].join('\n')
}

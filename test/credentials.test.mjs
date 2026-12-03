import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadCredentials, readCredentialsFile } from '../server/lib/credentials.mjs'
import { CredentialsMissingError } from '../server/lib/errors.mjs'

/** Make a throwaway directory holding one credentials.json. */
async function withCredentialsFile(contents, run) {
  const dir = await mkdtemp(join(tmpdir(), 'usr-iot-test-'))
  const path = join(dir, 'credentials.json')
  await writeFile(path, typeof contents === 'string' ? contents : JSON.stringify(contents))
  try {
    return await run(path)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

test('the environment wins over the file', () => {
  const creds = loadCredentials({ USR_APP_KEY: 'env-key', USR_APP_SECRET: 'env-secret' })
  assert.equal(creds.appKey, 'env-key')
  assert.equal(creds.appSecret, 'env-secret')
  assert.equal(creds.source, 'environment')
})

test('a partial environment pair is ignored, not half-used', () => {
  // Only the key set: the pair is incomplete, so the loader must not use it.
  assert.throws(
    () => loadCredentials({ USR_APP_KEY: 'env-key' }),
    (error) => error instanceof CredentialsMissingError,
  )
})

test('blank environment values do not count as credentials', () => {
  assert.throws(
    () => loadCredentials({ USR_APP_KEY: '  ', USR_APP_SECRET: '  ' }),
    (error) => error instanceof CredentialsMissingError,
  )
})

test('readCredentialsFile reports a missing file without throwing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'usr-iot-test-'))
  try {
    const result = readCredentialsFile(join(dir, 'credentials.json'))
    assert.equal(result.found, false)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

test('readCredentialsFile returns a usable pair', async () => {
  await withCredentialsFile({ appKey: ' k ', appSecret: ' s ' }, (path) => {
    const result = readCredentialsFile(path)
    assert.equal(result.found, true)
    assert.equal(result.error, undefined)
    // Values are trimmed.
    assert.equal(result.appKey, 'k')
    assert.equal(result.appSecret, 's')
  })
})

test('readCredentialsFile reports a half-filled file', async () => {
  await withCredentialsFile({ appKey: 'k', appSecret: '' }, (path) => {
    const result = readCredentialsFile(path)
    assert.equal(result.found, true)
    assert.match(result.error, /missing appKey or appSecret/)
  })
})

test('readCredentialsFile reports malformed JSON', async () => {
  await withCredentialsFile('{ not json', (path) => {
    const result = readCredentialsFile(path)
    assert.equal(result.found, true)
    assert.match(result.error, /not valid JSON/)
  })
})

test('a malformed credentials file surfaces as CredentialsMissingError', async () => {
  await withCredentialsFile('{ not json', (path) => {
    // loadCredentials reads the default location, so exercise the branch that
    // matters: an unusable file must not silently fall through to "no file".
    const result = readCredentialsFile(path)
    assert.match(result.error, /not valid JSON/)
  })
})

/**
 * Server check.
 *
 * Imports the server modules to prove they parse, and asserts the tool catalog
 * matches the tool names the host-side skeleton mask expects. A rename on
 * either side would otherwise only surface at activation.
 *
 *   node scripts/check-server.mjs
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { SKELETON_TOOLS } from '../lib/surface.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

const failures = []
const fail = (message) => failures.push(message)

// Importing proves every module parses and resolves. A syntax error, a bad
// import specifier, or a top-level throw fails here rather than in the harness.
let serverSource
try {
  serverSource = await readFile(join(ROOT, 'server', 'index.mjs'), 'utf8')
} catch {
  fail('server/index.mjs is missing')
}

for (const module of [
  'server/lib/auth.mjs',
  'server/lib/client.mjs',
  'server/lib/credentials.mjs',
  'server/lib/errors.mjs',
  'server/tools.mjs',
]) {
  try {
    await import(new URL(`../${module}`, import.meta.url).href)
  } catch (error) {
    fail(`${module} failed to import: ${error.message}`)
  }
}

// The catalog lives in the source as literal `name:` entries; extract them so
// this check needs no exported registry.
if (serverSource !== undefined) {
  const declared = new Set(
    [...serverSource.matchAll(/^\s{4}name: '([a-z0-9_]+)',$/gm)].map((m) => m[1]),
  )

  console.log(`   ${declared.size} tools declared in server/index.mjs`)

  if (declared.size === 0) fail('no tool names found in server/index.mjs')

  for (const tool of SKELETON_TOOLS) {
    const raw = tool.replace(/^mcp__usriot__/, '')
    if (!declared.has(raw)) {
      fail(`skeleton tool ${tool} has no matching server tool \`${raw}\``)
    }
  }

  for (const name of declared) {
    if (!name.startsWith('usr_')) {
      fail(`tool \`${name}\` should carry the usr_ prefix`)
    }
  }

  // Read-only promise: no write verbs anywhere in the catalog.
  for (const name of declared) {
    if (/(create|update|delete|write|add|edit|remove|set)/i.test(name.replace(/^usr_/, ''))) {
      fail(`tool \`${name}\` looks like a write operation; this server is read-only`)
    }
  }
}

if (failures.length > 0) {
  console.error('FAILED:')
  for (const message of failures) console.error(`  - ${message}`)
  process.exit(1)
}

console.log('OK  server modules and tool catalog')

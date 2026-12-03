/**
 * Structural check for cordis.patch.yml.
 *
 * The harness parses this file with its own Loader; this script only asserts
 * the shape this bundle depends on, so a typo fails locally instead of during
 * activation. It needs no dependencies: `yaml` is resolved from the harness
 * profile when present, otherwise the check degrades to text assertions.
 *
 *   node scripts/check-patch.mjs [path/to/cordis.patch.yml]
 */

import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const patchPath = resolve(process.argv[2] ?? join(ROOT, 'cordis.patch.yml'))
const raw = readFileSync(patchPath, 'utf8')

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))

/** Load `yaml` from wherever this machine keeps it, or report that we cannot. */
async function loadYaml() {
  const candidates = [
    'yaml',
    process.env.DSH_PROFILE_DIR &&
      join(process.env.DSH_PROFILE_DIR, 'node_modules', 'yaml', 'dist', 'index.js'),
    process.env.DSH_HOME &&
      join(process.env.DSH_HOME, 'profiles', 'desktop', 'node_modules', 'yaml', 'dist', 'index.js'),
  ].filter(Boolean)

  for (const candidate of candidates) {
    try {
      const specifier =
        candidate.startsWith('/') || /^[A-Za-z]:/.test(candidate)
          ? pathToFileURL(candidate).href
          : candidate
      const mod = await import(specifier)
      return mod.default ?? mod
    } catch {
      // Try the next candidate.
    }
  }
  return undefined
}

const failures = []
const fail = (message) => failures.push(message)

const YAML = await loadYaml()

if (YAML === undefined) {
  console.log('note: `yaml` not resolvable here; running text-only assertions')
  if (!raw.includes(pkg.name)) fail(`patch does not reference the package name ${pkg.name}`)
  if (!raw.includes('@deepseek-ai/dsh-mcp-client')) fail('patch does not insert the MCP client')
} else {
  const doc = YAML.parse(raw)
  const rows = doc?.[0]?.insert

  if (!Array.isArray(rows) || rows.length === 0) {
    fail('patch has no top-level `- insert:` row list')
  } else {
    console.log('rows:')
    for (const row of rows) console.log(`   ${row.id} -> ${row.name}`)

    const mcp = rows.find((r) => r.id === 'usr-iot-mcp')
    if (mcp === undefined) {
      fail('missing `usr-iot-mcp` row')
    } else {
      const c = mcp.config ?? {}
      if (mcp.name !== '@deepseek-ai/dsh-mcp-client') {
        fail('usr-iot-mcp must use @deepseek-ai/dsh-mcp-client')
      }
      if (c.serverName !== 'usriot') {
        fail('serverName must be `usriot` (tool names depend on it)')
      }
      if (c.transport !== 'stdio') fail('transport must be `stdio` for a local process')
      if (typeof c.command !== 'string' || c.command.length === 0) {
        fail('command must name the Node executable')
      }
      if (c.failOnStartupError !== false) {
        fail('failOnStartupError must be false so a credential-less machine still boots')
      }

      const args = c.args ?? []
      if (args.length === 0) {
        fail('args must name the server entry file')
      } else {
        // Accept either separator: the shipped default is a Windows path.
        const entry = String(args[0]).replaceAll('\\', '/')
        if (!entry.endsWith('server/index.mjs')) {
          fail(`args[0] must point at server/index.mjs, got ${JSON.stringify(args[0])}`)
        }
      }
    }

    const plugin = rows.find((r) => r.id === 'usr-iot')
    if (plugin === undefined) {
      fail('missing `usr-iot` row')
    } else {
      if (plugin.name !== pkg.name) fail(`usr-iot must reference ${pkg.name}`)
      const mode = plugin.config?.toolSurface?.mode
      if (!['all', 'allow'].includes(mode)) {
        fail(`toolSurface.mode must be all or allow, got ${JSON.stringify(mode)}`)
      }
    }

    if (rows.some((r) => r.name === '@deepseek-ai/dsh-skill-filesystem')) {
      fail('a skill-filesystem row would double-register the bundled skills; index.js owns them')
    }
  }
}

if (failures.length > 0) {
  console.error('\nFAILED:')
  for (const message of failures) console.error(`  - ${message}`)
  process.exit(1)
}

console.log(`\nOK  ${patchPath}`)

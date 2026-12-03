/**
 * Pure helpers behind the USR IoT plugin.
 *
 * Kept separate from `index.js` so they can be tested without a Cordis
 * context, a running harness, or a USR IoT account. Nothing here touches the
 * filesystem or the network beyond reading the skills it is handed.
 */

/** Directory-bundle skills shipped with this package, in catalog order. */
export const BUNDLED_SKILLS = ['usr-iot-ops', 'usr-iot-query']

/**
 * Coarse entry points: identify the account, find a device, read a value.
 *
 * The full server is small (14 read-only tools, about 3.5k prompt tokens), so
 * this skeleton exists for profiles that want the shortest possible surface
 * rather than to save a large budget. It keeps the tools needed to walk from
 * an unknown account to one number: validate, list devices, inspect one
 * device, list its data points, then read latest values or history.
 */
export const SKELETON_TOOLS = [
  // L0 — bootstrap and self-test
  'mcp__usriot__usr_validate_connection',
  'mcp__usriot__usr_get_user',
  // Inventory
  'mcp__usriot__usr_list_devices',
  'mcp__usriot__usr_get_device_detail',
  'mcp__usriot__usr_list_variables',
  // Values
  'mcp__usriot__usr_get_latest_values',
  'mcp__usriot__usr_query_history',
  'mcp__usriot__usr_query_alarms',
]

/**
 * Parse one `SKILL.md` into a skill registration.
 *
 * Only flat `key: value` frontmatter is supported, which is all these skills
 * use. Returns `undefined` for a missing file or malformed frontmatter so a
 * broken bundle degrades to "skill absent" instead of failing activation.
 *
 * @param {string} raw - the file contents
 * @returns {{name: string, description: string, whenToUse?: string, content: string} | undefined}
 */
export function parseSkill(raw) {
  if (typeof raw !== 'string') return undefined

  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/.exec(raw)
  if (match === null) return undefined

  const meta = {}
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z_-]+):\s*(.*)$/.exec(line)
    if (field === null) continue
    let value = field[2].trim()
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1)
    }
    meta[field[1]] = value
  }

  if (typeof meta.name !== 'string' || meta.name === '') return undefined
  if (typeof meta.description !== 'string' || meta.description === '') return undefined

  return {
    name: meta.name,
    description: meta.description,
    ...(typeof meta.whenToUse === 'string' && meta.whenToUse !== ''
      ? { whenToUse: meta.whenToUse }
      : {}),
    content: raw.slice(match[0].length),
  }
}

/**
 * Resolve which tools an `allow` surface keeps.
 *
 * An explicit list wins; an empty list falls back to the skeleton. This is
 * the one place that decision lives, so a config change cannot drift from
 * what the tests assert.
 *
 * @param {{mode?: string, allow?: string[]}} surface
 * @returns {string[] | undefined} tool names to keep, or undefined for no mask
 */
export function resolveToolMask(surface) {
  const mode = surface?.mode ?? 'all'
  if (mode !== 'allow') return undefined

  const allow = Array.isArray(surface.allow) ? surface.allow.filter(Boolean) : []
  return allow.length > 0 ? allow : [...SKELETON_TOOLS]
}

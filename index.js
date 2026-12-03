/**
 * Host half of the USR IoT plugin.
 *
 * Three things live here, because configuration cannot express them:
 *
 *   1. the bundled skills, registered from this package's own `skills/`
 *      directory. `customSkillDirs` on the filesystem provider resolves
 *      relative paths against the process cwd, which is the wrong base for a
 *      bundle, so the skills are registered directly instead;
 *   2. an optional tool-surface mask, so a profile can keep the coarse
 *      read-only entry points and drop the long tail;
 *   3. an optional system-prompt section carrying account conventions.
 *
 * Everything defaults to inert: every skill registers, `mode: 'all'` hides
 * nothing, and an empty `conventions` adds no prompt text.
 *
 * The decision logic lives in `lib/surface.js` so it can be tested without a
 * harness. This file only wires it to Cordis.
 */

import { readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import Schema from '@deepseek-ai/schemastery'

import { BUNDLED_SKILLS, parseSkill, resolveToolMask } from './lib/surface.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const SKILLS_DIR = join(HERE, 'skills')

/** Read one directory-bundle skill, or `undefined` when it is unusable. */
async function readSkill(name) {
  let raw
  try {
    raw = await readFile(join(SKILLS_DIR, name, 'SKILL.md'), 'utf8')
  } catch {
    return undefined
  }

  const parsed = parseSkill(raw)
  if (parsed === undefined) return undefined

  return {
    ...parsed,
    source: 'bundled',
    resourceBase: { kind: 'directory', path: join(SKILLS_DIR, name) },
  }
}

export const Config = Schema.object({
  skills: Schema.object({
    enabled: Schema.boolean()
      .default(true)
      .description('Set false to stop registering the bundled USR IoT skills.'),
  })
    .default({})
    .description('The bundled skills: query discipline and data-point workflow.'),
  toolSurface: Schema.object({
    mode: Schema.union(['all', 'allow'])
      .default('all')
      .description(
        'Which USR IoT MCP tools this profile keeps. `all` hides nothing; `allow` applies an allow-list mask.',
      ),
    allow: Schema.array(Schema.string())
      .default([])
      .description(
        'Exact tool names to keep, e.g. `mcp__usriot__usr_query_history`. Empty in `allow` mode means the built-in read-only skeleton.',
      ),
  })
    .default({})
    .description('Tool-surface trimming for the USR IoT MCP server.'),
  prompt: Schema.object({
    enabled: Schema.boolean()
      .default(true)
      .description('Set false to stop injecting account conventions.'),
    conventions: Schema.string()
      .default('')
      .description(
        'Free text describing site rules, polling limits, or naming conventions. Empty adds no prompt text.',
      ),
  })
    .default({})
    .description('Optional account conventions appended to the system prompt.'),
})

export const inject = ['tools', 'systemPrompt', 'skills']

export function apply(ctx, config = {}) {
  // 1. Bundled skills.
  const skillsConfig = config.skills ?? {}
  if (skillsConfig.enabled !== false) {
    ctx.effect(() => {
      let disposed = false
      const disposers = []

      void (async () => {
        for (const name of BUNDLED_SKILLS) {
          const skill = await readSkill(name)
          if (skill === undefined || disposed) continue
          disposers.push(ctx.skills.register(skill))
        }
      })()

      return () => {
        disposed = true
        for (const dispose of disposers) dispose()
      }
    })
  }

  // 2. Optional tool-surface mask.
  const keep = resolveToolMask(config.toolSurface)
  if (keep !== undefined) {
    ctx.effect(() =>
      ctx.on('agent/created', ({ agent }) => {
        const dispose = agent.ctx.tools.restrict({ allow: keep })
        return () => dispose()
      }),
    )
  }

  // 3. Optional account conventions.
  const prompt = config.prompt ?? {}
  const conventions = (prompt.conventions ?? '').trim()
  if (prompt.enabled !== false && conventions) {
    ctx.effect(() =>
      ctx.systemPrompt.section({
        name: 'usr-iot-conventions',
        order: 900,
        text: conventions,
      }),
    )
  }
}

#!/usr/bin/env node
/**
 * USR IoT (有人云) MCP server — zero dependencies, plain Node ESM.
 *
 * Speaks the Model Context Protocol over stdio using newline-delimited
 * JSON-RPC 2.0. The protocol surface implemented here is the small part this
 * server needs: initialize, tools/list, tools/call, ping. Resources and
 * prompts are not advertised.
 *
 * Why hand-rolled instead of `@modelcontextprotocol/sdk`: the bundle has to
 * work after a plain `git clone` with no `npm install` and no build step. The
 * wire format is a few hundred lines, and the SDK is a large dependency tree
 * for one transport.
 *
 * Everything here is read-only. See README.md, "Why read-only".
 */

import { createInterface } from 'node:readline'

import { getAuth } from './lib/auth.mjs'
import { loadCredentials } from './lib/credentials.mjs'
import { UsrError } from './lib/errors.mjs'
import * as tools from './tools.mjs'

const SERVER_NAME = 'usr-iot'
const SERVER_VERSION = '0.1.0'

/** Protocol revisions this server can speak, newest first. */
const SUPPORTED_PROTOCOLS = ['2026-07-28', '2025-06-18', '2025-03-26']

// --------------------------------------------------------------- tool catalog

/**
 * The catalog. Each entry pairs a JSON Schema with the implementation.
 *
 * Time convention: every `from` / `to` is epoch **milliseconds**. Two endpoints
 * (`query_alarms`, gateway history) take seconds upstream; the translation
 * happens inside the tool so callers never see the inconsistency.
 */
const TOOLS = [
  {
    name: 'usr_validate_connection',
    description:
      'Test the 有人云 credentials and report round-trip latency. Returns {ok, latencyMs, username}. Call this first: every other tool fails without valid credentials.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    handler: (auth) => tools.validateConnection(auth),
  },
  {
    name: 'usr_get_user',
    description:
      'Get the 有人云 account profile (company, VIP level, project ids, login stats). The account name is decoded from the token, so no argument is needed.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    handler: (auth) => tools.getUser(auth),
  },
  {
    name: 'usr_list_devices',
    description:
      'List downstream IoT devices under the account with online status. Returns deviceNo (SN), deviceName, online, deviceStatus, productName. Use deviceNo with the other tools.',
    inputSchema: {
      type: 'object',
      properties: {
        pageNo: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
      },
      required: [],
    },
    handler: (auth, input) => tools.listDevices(auth, input),
  },
  {
    name: 'usr_get_device_detail',
    description:
      'Get one device in full: bound gateway, Modbus slave list, project, template, position. Takes the deviceNo from usr_list_devices.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceNo: { type: 'string', minLength: 1, description: 'Device SN' },
      },
      required: ['deviceNo'],
    },
    handler: (auth, input) => tools.getDeviceDetail(auth, input),
  },
  {
    name: 'usr_list_variables',
    description:
      'List the data points (registers) of one device. Returns dataPointId — the id every value and history query needs — plus name, unit, dataType, group.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceNo: { type: 'string', minLength: 1, description: 'Device SN' },
        pageNo: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 500, default: 500 },
      },
      required: ['deviceNo'],
    },
    handler: (auth, input) => tools.listVariables(auth, input),
  },
  {
    name: 'usr_get_latest_values',
    description:
      'Read the current value of up to 20 data points in one call (real-time snapshot). The vendor warns against frequent polling; one call per conversation turn is fine, a loop is not.',
    inputSchema: {
      type: 'object',
      properties: {
        items: {
          type: 'array',
          minItems: 1,
          maxItems: 20,
          items: {
            type: 'object',
            properties: {
              deviceNo: { type: 'string', minLength: 1 },
              dataPointId: { type: 'integer' },
            },
            required: ['deviceNo', 'dataPointId'],
          },
        },
      },
      required: ['items'],
    },
    handler: (auth, input) => tools.getLatestValues(auth, input),
  },
  {
    name: 'usr_query_history',
    description:
      'Query one data point over a time range. Both bounds are epoch MILLISECONDS. Returns [{ts, value}] newest first by default. Use dataPointId from usr_list_variables.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceNo: { type: 'string', minLength: 1 },
        dataPointId: { type: 'integer' },
        from: { type: 'integer', description: 'Start, epoch milliseconds' },
        to: { type: 'integer', description: 'End, epoch milliseconds' },
        pageSize: { type: 'integer', minimum: 1, maximum: 1000, default: 200 },
        timeSort: { type: 'string', enum: ['desc', 'asc'], default: 'desc' },
      },
      required: ['deviceNo', 'dataPointId', 'from', 'to'],
    },
    handler: (auth, input) => tools.queryHistory(auth, input),
  },
  {
    name: 'usr_query_alarms',
    description:
      'Query alarm history. Both bounds are epoch MILLISECONDS (converted to seconds internally). Optionally narrow by deviceNo or alarmType; alarmType 0 means all.',
    inputSchema: {
      type: 'object',
      properties: {
        from: { type: 'integer', description: 'Start, epoch milliseconds' },
        to: { type: 'integer', description: 'End, epoch milliseconds' },
        deviceNo: { type: 'string' },
        alarmType: { type: 'integer', default: 0 },
        pageSize: { type: 'integer', minimum: 1, maximum: 500, default: 50 },
      },
      required: ['from', 'to'],
    },
    handler: (auth, input) => tools.queryAlarms(auth, input),
  },
  {
    name: 'usr_list_gateways',
    description:
      'List USR and third-party gateways. Optional filters: projectId, searchParam (name/SN keyword), deviceStatus (0 offline, 1 online, 2 upgrading, 3 configuring, 6 alarm).',
    inputSchema: {
      type: 'object',
      properties: {
        projectId: { type: ['string', 'integer'] },
        searchParam: { type: 'string' },
        deviceStatus: { type: 'integer', enum: [0, 1, 2, 3, 6] },
        pageNo: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 500, default: 10 },
      },
      required: [],
    },
    handler: (auth, input) => tools.listGateways(auth, input),
  },
  {
    name: 'usr_get_gateway_detail',
    description:
      'Get one gateway in full: model, MAC, IMEI, serial-port count, positioning, cloud-config status, online time.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceNo: { type: 'string', minLength: 1, description: 'Gateway SN' },
      },
      required: ['deviceNo'],
    },
    handler: (auth, input) => tools.getGatewayDetail(auth, input),
  },
  {
    name: 'usr_list_organizations_tree',
    description:
      'Get the full organization hierarchy as a tree (root → project → sub-organization). Returns {id, projectName, level, parentId, children[]}.',
    inputSchema: { type: 'object', properties: {}, required: [] },
    handler: (auth) => tools.listOrganizationsTree(auth),
  },
  {
    name: 'usr_get_organization_detail',
    description:
      'Get one organization by id, from usr_list_organizations_tree.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'integer', description: 'Organization id' },
      },
      required: ['id'],
    },
    handler: (auth, input) => tools.getOrganizationDetail(auth, input),
  },
  {
    name: 'usr_query_gateway_online_history',
    description:
      'Query gateway online/offline transitions. Bounds are epoch MILLISECONDS. At most 10 gateway SNs per call. Returns {deviceNo, time, value} where value 1 is online and 0 is offline.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceNos: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: { type: 'string', minLength: 1 },
        },
        from: { type: 'integer', description: 'Start, epoch milliseconds' },
        to: { type: 'integer', description: 'End, epoch milliseconds' },
        pageNo: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
        timeSort: { type: 'string', enum: ['desc', 'asc'], default: 'desc' },
      },
      required: ['deviceNos', 'from', 'to'],
    },
    handler: (auth, input) => tools.queryGatewayOnlineHistory(auth, input),
  },
  {
    name: 'usr_query_gateway_position_history',
    description:
      'Query gateway GPS history. Bounds are epoch MILLISECONDS. At most 10 gateway SNs per call. Returns lng/lat in raw, WGS-84, and BD-09 frames where the gateway reports them.',
    inputSchema: {
      type: 'object',
      properties: {
        deviceNos: {
          type: 'array',
          minItems: 1,
          maxItems: 10,
          items: { type: 'string', minLength: 1 },
        },
        from: { type: 'integer', description: 'Start, epoch milliseconds' },
        to: { type: 'integer', description: 'End, epoch milliseconds' },
        pageNo: { type: 'integer', minimum: 1, default: 1 },
        pageSize: { type: 'integer', minimum: 1, maximum: 500, default: 100 },
      },
      required: ['deviceNos', 'from', 'to'],
    },
    handler: (auth, input) => tools.queryGatewayPositionHistory(auth, input),
  },
]

const TOOL_BY_NAME = new Map(TOOLS.map((t) => [t.name, t]))

// ------------------------------------------------------------------ JSON-RPC

const JSONRPC_PARSE_ERROR = -32700
const JSONRPC_INVALID_REQUEST = -32600
const JSONRPC_METHOD_NOT_FOUND = -32601
const JSONRPC_INVALID_PARAMS = -32602
const JSONRPC_INTERNAL_ERROR = -32603

function send(message) {
  process.stdout.write(`${JSON.stringify(message)}\n`)
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result })
}

function replyError(id, code, message, data) {
  send({
    jsonrpc: '2.0',
    id: id ?? null,
    error: { code, message, ...(data === undefined ? {} : { data }) },
  })
}

/** Render any thrown value as the text a tool call returns. */
function describeError(error) {
  if (error instanceof UsrError) {
    const suffix =
      error.code === 'CREDENTIALS_MISSING'
        ? '\n\nProvide credentials via the plugin `env` block or credentials.json in the bundle root.'
        : ''
    return `${error.code}: ${error.message}${suffix}`
  }
  return error instanceof Error ? error.message : String(error)
}

// ------------------------------------------------------------------- handlers

function handleInitialize(params) {
  const requested = params?.protocolVersion
  const protocolVersion = SUPPORTED_PROTOCOLS.includes(requested)
    ? requested
    : SUPPORTED_PROTOCOLS[0]

  return {
    protocolVersion,
    capabilities: { tools: { listChanged: false } },
    serverInfo: { name: SERVER_NAME, version: SERVER_VERSION },
    instructions:
      'Read-only access to a 有人云 (USR IoT) account. Every time bound is epoch milliseconds. ' +
      'Start with usr_validate_connection, then usr_list_devices → usr_list_variables to obtain ' +
      'dataPointId before any value query. usr_get_latest_values accepts at most 20 points and the ' +
      'vendor discourages polling it; prefer usr_query_history for ranges.',
  }
}

function handleToolsList() {
  return {
    tools: TOOLS.map(({ name, description, inputSchema }) => ({
      name,
      description,
      inputSchema,
    })),
  }
}

async function handleToolsCall(params) {
  const name = params?.name
  const entry = TOOL_BY_NAME.get(name)
  if (entry === undefined) {
    throw Object.assign(new Error(`Unknown tool: ${name}`), { code: 'UNKNOWN_TOOL' })
  }

  const args = params?.arguments ?? {}
  try {
    const auth = getAuth(loadCredentials)
    const result = await entry.handler(auth, args)
    return {
      content: [{ type: 'text', text: JSON.stringify(result, null, 2) }],
    }
  } catch (error) {
    // A tool failure is a normal result with isError, not a protocol error:
    // the model should see the message and decide what to do next.
    return {
      content: [{ type: 'text', text: describeError(error) }],
      isError: true,
    }
  }
}

/** Dispatch one JSON-RPC message. Returns the response, or undefined for notifications. */
async function dispatch(message) {
  if (message === null || typeof message !== 'object' || Array.isArray(message)) {
    return { error: [JSONRPC_INVALID_REQUEST, 'Invalid request'] }
  }

  const { id, method, params } = message
  const isNotification = id === undefined || id === null

  try {
    switch (method) {
      case 'initialize':
        return { result: handleInitialize(params) }

      case 'notifications/initialized':
      case 'initialized':
        return undefined

      case 'ping':
        return { result: {} }

      case 'tools/list':
        return { result: handleToolsList() }

      case 'tools/call':
        return { result: await handleToolsCall(params) }

      case 'resources/list':
        // Not advertised, but some clients probe it anyway.
        return { result: { resources: [] } }

      case 'prompts/list':
        return { result: { prompts: [] } }

      default:
        if (isNotification) return undefined
        return {
          error: [JSONRPC_METHOD_NOT_FOUND, `Method not found: ${method}`],
        }
    }
  } catch (error) {
    if (isNotification) return undefined
    const code =
      error?.code === 'UNKNOWN_TOOL' ? JSONRPC_INVALID_PARAMS : JSONRPC_INTERNAL_ERROR
    return { error: [code, error instanceof Error ? error.message : String(error)] }
  }
}

// ----------------------------------------------------------------------- main

async function main() {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity })

  for await (const line of rl) {
    const trimmed = line.trim()
    if (trimmed === '') continue

    let message
    try {
      message = JSON.parse(trimmed)
    } catch {
      replyError(null, JSONRPC_PARSE_ERROR, 'Parse error')
      continue
    }

    const outcome = await dispatch(message)
    if (outcome === undefined) continue

    const id = message?.id ?? null
    if ('error' in outcome) {
      replyError(id, outcome.error[0], outcome.error[1])
    } else {
      reply(id, outcome.result)
    }
  }
}

main().catch((error) => {
  process.stderr.write(`[usr-iot] fatal: ${describeError(error)}\n`)
  process.exit(1)
})

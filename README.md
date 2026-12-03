# USR IoT

Read a [有人云](https://cloud.usr.cn) (USR IoT) account from a DeepSeek Harness
agent. The bundle wraps the USR IoT open API as 14 read-only agent tools, and
ships two skills that keep the reads cheap and correct.

Cross-platform: the server is plain Node ESM with no dependencies, so it runs
anywhere Node 22+ does. Nothing to `npm install`, nothing to compile.

## What the agent can do

- Validate credentials and read the account profile.
- List devices with online status; inspect one device's bound gateway and
  Modbus slaves.
- List a device's data points, then read the current value of up to 20 at once.
- Pull one data point's history over a time range.
- Query alarm history.
- List gateways and read one gateway's detail.
- Walk the organization tree.
- Query gateway online/offline transitions and GPS history.

Everything is read-only. See [Why read-only](#why-read-only).

## Before first use

Two things, both in `cordis.patch.yml` unless noted:

**1. Point `args[0]` at the server on your machine.** The shipped value is the
author's checkout; yours will differ. An absolute path is required because the
MCP client starts the server from the harness working directory.

```yaml
        args:
          - 'D:\AgentWorkSpace\CodingAgent\DSH_Plugin\usr-iot\server\index.mjs'
```

**2. Supply your credentials.** Every USR IoT account has its own
appKey/appSecret; the API is identical for all of them. Two routes:

```bash
# Route 1 (recommended): a gitignored file
cp credentials.example.json credentials.json
# then edit appKey / appSecret
```

```yaml
# Route 2: the patch's env block
        env:
          USR_APP_KEY: 'your-app-key'
          USR_APP_SECRET: 'your-app-secret'
```

Route 2 puts the secret in a tracked file — if you use it, do not commit the
edited patch.

> Get the pair from 有人云控制台 → 扩展功能 → 功能中心 → 二次开发.

**Why not a shell environment variable?** The DSH MCP client scrubs ambient
names matching `KEY|SECRET|TOKEN` from the child process, so an exported
`USR_APP_KEY` never reaches the server. Use one of the two routes above.

`failOnStartupError` is deliberately `false`: a machine without credentials or
without 二次开发 permission still boots the harness, it just gets no USR tools.

## The server

`server/` is hand-written ESM with no dependencies:

| File | Role |
|---|---|
| `index.mjs` | MCP protocol over stdio (newline-delimited JSON-RPC 2.0) and the tool catalog |
| `tools.mjs` | The 14 tool implementations, one function each |
| `lib/auth.mjs` | Token acquisition, JWT account decode, history-endpoint discovery |
| `lib/client.mjs` | `fetch` wrapper: timeout, status mapping, typed errors |
| `lib/credentials.mjs` | Environment-then-file credential resolution |
| `lib/errors.mjs` | Error types |

It speaks the parts of MCP this server needs — `initialize`, `tools/list`,
`tools/call`, `ping` — and does not advertise resources or prompts. Writing the
transport by hand is what makes "clone and run" true: the official SDK is a
large dependency tree for one stdio connection.

## Skills

Two skills load on demand from the session skill catalog:

| Skill | Use it for |
|---|---|
| `usr-iot-ops` | Operating discipline and red lines: validate before querying, never poll the latest-values endpoint, the rate limits, the millisecond/second boundary, the two `deviceNo` namespaces, and a symptom → cause table. |
| `usr-iot-query` | The concrete walk from an unknown account to one number: device discovery → data-point discovery → value or history, with parameter templates, return shapes, and a five-step verification sample. |

## Tool surface

14 read-only tools, about 3.5k prompt tokens — small enough that the full
surface is the default. To trim further:

```yaml
    - id: usr-iot
      name: 'dsh-usr-iot-plugin'
      config:
        toolSurface:
          mode: allow
          allow: []          # empty = the built-in 8-tool skeleton
```

The skeleton is the shortest path from an unknown account to one number:
validate, account, device list, device detail, data points, latest values,
history, alarms. It drops the gateway and organization long tail.

Restriction is a static mask: a tool you drop is not reachable until you change
the config.

## Why read-only

The write half of the USR IoT API — creating devices, editing data points,
sending commands — can change physical equipment. That deserves its own design,
its own confirmation discipline, and its own authorization, not a checkbox on a
monitoring plugin. This bundle does not implement it, and the skills say so
explicitly rather than letting the model try to reach it with read tools.

## Limits worth knowing

- **Rate limits are hard.** `getAuthToken` is limited to 3/min (the server
  caches tokens for 90min to stay under it), data endpoints to 10/min. The
  latest-values endpoint is documented as "严禁频繁调用" — the skill forbids
  polling it.
- **Milliseconds in, sometimes seconds out.** Every public time bound is epoch
  milliseconds; the alarm and gateway-history endpoints take seconds and the
  server converts. Passing seconds to a tool lands you in 1970.
- **Two `deviceNo` namespaces.** Downstream devices and gateways are different
  identifiers upstream (`cusdeviceNo` vs `deviceNo`); the tools normalize the
  field name but the values are not interchangeable.
- **Coverage is a subset.** 14 common read endpoints; the open API has more.
- **One account per installation.** Multi-account means multiple installs with
  distinct `serverName` values.

## Data and privacy

A USR IoT account usually holds real customer project names, device serials,
GPS coordinates, and company details. The skills require redaction: no full
serials in prose, no wholesale `usr_get_user` dumps, GPS only when location is
the actual question.

## License

MIT. `server/` is a rewrite of `AC-Energy-Monitor`'s `usr-iot-plugin` (also
MIT), converted from TypeScript to dependency-free ESM with a hand-written MCP
protocol layer added. See `NOTICE`.

# AGENTS.md

Notes for whoever picks this repository up next — human or agent. It records
the decisions that are not obvious from the code, so a change does not undo
them by accident.

## What this is

A DeepSeek Harness bundle that turns the USR IoT (有人云) open API into agent
tools, and ships the query discipline that keeps those reads cheap and correct.

Three moving parts:

| Path | Role |
|---|---|
| `cordis.patch.yml` | Inserts the two Cordis rows: the MCP client, and this package |
| `index.js` | Wires the bundled skills, the optional tool mask, and the optional prompt section |
| `lib/surface.js` | The decisions behind those three, as pure functions so they can be tested |
| `skills/` | Two directory-bundle skills, loaded on demand |
| `server/` | The zero-dependency MCP server |

## Before you change anything

```sh
node --test test/*.test.mjs     # unit tests, no dependencies needed
node scripts/check-patch.mjs    # patch structure
node scripts/check-display.mjs  # locale metadata, detail doc, icon bytes
node scripts/check-icon.mjs     # icon decodes and is the right size
node scripts/check-server.mjs   # server imports, tool catalog matches the mask
```

All five run in CI (`.github/workflows/check.yml`). They need no install
beyond Node 22+; the patch checker finds `yaml` from the harness profile when
it is there and degrades to text assertions when it is not.

## Decisions worth keeping

**The MCP transport is hand-written, not the official SDK.**
`server/index.mjs` implements newline-delimited JSON-RPC 2.0 directly. This is
what makes "git clone and run" true — no `npm install`, no build, no lockfile.
The protocol surface is small (initialize / tools/list / tools/call / ping).
Do not add the SDK without solving dependency-free installation first.

**Skills are registered in `index.js`, not by a `dsh-skill-filesystem` row.**
`customSkillDirs` resolves relative paths against the process cwd, so
`'./skills'` points outside the bundle whenever the harness is started from
another directory. Registering from `import.meta.url` removes the ambiguity. A
test asserts the filesystem row stays gone.

**`Config` is a Schemastery object, not a JSON Schema literal.** The Loader
calls `validate` on it; a plain object fails activation with
`Cannot read properties of undefined (reading 'validate')`.

**`failOnStartupError: false` on the MCP row is deliberate.** A machine without
credentials, or an account without 二次开发 permission, must still boot the
harness. It gets no USR tools and a logged warning; it does not get a dead host.

**Credentials resolve environment-first, then `credentials.json`.** The DSH MCP
client scrubs ambient names matching `KEY|SECRET|TOKEN` from the child process,
so a shell `export USR_APP_KEY` does NOT reach the server. The `credentials.json`
route exists precisely because of that scrub. Do not "simplify" it back to
environment-only; that breaks the documented setup path.

**`serverName: usriot` is load-bearing.** Tool names are
`mcp__usriot__<Tool>`; the skeleton mask in `lib/surface.js` hard-codes that
prefix. Renaming the server renames every tool and silently breaks the mask.

**Every public time bound is milliseconds.** Two upstream endpoints take
seconds (alarm history, gateway history); `server/tools.mjs` converts inside
the tool. If you add an endpoint that takes seconds, convert there too and keep
the public schema in milliseconds. A mixed convention is the single easiest way
to make every query silently wrong.

**Two `deviceNo` namespaces must not be merged.** Downstream devices use
`cusdeviceNo` upstream, gateways use `deviceNo`. The tools normalize the field
*name* but the *values* are different identifier spaces. Do not "unify" them
into one lookup.

**The server is read-only on purpose.** No tool creates, edits, deletes, or
writes. `scripts/check-server.mjs` fails on any tool name containing a write
verb. Adding a write path is a separate design with its own confirmation
discipline — not a small change.

**`files` in `package.json` must list `lib` and `server`.** `index.js` imports
the former and the patch launches the latter. A test covers this because the
failure only appears after packing.

## The API quirks this bundle hides

These were discovered by end-to-end testing and are encoded in `server/`:

| Quirk | Where it is handled |
|---|---|
| `u-source: op-jssdk` + `sdk-version: 2.2.1` headers are required but undocumented | `lib/auth.mjs` `SDK_HEADERS` |
| History queries need a second "scheduler" address, cached 2h | `lib/auth.mjs` `getHistoryAddr` |
| `getAuthToken` is limited to 3/min | `lib/auth.mjs` token cache + Promise lock |
| Gateway list returns `data.list` with `name`/`createDt`, not the documented `deviceInfos`/`deviceName` | `tools.mjs` `listGateways` |
| `getUser` has no `V6` prefix | `tools.mjs` `getUser` |
| The account name comes from the JWT `sub` claim, not an argument | `lib/auth.mjs` + `tools.mjs` `getUser` |

If the upstream API changes, these are the first places to look.

## No personal data in this repository

Never commit an appKey, appSecret, device serial, GPS coordinate, customer
project name, or account identifier. `credentials.example.json` stays empty.
If an example needs an address, use a documentation range (`192.0.2.x`) or an
obviously fake serial.

## Versioning

`package.json` `version` is the release identity. Bump it and add a
`CHANGELOG.md` entry in the same commit as the change. The plugin manager
compares versions when updating, so a change without a bump will not reach
anyone who installed from a release.

Display metadata lives in `locale/en.json` and `locale/zh.json`. English titles
are sentence case — `check-display.mjs` enforces it, with a small proper-noun
allow-list.

## What is intentionally not here

- **The official MCP SDK.** See the transport decision above.
- **TypeScript or a build step.** The server is plain ESM so the bundle runs
  from a clone.
- **Write tools.** See the read-only decision above.
- **The harness itself.** This bundle configures DSH; it does not vendor it.
  `@deepseek-ai/*` packages are peer dependencies, never bundled copies.

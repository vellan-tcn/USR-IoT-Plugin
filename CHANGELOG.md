# Changelog

All notable changes to this project are documented in this file.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-12-03

### Added

- The USR IoT MCP server (`server/`) as 14 read-only agent tools: connection
  validation, account profile, device list and detail, data-point list, latest
  values, variable history, alarm history, gateway list and detail, organization
  tree and detail, gateway online history, gateway position history.
- A hand-written MCP protocol layer over stdio, so the bundle runs from a clone
  with no `npm install` and no build step.
- Credential resolution: environment first, then a gitignored
  `credentials.json`, because the DSH MCP client scrubs ambient secret
  variables from the child process.
- The `usr-iot-ops` skill: operating discipline, rate-limit red lines, the
  millisecond/second boundary, the two `deviceNo` namespaces, and a symptom →
  cause table.
- The `usr-iot-query` skill: the fixed walk from an unknown account to one
  number, with parameter templates and a five-step verification sample.
- An optional tool-surface mask with an 8-tool read-only skeleton.
- Checks for patch structure, display metadata, icon bytes, and server/catalog
  consistency, all run in CI.

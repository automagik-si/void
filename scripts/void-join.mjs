#!/usr/bin/env bun
/**
 * Void Per-Session Join Helper
 *
 * Joins a coding agent into Void by passing a SCOPED per-session MCP connection
 * (never edits global ~/.codex/config.toml or ~/.claude configs on unconnected hosts).
 * Disconnecting / exiting cleanly calls POST /api/matrix/leave.
 *
 * Usage:
 *   bun scripts/void-join.mjs codex --actor astra-design -- -m gpt-6.3-astra
 *   bun scripts/void-join.mjs claude --actor designer
 */

import { spawn } from "node:child_process";
import { buildScopedMcpLaunch } from "../bridge/matrix-backend.mjs";

const argv = process.argv.slice(2);
const harness = argv[0];
if (!harness || harness === "-h" || harness === "--help") {
  console.log("Usage: bun scripts/void-join.mjs <codex|claude> [--actor <id>] [--url <mcp-url>] [-- <extra-args...>]");
  process.exit(0);
}

let actorId = null;
let mcpUrl = `http://127.0.0.1:${process.env.VOID_PORT || 7777}/mcp`;
const extra = [];
for (let i = 1; i < argv.length; i++) {
  if (argv[i] === "--actor" && argv[i + 1]) {
    actorId = argv[++i];
  } else if (argv[i] === "--url" && argv[i + 1]) {
    mcpUrl = argv[++i];
  } else if (argv[i] === "--") {
    extra.push(...argv.slice(i + 1));
    break;
  } else {
    extra.push(argv[i]);
  }
}

const launch = buildScopedMcpLaunch(harness, { actorId, mcpUrl });
const [cmd, ...baseArgs] = launch.args;
const child = spawn(cmd, [...baseArgs, ...extra], { stdio: "inherit" });

child.on("exit", async (code) => {
  if (actorId) {
    try {
      const origin = new URL(mcpUrl).origin;
      await fetch(`${origin}/api/matrix/leave`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: actorId }),
      });
    } catch {}
  }
  process.exit(code ?? 0);
});

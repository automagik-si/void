#!/usr/bin/env bun
/**
 * Start one private practice space: a World Kernel, and a bridge with one login per actor.
 *
 *   bun scripts/practice-space.mjs --dir DIR --actor ID [--actor ID2]
 *       [--port 7877] [--kernel-port 7888]
 *       [--kernel-url URL [--kernel-token-file FILE]]   use a kernel that already runs (in Arca)
 *
 * Runs in the foreground and prints one JSON line when the space is ready. SIGTERM or SIGINT stops
 * everything it started. All state is under DIR, which may be deleted afterwards; starting again
 * with the same DIR continues the same world. DIR/mcp-<actor>.json is a ready MCP client config.
 */

import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";

const { values: opt } = parseArgs({
  options: {
    dir: { type: "string" },
    actor: { type: "string", multiple: true },
    port: { type: "string", default: "7877" },
    "kernel-port": { type: "string", default: "7888" },
    "kernel-url": { type: "string" },
    "kernel-token-file": { type: "string" },
  },
});
if (!opt.dir || !opt.actor?.length) {
  console.error("Usage: practice-space.mjs --dir DIR --actor ID [--port N] [--kernel-port N] [--kernel-url URL]");
  process.exit(2);
}

const root = path.resolve(import.meta.dirname, "..");
const dir = path.resolve(opt.dir);
const kernelBin = process.env.VOID_KERNEL_BIN || path.join(root, "kernel/target/release/void-kernel");
const kernelUrl = opt["kernel-url"] || `http://127.0.0.1:${opt["kernel-port"]}`;
const bridgeUrl = `http://127.0.0.1:${opt.port}`;
fs.mkdirSync(path.join(dir, "bridge"), { recursive: true, mode: 0o700 });

const writePrivate = (file, value) => fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
const loginsFile = path.join(dir, "logins.json");
const logins = fs.existsSync(loginsFile) ? JSON.parse(fs.readFileSync(loginsFile, "utf8")) : {};
const configs = {};
for (const actor of opt.actor) {
  let token = Object.keys(logins).find((t) => logins[t] === actor);
  if (!token) logins[(token = crypto.randomBytes(32).toString("base64url"))] = actor;
  configs[actor] = path.join(dir, `mcp-${actor}.json`);
  writePrivate(configs[actor], {
    mcpServers: { void: { type: "http", url: `${bridgeUrl}/mcp`, headers: { Authorization: `Bearer ${token}` } } },
  });
}
writePrivate(loginsFile, logins);

const children = [];
let stopping = null;
function stop(code) {
  stopping ??= (async () => {
    for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGTERM");
    await Promise.all(children.map((c) => c.exited));
    process.exit(code);
  })();
}
process.on("SIGTERM", () => stop(0));
process.on("SIGINT", () => stop(0));

function run(name, cmd, args, env) {
  const log = fs.openSync(path.join(dir, `${name}.log`), "a");
  // Only what is listed here reaches the child: no keys, no home folder, no terminal server.
  const child = spawn(cmd, args, { cwd: root, env: { PATH: "/usr/bin:/bin", ...env }, stdio: ["ignore", log, log] });
  child.exited = new Promise((resolve) => {
    child.on("exit", resolve);
    child.on("error", (err) => { console.error(`${name}: ${err.message}`); resolve(); });
  });
  child.exited.then(() => {
    if (stopping) return;
    console.error(`${name} stopped; last lines of ${path.join(dir, `${name}.log`)}:`);
    console.error(fs.readFileSync(path.join(dir, `${name}.log`), "utf8").trim().split("\n").slice(-5).join("\n"));
    stop(1);
  });
  children.push(child);
  return child;
}

async function ready(name, url, child) {
  for (let i = 0; i < 200 && !stopping; i++) {
    if (child && (child.exitCode !== null || child.signalCode !== null)) break;
    try { if ((await fetch(`${url}/health`, { signal: AbortSignal.timeout(1000) })).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 50));
  }
  if (!stopping) console.error(`${name} did not answer at ${url}`);
  stop(1);
  await stopping;
}

let kernel = null;
if (!opt["kernel-url"]) {
  kernel = run("kernel", kernelBin, [
    "serve", "--practice", "--bind", `127.0.0.1:${opt["kernel-port"]}`, "--state-dir", path.join(dir, "kernel"),
  ], {});
}
await ready("kernel", kernelUrl, kernel);

const home = path.join(dir, "bridge");
const bridge = run("bridge", process.execPath, [path.join(root, "bridge/void-bridge.mjs")], {
  HOME: home,
  XDG_RUNTIME_DIR: home,
  HC_TERMINAL_SOCKET: path.join(home, "none.sock"),
  ARCA_VOID_DISABLE_WATCH: "1",
  VOID_EMPTY: "1",
  VOID_PRACTICE: "1",
  VOID_PRACTICE_LOGINS_FILE: loginsFile,
  VOID_HOST: "127.0.0.1",
  VOID_PORT: opt.port,
  VOID_KERNEL_URL: kernelUrl,
  VOID_KERNEL_TOKEN_FILE: opt["kernel-token-file"] ? path.resolve(opt["kernel-token-file"]) : path.join(dir, "kernel", "void-kernel.token"),
  VOID_STATE_DIR: path.join(home, "state"),
  VOID_BEINGS_DIR: path.join(home, "beings"),
  // A person may think for a long time between two calls.
  VOID_MCP_SESSION_IDLE_MS: String(24 * 3600 * 1000),
});
await ready("bridge", bridgeUrl, bridge);

console.log(JSON.stringify({ ready: true, mcp: `${bridgeUrl}/mcp`, kernel: kernelUrl, dir, clients: configs }));

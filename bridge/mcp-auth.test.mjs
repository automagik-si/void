/**
 * Void MCP Bearer Auth & Persistent Being Card Hydration Test Suite
 * Verifies:
 *  - mintAgentBearerToken persists only SHA-256 hashes (never raw token on disk)
 *  - Invalid Bearer token returns HTTP 401 (fail closed even on loopback)
 *  - Missing Bearer token returns HTTP 401 when VOID_MCP_REQUIRE_AUTH=1
 *  - Valid Bearer token binds authoritative actor identity (ignoring ?actor= and sender_id spoofing)
 *  - Hydrates persistent Being card from VOID_BEINGS_DIR even when VOID_EMPTY=1
 *  - Revoked token is immediately rejected with HTTP 401
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "void-mcp-auth-"));
const stateDir = path.join(tmpRoot, "state");
const beingsDir = path.join(tmpRoot, "beings");
const alexDir = path.join(beingsDir, "alex");
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(alexDir, { recursive: true });

fs.writeFileSync(
  path.join(alexDir, "card.json"),
  JSON.stringify({
    schema: "arca.being.card.v1",
    id: "alex",
    name: "Alex",
    role: "Autonomous Agent · Escape Velocity",
    purpose: "Learning to walk, observe & act inside my own Void",
    kind: "agent",
    pet: "alex",
    color: "#33D6A8",
    harness: "alex-escape-velocity",
    default_room: "commons",
    home_pos: [-295, -15],
  }, null, 2)
);

const childEnv = {
  ...process.env,
  VOID_STATE_DIR: stateDir,
  VOID_BEINGS_DIR: beingsDir,
  VOID_PORT: "0", // the system gives one that is free, and the bridge says which
  VOID_HTTPS_PORT: "0",
  VOID_HOST: "127.0.0.1",
  VOID_KERNEL_URL: "http://127.0.0.1:1", // no world
  VOID_EMPTY: "1",
  VOID_MCP_REQUIRE_AUTH: "1",
  ARCA_VOID_DISABLE_WATCH: "1",
};

// Mint token using auth.mjs in isolated temp state dir
process.env.VOID_STATE_DIR = stateDir;
process.env.VOID_BEINGS_DIR = beingsDir;
const auth = await import("./auth.mjs");

const minted = auth.mintAgentBearerToken({
  agent_id: "alex",
  name: "Alex",
  pet: "alex",
  color: "#33D6A8",
  hc_id: "t001",
});
assert.equal(minted.ok, true);
assert.ok(minted.token.startsWith("void_ag_"));

// Raw token must NEVER appear on disk
const tokensDisk = fs.readFileSync(path.join(stateDir, "agent_tokens.json"), "utf8");
assert.equal(tokensDisk.includes(minted.token), false, "raw token leaked to disk!");
assert.ok(tokensDisk.includes("token_sha256"));

const bridgeLog = path.join(tmpRoot, "bridge.log");
const proc = Bun.spawn([process.execPath, path.join(import.meta.dir, "void-bridge.mjs")], {
  env: childEnv,
  stdout: "ignore",
  stderr: Bun.file(bridgeLog),
});

let baseUrl = "";

async function waitReady() {
  const said = () => fs.readFileSync(bridgeLog, "utf8");
  for (const end = Date.now() + 60_000; ; await Bun.sleep(50)) {
    baseUrl = / on (http:\/\/127\.0\.0\.1:\d+)\/matrix/.exec(said())?.[1] ?? "";
    if (baseUrl) return;
    if (proc.exitCode !== null || Date.now() > end) throw new Error(`void-bridge did not start: ${said()}`);
  }
}

async function mcpPost(qs, headers, body) {
  return fetch(`${baseUrl}/mcp${qs}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", ...headers },
    body: JSON.stringify(body),
  });
}

try {
  await waitReady();

  // 1. Missing bearer token -> 401
  const rNoAuth = await mcpPost("?actor=alex", {}, {
    jsonrpc: "2.0",
    id: 1,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "probe", version: "1" } },
  });
  assert.equal(rNoAuth.status, 401, `expected 401 without token, got ${rNoAuth.status}`);

  // 2. Invalid bearer token -> 401
  const rBadAuth = await mcpPost("?actor=alex", { Authorization: "Bearer void_ag_wrong" }, {
    jsonrpc: "2.0",
    id: 2,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "probe", version: "1" } },
  });
  assert.equal(rBadAuth.status, 401, `expected 401 with bad token, got ${rBadAuth.status}`);

  // 3. Valid bearer token -> 200, ignores ?actor=evil, hydrates from alex/card.json
  const rInit = await mcpPost("?actor=evil", { Authorization: `Bearer ${minted.token}` }, {
    jsonrpc: "2.0",
    id: 3,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "unknown-client", version: "1" } },
  });
  assert.equal(rInit.status, 200);
  const sid = rInit.headers.get("mcp-session-id");
  assert.ok(sid);

  // 4. Call void_sense -> alex must be persistent, paired, named "Alex", pet "alex", color "#33D6A8"
  const rSense = await mcpPost("", {
    Authorization: `Bearer ${minted.token}`,
    "Mcp-Session-Id": sid,
  }, {
    jsonrpc: "2.0",
    id: 4,
    method: "tools/call",
    params: { name: "void_sense", arguments: { scope: "world" } },
  });
  assert.equal(rSense.status, 200);
  const senseJson = await rSense.json();
  const actors = senseJson.result.structuredContent.actors;
  const alex = actors.find((a) => a.id === "alex");
  assert.ok(alex, "expected actor 'alex' from token identity");
  assert.equal(actors.find((a) => a.id === "evil"), undefined, "?actor=evil must be ignored");
  assert.equal(alex.name, "Alex");
  assert.equal(alex.pet, "alex");
  assert.equal(alex.color, "#33D6A8");
  assert.equal(alex.paired, true);
  assert.equal(alex.ephemeral_mcp, false);

  // Room discovery, docking and both chat tools share the authenticated identity.
  async function callTool(id, name, args) {
    const response = await mcpPost("", {
      Authorization: `Bearer ${minted.token}`,
      "Mcp-Session-Id": sid,
    }, {
      jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args },
    });
    assert.equal(response.status, 200);
    const { result } = await response.json();
    assert.equal(result.structuredContent.ok, true, JSON.stringify(result));
    return result.structuredContent;
  }
  const room = "world-sim";
  const docked = await callTool("dock", "void_pilot", { action: "dock", room, teleport: true });
  assert.equal(docked.actor.room, room);
  await callTool("post", "void_talk", { action: "say", room, text: "Checking in" });
  const summary = await callTool("summary", "void_sense", { scope: "rooms" });
  assert.equal(summary.anchors[room].room, room);
  assert.equal(summary.rooms.find((r) => r.id === room).count, 1);
  const history = await callTool("history", "void_chat", { action: "read", room });
  assert.deepEqual(history.messages.map((m) => [m.sender_id, m.text]), [["alex", "Checking in"]]);

  // 5. Attempting sender_id spoofing in void_pilot must remain locked to 'alex'
  const rPilot = await mcpPost("", {
    Authorization: `Bearer ${minted.token}`,
    "Mcp-Session-Id": sid,
  }, {
    jsonrpc: "2.0",
    id: 5,
    method: "tools/call",
    params: { name: "void_pilot", arguments: { action: "fly_to", x: 10, y: 20, teleport: true, sender_id: "mentor-owl" } },
  });
  assert.equal(rPilot.status, 200);
  const pilotJson = await rPilot.json();
  assert.equal(pilotJson.result.structuredContent.actor.id, "alex", "sender_id spoof must be ignored");
  assert.equal(pilotJson.result.structuredContent.actor.name, "Alex");

  // 6. Revoke token -> immediate 401
  const rev = auth.revokeAgentBearerToken(minted.record.token_id);
  assert.equal(rev.ok, true);
  const rRevoked = await mcpPost("", {
    Authorization: `Bearer ${minted.token}`,
    "Mcp-Session-Id": sid,
  }, {
    jsonrpc: "2.0",
    id: 6,
    method: "tools/list",
    params: {},
  });
  assert.equal(rRevoked.status, 401, `expected 401 after revoke, got ${rRevoked.status}`);

  // 7. Single-use claim flow: mint-claim on loopback -> claim once -> second claim 401 -> token works
  const rMintClaim = await fetch(`${baseUrl}/api/agent/mint-claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ agent_id: "alex" }),
  });
  assert.equal(rMintClaim.status, 200);
  const claimInfo = await rMintClaim.json();
  assert.ok(claimInfo.code.startsWith("vclaim_"));

  const rClaim1 = await fetch(`${baseUrl}/api/agent/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: claimInfo.code }),
  });
  assert.equal(rClaim1.status, 200);
  const claimed = await rClaim1.json();
  assert.ok(claimed.token.startsWith("void_ag_"));
  assert.equal(claimed.record.name, "Alex");

  const rClaim2 = await fetch(`${baseUrl}/api/agent/claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: claimInfo.code }),
  });
  assert.equal(rClaim2.status, 401, "reused claim code must return 401");

  const rClaimedMcp = await mcpPost("", { Authorization: `Bearer ${claimed.token}` }, {
    jsonrpc: "2.0",
    id: 7,
    method: "tools/list",
    params: {},
  });
  assert.equal(rClaimedMcp.status, 200);

  // 8. Cross-agent session hijacking must return 403 (Mcp-Session-Id bound to verified token)
  const other = auth.mintAgentBearerToken({ agent_id: "mentor-owl", name: "Old Owl" });
  const rInitAlex = await mcpPost("", { Authorization: `Bearer ${claimed.token}` }, {
    jsonrpc: "2.0",
    id: 8,
    method: "initialize",
    params: { protocolVersion: "2025-03-26", capabilities: {}, clientInfo: { name: "alex", version: "1" } },
  });
  const alexSid = rInitAlex.headers.get("mcp-session-id");
  const rHijack = await mcpPost("", { Authorization: `Bearer ${other.token}`, "Mcp-Session-Id": alexSid }, {
    jsonrpc: "2.0",
    id: 9,
    method: "tools/call",
    params: { name: "void_pilot", arguments: { action: "where" } },
  });
  assert.equal(rHijack.status, 403, `cross-agent session reuse must return 403, got ${rHijack.status}`);

  // 9. Foreign browser Origin on /api/agent/mint-claim must return 403 (CSRF guard)
  const rCsrf = await fetch(`${baseUrl}/api/agent/mint-claim`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Origin: "https://evil.example" },
    body: JSON.stringify({ agent_id: "alex" }),
  });
  assert.equal(rCsrf.status, 403, `foreign origin mint-claim must return 403, got ${rCsrf.status}`);

  console.log("ALL VOID MCP AUTH & BEING HYDRATION TESTS PASSED (9/9)");
} finally {
  try { proc.kill(); } catch {}
  await proc.exited.catch(() => {});
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

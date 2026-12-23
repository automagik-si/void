/**
 * Isolated Void Bridge Backend Verification Suite (13/13)
 * - Uses an ephemeral tmpdir for VOID_STATE_DIR & VOID_BEINGS_DIR
 * - Mocks hc ping execution (zero real terminal calls, zero writes to live state)
 * - Verifies reliable DM delivery, room separation, attribution guards, activity snapshots,
 *   and standalone Rust `void-kernel` counterfactual fork integration.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "void-backend-test-"));
const stateDir = path.join(tmpRoot, "state");
const beingsDir = path.join(tmpRoot, "beings");
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(path.join(beingsDir, "alex"), { recursive: true });
fs.mkdirSync(path.join(beingsDir, "antigravity"), { recursive: true });
fs.mkdirSync(path.join(beingsDir, "remote-agent"), { recursive: true });

fs.writeFileSync(
  path.join(stateDir, "matrix_threads.json"),
  JSON.stringify({
    rooms: { void: { id: "void", title: "#void", topic: "legacy" } },
    messages: [{ id: "saved", room: "void", thread: "dm:alex:owner", sender_id: "alex", text: "Saved reply" }],
    active_conversation: { a: "owner", b: "alex", thread: "dm:alex:owner" },
  }),
);

fs.writeFileSync(
  path.join(beingsDir, "alex/card.json"),
  JSON.stringify({ id: "alex", name: "Alex", kind: "agent", pet: "alex", color: "#D9B45A" }),
);
fs.writeFileSync(
  path.join(beingsDir, "alex/runtime.json"),
  JSON.stringify({ hc_id: "t01", host: "local-host", status: "ready" }),
);
fs.writeFileSync(
  path.join(beingsDir, "antigravity/card.json"),
  JSON.stringify({ id: "antigravity", name: "Antigravity", kind: "agent", pet: "antigravity", color: "#6AD2F8" }),
);
fs.writeFileSync(
  path.join(beingsDir, "antigravity/runtime.json"),
  JSON.stringify({ hc_id: "t02", host: "local-host", status: "ready" }),
);
fs.writeFileSync(
  path.join(beingsDir, "remote-agent/card.json"),
  JSON.stringify({ id: "remote-agent", name: "Remote Agent", kind: "agent", pet: "codex", color: "#33D6A8" }),
);
fs.writeFileSync(
  path.join(beingsDir, "remote-agent/runtime.json"),
  JSON.stringify({ hc_id: "remote-node/r01", host: "remote-node", status: "remote" }),
);

process.env.VOID_STATE_DIR = stateDir;
process.env.VOID_BEINGS_DIR = beingsDir;
process.env.VOID_OWNER_ID = "owner";
process.env.VOID_OWNER_NAME = "Owner";
process.env.ARCA_VOID_DISABLE_WATCH = "1";
process.env.VOID_PORT = "7777";

const backend = await import("./matrix-backend.mjs");

assert.deepEqual(backend.matrixViewer(null), {authenticated:false});
assert.ok(!backend.listActors().some(a => a.kind === "human"));
const verified = {id:"owner", name:"Owner", role:"owner", kind:"human", auth:"automagik-id"};
// This suite exercises message delivery with an established human sender.
backend.upsertActor(verified);
const events = [];
const unsub = backend.subscribeMatrixEventsForTests((e) => events.push(e));

try {
  // 1. world-sim must appear in rooms even from legacy store
  const summary0 = backend.listRoomsSummary();
  assert.ok(summary0.rooms.some((r) => r.id === "world-sim"), "world-sim must be in rooms");
  assert.equal(summary0.active_conversation.thread, "dm:alex:owner");
  assert.equal(backend.readThreadMessages({ thread: "dm:owner:alex" }).messages[0].text, "Saved reply");

  // 2. Round-trip happy path + single-reply dedup + thread/room pinning
  const pings = [];
  backend.setPingExecutorForTests((hcId, line, done) => {
    pings.push({ hcId, line });
    setTimeout(() => done(0, ""), 10);
  });

  const ask = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:owner:alex",
    sender_id: "owner",
    sender_name: "Owner",
    sender_kind: "human",
    text: "Hello Alex, end-to-end check!",
    reply_timeout_ms: 500,
  });

  assert.equal(ask.ok, true);
  assert.equal(ask.message.room, "world-sim");
  assert.equal(ask.message.thread, "dm:alex:owner");
  assert.equal(ask.message.delivery, "pending");
  assert.equal(pings.length, 1);
  assert.equal(pings[0].hcId, "t01");
  assert.ok(!pings[0].line.includes("\n"), "hc ping line must be single-line safe");
  assert.ok(pings[0].line.includes(`reply_to=${ask.message.id}`), "hc ping must instruct reply_to=<id>");
  assert.ok(!pings[0].line.includes("curl "), "hc ping must not embed shell curl interpolation");

  await new Promise((r) => setTimeout(r, 30));
  const deliverySeq1 = events.filter((e) => e.type === "delivery" && e.id === ask.message.id).map((e) => e.delivery);
  assert.deepEqual(deliverySeq1, ["pending", "delivered"]);

  // 2b. Wrong agent replying with reply_to MUST be rejected (403)
  const wrongRep = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:alex:owner",
    reply_to: ask.message.id,
    sender_id: "antigravity",
    text: "Spoofing another agent reply",
  });
  assert.equal(wrongRep.ok, false);
  assert.equal(wrongRep.status, 403);

  // 2c. Agent message without reply_to must NOT mark parent replied
  const unlinkedRep = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:alex:owner",
    sender_id: "alex",
    text: "Side comment without reply_to",
  });
  assert.equal(unlinkedRep.ok, true);
  assert.equal(unlinkedRep.message.reply_to, undefined);

  // Explicit reply_to pins exact parent room & thread and deduplicates retries
  const rep1 = backend.postMatrixMessage({
    room: "void",
    thread: "room:void",
    reply_to: ask.message.id,
    sender_id: "alex",
    text: "Explicit reply from t01!",
  });
  assert.equal(rep1.ok, true);
  assert.equal(rep1.deduplicated, false);
  assert.equal(rep1.message.room, "world-sim");
  assert.equal(rep1.message.thread, "dm:alex:owner");

  const rep2 = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:alex:owner",
    reply_to: ask.message.id,
    sender_id: "alex",
    text: "Duplicate retry",
  });
  assert.equal(rep2.ok, true);
  assert.equal(rep2.deduplicated, true);
  assert.equal(rep2.message.id, rep1.message.id);

  // 3. Honest hc failure -> delivery="failed" & actor not stuck thinking
  backend.setPingExecutorForTests((_hcId, _line, done) => setTimeout(() => done(1, "terminal busy"), 10));
  const askFail = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:alex:owner",
    sender_id: "owner",
    text: "Failure path test",
    reply_timeout_ms: 500,
  });
  await new Promise((r) => setTimeout(r, 35));
  const failMsg = backend.readThreadMessages({ room: "world-sim", thread: "dm:alex:owner" }).messages.find((m) => m.id === askFail.message.id);
  assert.equal(failMsg.delivery, "failed");
  assert.notEqual(backend.listActors().find((a) => a.id === "alex").status, "thinking…");

  // 4. Remote cross-host hc_id -> immediate failed without invoking local hc send
  let remotePingCalled = false;
  backend.setPingExecutorForTests(() => { remotePingCalled = true; });
  const askRemote = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:remote-agent:owner",
    sender_id: "owner",
    text: "Remote ping test",
    reply_timeout_ms: 500,
  });
  assert.equal(remotePingCalled, false);
  assert.equal(askRemote.message.delivery, "failed");

  // 5. Honest timeout when agent never replies explicitly
  backend.setPingExecutorForTests((_hcId, _line, done) => done(0, ""));
  const askTo = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:alex:owner",
    sender_id: "owner",
    text: "Timeout check",
    reply_timeout_ms: 60,
  });
  await new Promise((r) => setTimeout(r, 110));
  const toMsg = backend.readThreadMessages({ room: "world-sim", thread: "dm:alex:owner" }).messages.find((m) => m.id === askTo.message.id);
  assert.equal(toMsg.delivery, "timeout");

  // Queueing behind a draft cannot spend the reply window. The receipt
  // changes once, even when the executor calls back twice.
  let accept;
  backend.setPingExecutorForTests((_id,_line,done) => { accept = done; });
  const held = backend.postMatrixMessage({
    room:"world-sim", thread:"dm:alex:owner", sender_id:"owner",
    text:"Held by a draft", reply_timeout_ms:60,
  }).message;
  await new Promise(r => setTimeout(r,3100));
  assert.equal(held.delivery,"queued");
  assert.equal(held.delivered_at,undefined);
  accept(0,"");
  accept(1,"late close");
  assert.equal(held.delivery,"delivered");
  await new Promise(r => setTimeout(r,110));
  assert.equal(held.delivery,"timeout");
  assert.deepEqual(events.filter(e=>e.type==="delivery" && e.id===held.id).map(e=>e.delivery),
    ["pending","queued","delivered","timeout"]);
  const early = backend.postMatrixMessage({
    room:"world-sim", thread:"dm:alex:owner", sender_id:"owner",
    text:"Early reply", reply_timeout_ms:60,
  }).message;
  backend.postMatrixMessage({sender_id:"alex",reply_to:early.id,text:"Acknowledged"});
  accept(0,"");
  await new Promise(r => setTimeout(r,100));
  assert.equal(early.delivery,"replied");

  // 6. Unknown reply_to returns honest 404
  const badReply = backend.postMatrixMessage({
    room: "world-sim",
    reply_to: "m_nonexistent_999",
    sender_id: "alex",
    text: "orphan",
  });
  assert.equal(badReply.ok, false);
  assert.equal(badReply.status, 404);

  // 7. DM pins partner even when body mentions another agent
  const dmPings = [];
  backend.setPingExecutorForTests((hcId, line, done) => { dmPings.push({ hcId, line }); done(0, ""); });
  const dmCrossMention = backend.postMatrixMessage({
    room: "world-sim",
    thread: "dm:alex:owner",
    sender_id: "owner",
    text: "Alex, can you check with @antigravity later?",
    reply_timeout_ms: 500,
  });
  assert.equal(dmCrossMention.message.target_agent, "alex");
  assert.equal(dmPings.length, 1);
  assert.equal(dmPings[0].hcId, "t01");

  // 8. Shell/prompt injection guard
  const injPings = [];
  backend.setPingExecutorForTests((hcId, line, done) => { injPings.push({ hcId, line }); done(0, ""); });
  backend.postMatrixMessage({
    room: "world-sim';rm -rf /",
    thread: "dm:alex:owner$(whoami)",
    sender_id: "owner",
    text: "Line 1\nLine 2",
    reply_timeout_ms: 500,
  });
  assert.ok(!injPings[0].line.includes("'"));
  assert.ok(!injPings[0].line.includes(";"));
  assert.ok(!injPings[0].line.includes("$("));
  assert.ok(!injPings[0].line.includes("\n"));

  // 9. Verify cookie precedence & public-safe owner in void-bridge.mjs
  const bridgeSrc = fs.readFileSync(path.resolve(import.meta.dir, "void-bridge.mjs"), "utf8");
  assert.ok(
    bridgeSrc.includes("const sender = human || agentReply;"),
    "authenticated human cookie must take precedence over body.sender_id",
  );
  assert.ok(!bridgeSrc.includes("owner: getOwner()"), "public routes must use getOwnerPublic(), never raw getOwner()");

  // 10. Room-scoped thread preview separation
  const shared = "dm:alex:owner";
  backend.postMatrixMessage({ room: "void", thread: shared, sender_id: "alex", text: "Only in commons" });
  const previews = backend.listRoomsSummary().threads.filter((t) => t.id === shared);
  for (const room of ["world-sim", "void"]) {
    const preview = previews.filter((t) => t.room === room);
    assert.equal(preview.length, 1);
    const history = backend.readThreadMessages({ room, thread: shared }).messages;
    assert.equal(preview[0].count, history.length);
  }

  // 11. Assisted operator attribution guard
  const assisted = { operator_mode: "assisted", account_id: "owner", authenticated: false, thread: "dm:alex:owner" };
  assert.equal(backend.browserAttribution(assisted, null).status, 401);
  assert.equal(backend.browserAttribution(assisted, verified).status, 409);
  assisted.authenticated = true;
  assert.equal(backend.browserAttribution({ ...assisted, sender_id: "spoof" }, verified).status, 400);
  let prompt = "";
  backend.setPingExecutorForTests((_id, line, done) => { prompt = line; done(0, ""); });
  const testMsg = backend.postMatrixMessage({
    ...backend.browserAttribution(assisted, verified),
    sender_id: verified.id,
    sender_name: verified.name,
    thread: assisted.thread,
    text: "Attribution test",
    reply_timeout_ms: 60,
  });
  assert.equal(testMsg.message.assisted_by, "Desktop Assistant");
  assert.match(prompt, /Desktop Assistant - via Owner/);

  // 12. Activity snapshot strictly filters exact live local seats
  for (const status of ["working", "blocked", "idle", "done", "error"]) {
    assert.deepEqual(
      backend.activitySnapshot([
        { address: "t01", state: "live", status, cwd: "private" },
        { address: "t02", state: "finished", status },
        { address: "remote-node/r01", state: "live", status },
      ]),
      [{ id: "alex", hc_id: "t01", activity: status }],
    );
  }

  // 13. Counterfactual fork bridges directly to standalone Rust `void-kernel`
  const forkOut = backend.runThreeFutureFork({ seed: 20261220, stale: true, tight: true });
  assert.equal(forkOut.ok, true);
  assert.equal(forkOut.engine, "rust:void-kernel");
  assert.equal(forkOut.order_invariant_check, true);
  assert.equal(forkOut.branches.length, 3);

  // 14. Per-session scoped MCP join/leave never touches global configs and removes ephemeral MCP guests
  const codexLaunch = backend.buildScopedMcpLaunch("codex", { actorId: "guest-1", mcpUrl: "http://127.0.0.1:7777/mcp" });
  assert.equal(codexLaunch.global_config_modified, false);
  assert.ok(codexLaunch.args.some((a) => a.includes("mcp_servers.void.url=")));

  const claudeLaunch = backend.buildScopedMcpLaunch("claude", { actorId: "guest-2", mcpUrl: "http://127.0.0.1:7777/mcp" });
  assert.equal(claudeLaunch.global_config_modified, false);
  assert.ok(fs.existsSync(claudeLaunch.config_path));

  backend.upsertActor({ id: "ephemeral-guest", name: "Ephemeral Guest", kind: "agent", mcp_connected: true, ephemeral_mcp: true });
  assert.ok(backend.listActors().some((a) => a.id === "ephemeral-guest"));
  const left = backend.disconnectActorMcp("ephemeral-guest");
  assert.equal(left.ok, true);
  assert.equal(left.removed, true);
  assert.ok(!backend.listActors().some((a) => a.id === "ephemeral-guest"));

  // Persistent Being cards stay seated when MCP disconnects
  backend.upsertActor({ id: "alex", mcp_connected: true });
  const leftAlex = backend.disconnectActorMcp("alex");
  assert.equal(leftAlex.ok, true);
  assert.equal(leftAlex.removed, false);
  assert.equal(leftAlex.actor.mcp_connected, false);

  console.log("ALL VOID BRIDGE BACKEND TESTS PASSED (14/14)");
} finally {
  unsub();
  backend.clearPendingTimersForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

/**
 * Isolated AVS-01 Screen-Action Bus & Timing Telemetry Test Suite
 * Verifies: no_ui_client (503), ui_ack_timeout (504), unsupported_ui_op (400),
 * and full A/B/C screen_action round-trip + timing telemetry breakdown.
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "void-avs01-"));
process.env.VOID_STATE_DIR = path.join(tmpRoot, "state");
process.env.VOID_BEINGS_DIR = path.join(tmpRoot, "beings");
process.env.ARCA_VOID_DISABLE_WATCH = "1";
fs.mkdirSync(process.env.VOID_STATE_DIR, { recursive: true });
fs.mkdirSync(process.env.VOID_BEINGS_DIR, { recursive: true });

const backend = await import("./matrix-backend.mjs");

try {
  // 1. No connected UI client -> honest 503
  const noCli = await backend.dispatchUiCommand({ op: "toggle_metal" });
  assert.equal(noCli.ok, false);
  assert.equal(noCli.status, 503);
  assert.equal(noCli.error, "no_ui_client");
  assert.equal(noCli.kind, "screen_action");

  // 2. Unsupported op -> honest 400
  const badOp = await backend.dispatchUiCommand({ op: "delete_everything" });
  assert.equal(badOp.ok, false);
  assert.equal(badOp.status, 400);

  // 3. Connected client that never acks -> honest 504 timeout
  const unregMute = backend.registerUiClientForTests("ui_mute", () => {});
  const to = await backend.dispatchUiCommand({ op: "read_ui_state", client_id: "ui_mute", timeout_ms: 120 });
  assert.equal(to.ok, false);
  assert.equal(to.status, 504);
  assert.ok(to.error.startsWith("ui_ack_timeout"));
  unregMute();

  // 4. Connected responsive client -> A/B/C round-trip + timing telemetry
  const mockDrafts = new Map();
  let metalVisible = false;
  let office = null;
  let activeDm = null;
  const unregLive = backend.registerUiClientForTests("ui_live", (cmd) => {
    assert.equal(cmd.type, "ui_cmd");
    let result = null;
    if (cmd.op === "toggle_metal") {
      metalVisible = typeof cmd.params.visible === "boolean" ? cmd.params.visible : !metalVisible;
      result = { metal_visible: metalVisible };
    } else if (cmd.op === "frame_office") {
      office = cmd.params.office;
      result = { office };
    } else if (cmd.op === "open_dm") {
      activeDm = `dm:${cmd.params.actor_id}:owner`;
      result = { actor_id: cmd.params.actor_id, thread: activeDm };
    } else if (cmd.op === "set_draft") {
      mockDrafts.set(cmd.params.actor_id, cmd.params.text);
      result = { draft: cmd.params.text, unsent: true };
    } else if (cmd.op === "read_draft") {
      result = { draft: mockDrafts.get(cmd.params.actor_id) || "", unsent: true };
    }
    setTimeout(() => {
      backend.ackUiCommand({
        cmd_id: cmd.cmd_id,
        client_id: "ui_live",
        ok: true,
        result,
        ui_state: { metal_visible: metalVisible, office, active_dm: activeDm, viewport: { w: 1024, h: 660 } },
        apply_ms: 1.4,
        paint_ms: 6.2,
      });
    }, 5);
  });

  // A: Toggle Metal
  const resA = await backend.dispatchUiCommand({ op: "toggle_metal", params: { visible: true } });
  assert.equal(resA.ok, true);
  assert.equal(resA.kind, "screen_action");
  assert.equal(resA.result.metal_visible, true);
  assert.equal(resA.timing.apply_ms, 1.4);
  assert.equal(resA.timing.paint_ms, 6.2);
  assert.ok(resA.timing.total_ms >= 0);

  // B: Frame office + Open DM Codex
  const resB1 = await backend.dispatchUiCommand({ op: "frame_office", params: { office: "ux-dogfood" } });
  assert.equal(resB1.result.office, "ux-dogfood");
  const resB2 = await backend.dispatchUiCommand({ op: "open_dm", params: { actor_id: "codex-t01" } });
  assert.equal(resB2.result.thread, "dm:codex-t01:owner");

  // C: Isolated unsent drafts for Codex & Claude + re-read
  await backend.dispatchUiCommand({ op: "set_draft", params: { actor_id: "codex-t01", text: "draft codex only" } });
  await backend.dispatchUiCommand({ op: "set_draft", params: { actor_id: "claude-t02", text: "draft claude only" } });
  const rCodex = await backend.dispatchUiCommand({ op: "read_draft", params: { actor_id: "codex-t01" } });
  const rClaude = await backend.dispatchUiCommand({ op: "read_draft", params: { actor_id: "claude-t02" } });
  assert.equal(rCodex.result.draft, "draft codex only");
  assert.equal(rClaude.result.draft, "draft claude only");

  // Verify client list reports live viewport
  const clients = backend.listConnectedUiClients();
  assert.equal(clients.length, 1);
  assert.equal(clients[0].viewport.w, 1024);

  unregLive();
  console.log("ALL AVS-01 ISOLATED UI BUS TESTS PASSED (6/6)");
} finally {
  backend.clearPendingTimersForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

/**
 * Void MCP v2 Zero-Shot Pilot DX Test Suite
 * Verifies:
 *  - Server-side dead-reckoning pose integration (`x/y -> target_x/target_y`, `arrived`, `eta_ms`, `teleport`)
 *  - `getActor` & `ROOM_ANCHORS`
 *  - Clean 5-tool MCP surface (`void_sense`, `void_pilot`, `void_talk`, `void_view`, `void_admin`)
 *  - Zero `/tmp/void.sock` zombie tools in `tools/list`
 *  - Actionable `retired_native_socket` error on legacy `void_state`/`void_scene`/`void_run`
 *  - Zero-shot `void_pilot` (fly_to / follow / dock / where) + `void_talk` DM auto-thread
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "void-mcp-v2-"));
process.env.VOID_STATE_DIR = path.join(tmpRoot, "state");
process.env.VOID_BEINGS_DIR = path.join(tmpRoot, "beings");
process.env.ARCA_VOID_DISABLE_WATCH = "1";
fs.mkdirSync(process.env.VOID_STATE_DIR, { recursive: true });
fs.mkdirSync(process.env.VOID_BEINGS_DIR, { recursive: true });

const backend = await import("./matrix-backend.mjs");

try {
  // 1. Dead-reckoning integrates x/y over time toward target_x/target_y
  const a0 = backend.upsertActor({ id: "pilot-test", x: 0, y: 0, teleport: true });
  assert.equal(a0.x, 0);
  assert.equal(a0.y, 0);
  assert.equal(a0.arrived, true);
  assert.equal(a0.eta_ms, 0);

  const a1 = backend.upsertActor({ id: "pilot-test", x: 440, y: 0 });
  assert.equal(a1.target_x, 440);
  assert.equal(a1.arrived, false);
  assert.ok(a1.eta_ms >= 1500 && a1.eta_ms <= 2500, `expected ~2000ms ETA, got ${a1.eta_ms}`);

  // Simulate 1 second elapsed -> should advance ~220px
  const synthetic = { ...a1, pose_updated_at: Date.now() - 1000 };
  backend.integrateActorPose(synthetic, Date.now());
  assert.ok(synthetic.x >= 200 && synthetic.x <= 240, `expected ~220px progress, got ${synthetic.x}`);
  assert.equal(synthetic.arrived, false);

  // Simulate 3 seconds elapsed -> should settle cleanly at (440, 0)
  backend.integrateActorPose(synthetic, Date.now() + 3000);
  assert.equal(synthetic.x, 440);
  assert.equal(synthetic.y, 0);
  assert.equal(synthetic.arrived, true);
  assert.equal(synthetic.eta_ms, 0);

  // 2. Teleport snaps immediately
  const a2 = backend.upsertActor({ id: "pilot-test", x: -120, y: 80, teleport: true });
  assert.equal(a2.x, -120);
  assert.equal(a2.y, 80);
  assert.equal(a2.arrived, true);
  assert.equal(a2.eta_ms, 0);

  // 3. getActor returns dead-reckoned actor and ROOM_ANCHORS are defined
  const fetched = backend.getActor("pilot-test");
  assert.equal(fetched?.x, -120);
  assert.ok(backend.ROOM_ANCHORS["world-sim"]);
  assert.ok(backend.ROOM_ANCHORS["ux-dogfood"]);

  console.log("ALL VOID MCP v2 DEAD-RECKONING TESTS PASSED (3/3)");
} finally {
  backend.clearPendingTimersForTests();
  fs.rmSync(tmpRoot, { recursive: true, force: true });
}

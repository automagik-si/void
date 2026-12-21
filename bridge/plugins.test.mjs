import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createPluginHost } from "./plugins.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-plugins-test-"));
const pluginsDir = path.resolve(import.meta.dir, "..", "plugins");
const events = [];

try {
  const host = await createPluginHost({
    pluginsDir,
    stateDir: tmpDir,
    onEvent: (e) => events.push(e),
  });

  // 1. Auto-discovers plugins/alexandria-voice with all 3 capabilities enabled by default
  const list = host.list();
  const v = list.find((p) => p.id === "alexandria-voice");
  assert.ok(v, "alexandria-voice plugin must be discovered");
  assert.equal(v.enabled, true);
  assert.deepEqual(v.capabilities, { stt: true, tts: true, voice: true });

  // 2. Toggle single capability (`tts`) OFF -> persisted + blocks /api/voice/speak with 403
  const offTts = host.toggle({ id: "alexandria-voice", capability: "tts", value: false });
  assert.equal(offTts.ok, true);
  assert.equal(host.isEnabled("alexandria-voice", "tts"), false);
  assert.equal(host.isEnabled("alexandria-voice", "stt"), true);

  const reqSpeak = new Request("http://127.0.0.1:7777/api/voice/speak", {
    method: "POST",
    body: JSON.stringify({ text: "hello" }),
  });
  const resp = await host.handleHttp(reqSpeak, new URL(reqSpeak.url), {
    corsHeaders: {},
    interactive: false,
    human: null,
    loginRequired: () => new Response(null, { status: 401 }),
    broadcast: () => {},
  });
  assert.equal(resp.status, 403);
  const body = await resp.json();
  assert.equal(body.error, "plugin_disabled: alexandria-voice.tts");

  // 3. Toggle entire plugin OFF -> all capabilities report false and persist across reloads
  host.toggle({ id: "alexandria-voice", enabled: false });
  assert.equal(host.isEnabled("alexandria-voice"), false);
  assert.equal(host.isEnabled("alexandria-voice", "stt"), false);
  assert.equal(host.isEnabled("alexandria-voice", "voice"), false);

  const reloaded = await createPluginHost({ pluginsDir, stateDir: tmpDir });
  assert.equal(reloaded.isEnabled("alexandria-voice"), false);
  assert.ok(events.length >= 2, "toggles must emit live SSE events");

  console.log("ALL VOID MODULAR PLUGIN TESTS PASSED (3/3)");
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

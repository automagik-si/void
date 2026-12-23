import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { createPluginHost } from "./plugins.mjs";
import { createThings } from "./things.mjs";

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-plugins-test-"));
const pluginsDir = path.resolve(import.meta.dir, "..", "plugins");
const events = [];
// The voice that speaks is asleep.
const asked = [], asleep = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(req) { asked.push([new URL(req.url).pathname, (await req.json()).model]); return new Response("starting", { status: 503 }); } });
Object.assign(process.env, { ALEXANDRIA_BASE_URL: asleep.url.origin, ALEX_API_KEY: "made-up" });
delete process.env.VOID_TTS_MODEL;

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

  // Nothing wakes the voice but a reply that is to be spoken, once; and it says in words that it does not come
  assert.deepEqual(asked, []);
  const silent = await host.get("alexandria-voice").synthesizeSpeech("Good morning.");
  assert.deepEqual([silent.ok, asked], [false, [["/audio/speech", "alex-tts"]]]);
  assert.match(silent.message, /takes about four minutes to wake.+The words are in the chat/);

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
  asleep.stop(true);
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

// ---- A plugin brings kinds, a face file that is followed, a thing made once, and what is live about them ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-bring-"));
  const folder = path.join(at, "plugins", "shelf");
  fs.mkdirSync(folder, { recursive: true });
  const face = (words) => `export default function Face() { return <p>${words}</p>; }`;
  const write = (words) => fs.writeFileSync(path.join(folder, "face.tsx"), words);
  write(face("one"));
  fs.writeFileSync(path.join(folder, "plugin.mjs"), `export default {
    id: "shelf",
    kinds: { shelf: { label: "Shelf", private: true, face: "face.tsx", schema: { type: "object" } }, open: {} },
    things: [{ id: "top", kind: "shelf", data: { title: "Top" } }, { id: "plain", kind: "open", data: {} }],
    live: ({ agents, terminals }) => ({ top: { agents: agents.length, terminals: terminals?.length ?? null }, plain: { agents } }),
  };`);
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld() });
  const host = await createPluginHost({ pluginsDir: path.join(at, "plugins"), stateDir: at });
  let reads = 0, open = false;
  const lives = new Map();
  const setLive = things.setLive;
  things.setLive = (id, now) => { lives.set(id, now); setLive(id, now); };
  await host.bring({ things, crew: { list: async () => [{ id: "a" }] }, terminals: async () => { reads++; return []; }, watched: () => open, every: 60_000, settle: 20 });
  const until = async (ok, what) => { for (const end = Date.now() + 5000; !ok(); await Bun.sleep(10)) assert.ok(Date.now() < end, what); };

  assert.deepEqual([things.kind("shelf").private, things.kind("shelf").registered_by, things.kind("shelf").face], [true, "owner", face("one")]);
  assert.equal(things.get("top").data.title, "Top");
  // Live goes only onto private things, and terminals are not read while nobody looks or asks.
  assert.deepEqual([lives.get("top"), lives.has("plain"), reads], [{ agents: 1, terminals: null }, false, 0]);
  await things.tool("thing_get", { kind: "shelf" }, "copilot");
  await things.tool("thing_get", { kind: "shelf" }, "copilot");
  assert.deepEqual([reads, lives.get("top")], [1, { agents: 1, terminals: 0 }], "read once for the copilot, then kept");

  // What the person changed stays; the face file is followed; a face that cannot be read is refused.
  await things.put({ id: "top", data: { title: "Mine" } });
  write(face("two"));
  await until(() => things.kind("shelf").face === face("two"), "the new face was not defined");
  const version = things.kind("shelf").version;
  write("export default function Face() {");
  await Bun.sleep(300);
  assert.deepEqual([things.kind("shelf").face, things.kind("shelf").version], [face("two"), version]);
  write(face("three"));
  await until(() => things.kind("shelf").face === face("three"), "the mended face was not defined");

  // Off: nothing live and nothing followed. On again: the same things, not written over.
  host.toggle({ id: "shelf", enabled: false });
  await until(() => lives.get("top") === null, "live was not cleared");
  write(face("four"));
  await Bun.sleep(300);
  assert.equal(things.kind("shelf").face, face("three"));
  host.toggle({ id: "shelf", enabled: true });
  await until(() => things.kind("shelf").face === face("four") && lives.get("top"), "it did not come back");
  assert.equal(things.get("top").data.title, "Mine");

  // A newer version that says "no face" takes away the one the world still has, and defines it only once.
  fs.mkdirSync(path.join(at, "next"));
  fs.cpSync(folder, path.join(at, "next", "shelf"), { recursive: true });
  const file = path.join(at, "next", "shelf", "plugin.mjs");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace('face: "face.tsx"', "face: null"));
  const next = await createPluginHost({ pluginsDir: path.join(at, "next"), stateDir: at });
  const bring = () => next.bring({ things, watched: () => false, every: 60_000, settle: 20 });
  await bring();
  assert.equal(things.kind("shelf").face, undefined);
  const bare = things.kind("shelf").version;
  await bring();
  assert.equal(things.kind("shelf").version, bare);
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- The work board: short names for people, and only subagents as other work ----
{
  const { createLive } = await import("../plugins/work-board/plugin.mjs");
  const term = (id, title, more) => ({ id, title, state: "done", where: "", project: "", ...more });
  const agents = [{ id: "a1", title: "Do the thing at length", state: "working", report: null }];
  const tasks = [
    { id: "named", data: { state: "now", agent: [{ id: "t01", as: "Installer" }, { id: "a1", as: "Helper" }, "t02", "t03", "t04", "t09"] }, updated_at_ms: 0 },
    { id: "mine", data: { state: "now", agent: "t05" }, updated_at_ms: 0 },
    { id: "gone", data: { state: "now", agent: { id: "No such agent", as: "Nobody" } }, updated_at_ms: 0 },
  ];
  const terminals = [term("t01", "void-brainstorm-claude"), term("t02", "akasha / 1"), term("t03", "Alex / Alex Lead"), term("t04", "repos / Alex-void agent"), term("t05", "void-copilot-claude", { state: "working" })];
  const out = createLive()({ things: () => tasks, agents, terminals });
  assert.deepEqual(out.named.agents.map((a) => [a.title, a.as]), [["void-brainstorm-claude", "Installer"], ["Do the thing at length", "Helper"], ["akasha", undefined], ["Alex Lead", undefined], ["repos / Alex-void agent", undefined], ["t09", undefined]]);
  assert.equal(out.named.agents.at(-1).state, "closed");
  assert.equal(out.mine.agents[0].id, "t05", "a named terminal shows");
  assert.equal(out.work.stale.find((s) => s.id === "gone").why, "no agent or terminal is called No such agent");
}

// ---- What a plugin writes to the world does not call it again ----
{
  const at = fs.mkdtempSync(path.join(os.tmpdir(), "void-keep-"));
  fs.mkdirSync(path.join(at, "plugins", "diary"), { recursive: true });
  fs.writeFileSync(path.join(at, "plugins", "diary", "plugin.mjs"), `let n = 0;
export default { id: "diary", name: "Diary", kinds: { page: {} }, keep: async ({ things }) => { await things.put({ id: "today", kind: "page", data: { n: ++n } }); } };`);
  const world = createWorld(), things = createThings({ kernelUrl: "http://world", fetch: world });
  const host = await createPluginHost({ pluginsDir: path.join(at, "plugins"), stateDir: at });
  await host.bring({ things, beat: 200, crew: { list: async () => { await Bun.sleep(5); return []; } } });
  await Bun.sleep(1100);
  const written = things.get("today")?.version;
  assert.ok(written >= 2 && written <= 7, `written ${written} times in 1.1 s, asked every 0.2 s`);
  fs.rmSync(at, { recursive: true, force: true });
}

// ---- The work board's live join ----
{
  const { createLive } = await import("../plugins/work-board/plugin.mjs");
  let now = 1000;
  const live = createLive({ now: () => now });
  const task = (id, data, updated_at_ms = 500) => ({ id, data: { state: "now", ...data }, updated_at_ms });
  const agent = (id, state, more) => ({ id, title: `Do ${id}`, state, report: null, ...more });
  const term = (id, state) => ({ id, title: `T ${id}`, state, where: "site", project: "site", screen: "secret" });
  let tasks = [
    task("byTitle", { agent: "Do a1" }), task("ended", { agent: "a2" }), task("nobody", {}), task("lost", { agent: "Gone agent" }),
    task("busy", { agent: "t01" }), task("idle", { agent: "mac/t02" }), task("closed", { agent: "t09" }), task("later", { agent: "t03", state: "later" }),
  ];
  const see = (terminals) => live({ things: () => tasks, agents: [agent("a1", "working", { report: "x".repeat(3000) }), agent("a2", "done"), agent("a3", "quiet"), agent("a4", "failed")], terminals });
  let out = see([term("t01", "working"), term("mac/t02", "idle"), term("t03", "done"), term("t04", "working"), term("t05", "idle")]);
  assert.equal(out.byTitle.agents[0].report.length, 2000);
  assert.deepEqual(out.busy.agents[0], { id: "t01", title: "T t01", state: "working", where: "site", project: "site", terminal: true }, "nothing else of a terminal");
  assert.deepEqual(out.work.agents.map((a) => a.id), ["a3"], "a subagent at work on no task; never a terminal");
  assert.deepEqual(out.work.stale.map((s) => s.id), ["ended", "nobody", "lost", "idle", "closed"]);
  // Several on one task: it is only in doubt when none of them is at work.
  tasks = [...tasks, task("pair", { agent: ["a2", "t04"] }), task("both", { agent: ["a2", "t05"] })];
  now = 1500;
  out = see([term("t04", "working"), term("t05", "idle")]);
  assert.deepEqual([out.pair.agents.map((a) => a.id), out.work.stale.some((s) => s.id === "pair")], [["a2", "t04"], false]);
  assert.equal(out.work.stale.find((s) => s.id === "both").why, "its agent ended: done; terminal t05 is idle");
  // Whoever wrote the task after its terminal stopped knew of it; one that worked again and stopped is news.
  tasks = tasks.map((t) => (t.id === "idle" ? { ...t, updated_at_ms: 2000 } : t));
  now = 3000;
  assert.ok(!see([term("mac/t02", "idle")]).work.stale.some((s) => s.id === "idle"));
  see([term("mac/t02", "working")]);
  now = 4000;
  assert.ok(see([term("mac/t02", "done")]).work.stale.some((s) => s.id === "idle"));
  // When terminals cannot be read, nothing is claimed about them.
  assert.ok(!see(null).work.stale.some((s) => ["busy", "idle", "closed"].includes(s.id)));
}

// ---- What a face asks for is done by the plugin that brought its kind ----
{
  const { createThings } = await import("./things.mjs");
  const { createWorld } = await import("../web/app/checks/world.mjs");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-plugins-act-"));
  const bring = async (stateDir) => { const things = createThings({ kernelUrl: "http://world", fetch: world }); const host = await createPluginHost({ pluginsDir, stateDir }); await host.bring({ things }); return { things, host }; };
  const world = createWorld();
  const { things, host } = await bring(dir);
  const days = (n, from = "all-charts") => things.act({ from, id: from, name: "days", args: { days: n } });
  const title = things.get("all-charts").data.title;
  assert.equal(things.get("all-charts").data.days, 7);
  assert.deepEqual(await days(30), { ok: true });
  assert.deepEqual([things.get("all-charts").data.days, things.get("all-charts").data.title], [30, title], "only what was asked changes");
  assert.equal((await days(12)).ok, false, "a time nobody offers is refused");
  const again = await bring(dir);
  assert.equal(again.things.get("all-charts").data.days, 30, "and it is remembered after a new start");
  assert.ok(things.isPrivate("chart") && things.isPrivate("charts"), "what the work costs is the owner's alone");
  host.toggle({ id: "charts", enabled: false });
  assert.equal((await days(1)).ok, false, "a plugin that is off does nothing");
  fs.rmSync(dir, { recursive: true, force: true });
}
console.log("plugins bring things: ok");

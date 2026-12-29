/** Words that come while the copilot's program asks something: kept in order, handed over once, and never an answer to it. `bun bridge/words-wait.test.mjs` */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCopilotStream } from "./copilot-stream.mjs";
import { createCopilotManager } from "./copilot.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-words-")), pause = (ms) => new Promise((r) => setTimeout(r, ms));
const DIALOG = { ok: false, error: "terminal is waiting on a dialog (typing would answer its dialog)" };
let failed = 0;
async function part(what, run) { try { await run(); console.log(`ok   ${what}`); } catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.split("\n").slice(0, 6).join(" ")}`); } }
/** The real engine; the terminal is made up. `t.asks(true)` puts a question on it, and like `hc` it refuses words then. */
function terminal(more = {}) {
  const t = { typed: [], tries: 0, asking: false, on: null, lists: [] };
  t.factory = (_, on) => { t.on = on; return { open: async () => ({ ok: true }), send: async (text) => { t.tries++; if (t.asking) return DIALOG; t.typed.push(text); return { ok: true }; }, interrupt: async () => {}, close() {}, position: () => ({ path: "log", offset: 0 }), trimLog() {} }; };
  t.asks = (is, tell = true) => { t.asking = is; if (tell) t.on.onStatus(is ? "blocked" : "working"); };
  t.stream = (options = {}) => createCopilotStream({ terminalFactory: t.factory, onHeld: (list) => t.lists.push(list.length), retryMs: 60, ...options, ...more });
  return t;
}
const CFG = { copilotId: "claude", conversationId: "s1" };

try {
  await part("words that come during a question go in after it, in order and once", async () => {
    const t = terminal(), s = t.stream();
    s.start(CFG); t.asks(true);
    const first = s.sendTurn("one"), second = s.sendTurn("two");
    await pause(150);
    assert.deepEqual([t.typed, t.lists.at(-1)], [[], 2]);
    assert.equal(s.getActivity().label, "Waiting for an answer");
    t.asks(false); s.sendTurn("three"); // said while the first ones are on their way in
    assert.deepEqual([await Promise.race([first.sent, pause(500)]), await Promise.race([second.sent, pause(500)])], [{ ok: true }, { ok: true }], "who waited hears that they arrived");
    await pause(150);
    assert.deepEqual([t.typed, t.lists.at(-1)], [["one", "two", "three"], 0]);
  });
  await part("a refusal that comes before the news of the question keeps them too, and they are tried again", async () => {
    const t = terminal(), s = t.stream();
    s.start(CFG); t.asks(true, false);
    s.sendTurn("one"); await pause(20); t.asks(false, false); await pause(200);
    assert.deepEqual(t.typed, ["one"]);
  });
  await part("a question straight after the first one stops the rest, and nothing is lost or doubled", async () => {
    const t = terminal(), s = t.stream();
    s.start(CFG); t.asks(true); s.sendTurn("one"); s.sendTurn("two");
    t.asks(false); t.asks(true); await pause(20); t.asks(false); await pause(150);
    assert.deepEqual(t.typed, ["one", "two"]);
  });

  await part("beginning again on the terminal it follows already does not close it, and keeps what waits", async () => {
    let made = 0; const closed = [], t = terminal(), one = t.factory;
    t.factory = (...a) => { made++; return { ...one(...a), close: (how) => closed.push(how) }; };
    const s = createCopilotStream({ terminalFactory: t.factory, retryMs: 60 }), cfg = { ...CFG, termName: "void-copilot-claude" };
    s.start(cfg); t.asks(true); s.sendTurn("two");
    s.start({ ...cfg, held: [{ turn: "one", ids: [] }, { turn: "two", ids: [] }] });
    assert.deepEqual([made, closed], [1, []]);
    t.asks(false); await pause(150);
    assert.deepEqual(t.typed, ["one", "two"]);
    s.start({ ...cfg, conversationId: "s2" });
    assert.deepEqual([made, closed.at(-1)], [2, { kill: true }], "another conversation is another matter");
    s.leave();
  });

  // The manager: what the person sees at their words, and a restart of the bridge in between
  const boot = (t, name, events = [], onHeld) => createCopilotManager({ onHeld, stateDir: path.join(dir, name), repoRoot: dir, kernelUrl: "http://127.0.0.1:1", ask: async () => { throw new Error("no kernel"); }, onEvent: (e) => events.push(e), streamFactory: (on) => t.stream(on) });
  const state = (name, s) => { fs.mkdirSync(path.join(dir, name), { recursive: true }); fs.writeFileSync(path.join(dir, name, "copilot.json"), JSON.stringify({ id: "claude", name: "Claude", owner_name: "Ada", status: "connected", conversation_id: "s1", messages: [], ...s })); };
  await part("the person's own words carry a mark while they wait, and lose it when they arrive", async () => {
    const t = terminal(), events = []; state("mark");
    const m = boot(t, "mark", events); m.resume(); t.asks(true);
    const { message } = m.sendHumanMessage("Is the lake done?", { ownerName: "Ada" });
    await pause(20);
    const mine = () => m.getState().messages.find((x) => x.id === message.id);
    assert.equal(mine().waits, true);
    assert.equal(events.findLast((e) => e.type === "copilot_message").session.messages.at(-1).waits, true, "the page hears it");
    t.asks(false); await pause(100);
    assert.deepEqual([mine().waits, t.typed.length], [undefined, 1]);
  });
  await part("words that wait survive a restart; a WhatsApp message comes again by itself, so it is not kept twice", async () => {
    const t = terminal(); state("restart");
    const m = boot(t, "restart"); m.resume(); t.asks(true);
    const { message } = m.sendHumanMessage("Is the lake done?", { ownerName: "Ada" }); m.tell("agents", "news"); void m.pass("[WhatsApp · Ada (owner)]: hi", { mine: true });
    await pause(20);
    assert.equal(m.held().filter((h) => h.mine).length, 2);
    assert.equal(fs.statSync(path.join(dir, "restart", "copilot-held.json")).mode & 0o777, 0o600);
    const again = terminal(), n = boot(again, "restart"); n.resume(); again.asks(true); await pause(150);
    assert.deepEqual(again.typed, []);
    again.asks(false); await pause(150);
    assert.deepEqual(again.typed, ["[Void · Ada]: Is the lake done?", "[Void · agents]: news"]);
    assert.equal(n.getState().messages.find((x) => x.id === message.id).waits, undefined);
    assert.equal(fs.existsSync(path.join(dir, "restart", "copilot-held.json")), false);
  });
  await part("a message in Void's own chat gets its receipts, also over a restart", async () => {
    const t = terminal(), seen = []; state("room");
    const hears = ({ came, arrived, lost }) => { for (const [ids, is] of [[came, "held"], [arrived, "delivered"], [lost, "failed"]]) for (const id of ids) if (!id.startsWith("hm_")) seen.push(`${id} ${is}`); };
    const m = boot(t, "room", [], hears); m.resume(); t.asks(true);
    m.hear("May I?", { name: "Bob", room: "r1" }); m.sendHumanMessage("Tell it", { ownerName: "Ada", room: "r2" }); await pause(20);
    assert.deepEqual(seen, ["r1 held", "r2 held"]);
    const again = terminal(), n = boot(again, "room", [], hears); n.resume(); again.asks(true); again.asks(false); await pause(150);
    assert.deepEqual(seen.slice(2), ["r1 delivered", "r2 delivered"]);
    again.asks(true); n.hear("And now?", { name: "Bob", room: "r3" }); n.unpair(); await pause(20);
    assert.deepEqual(seen.slice(4), ["r3 held", "r3 failed"]);
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "words-wait.test.mjs: all passed");
process.exit(failed ? 1 : 0);

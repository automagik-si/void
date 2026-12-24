/**
 * What the owner hears while the copilot stands at a question: once, in plain words, in their own chat alone, and never what the terminal says.
 * The terminal and WhatsApp are made up. `bun bridge/standstill.test.mjs`
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createStandstill } from "./standstill.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-standstill-")), T0 = new Date(2026, 11, 23, 14, 2).getTime();
let failed = 0;
async function part(what, run) { try { await run(); console.log(`ok   ${what}`); } catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.split("\n").slice(0, 12).join(" ")}`); } }
const SECRET = "curl -H 'Authorization: abc123' https://x.invalid";
const VOID = { mine: true, keep: true }, FAR = { mine: true, keep: false }, NOT_MINE = { mine: false, keep: true };
function world(name, more = {}) {
  const w = { at: T0, said: [], pt: [], shown: [], held: [], stands: false, asked: null, answer: { ok: true }, reaches: true };
  w.make = () => { w.s = createStandstill({ file: path.join(dir, `${name}.json`), stands: () => w.stands, asked: () => w.asked, show: (q) => w.shown.push(q?.since ?? null), held: () => w.held, name: () => "Claude", link: () => "https://void.example:8443",
    reaches: () => w.reaches, send: async ({ en, pt }) => { w.said.push(en); w.pt.push(pt); return w.answer; }, now: () => w.at, ...more }); };
  w.make();
  w.ask = (msg = `approve Bash: ${SECRET}`, kind = "permission") => { w.stands = { since: w.at, kind, msg }; };
  /** The beat, every 15 seconds. */
  w.pass = async (seconds) => { for (let s = 0; s < seconds; s += 15) { w.at += 15_000; await w.s.look(); } };
  return w;
}

try {
  await part("one that Void can answer: told once after two minutes, and it leads there", async () => {
    const w = world("here"); w.ask(); w.asked = { tool: "Bash", by: "helper", here: true };
    await w.pass(105);
    assert.deepEqual([w.said, w.s.stood()], [[], null], "not before two minutes");
    await w.pass(3600);
    assert.deepEqual(w.said, ["Claude has stood still since 14:02: one of its helpers asks whether it may run a command.\nNo words of yours are waiting.\nYou can answer in Void: https://void.example:8443"]);
    assert.deepEqual([w.shown.some(Boolean), w.s.stood()], [false, { since: T0, words: false }], "Void shows it already");
    w.stands = false; await w.pass(60);
    assert.equal(w.said.length, 1, "no words had waited, so nothing is said when it is over");
  });
  await part("one that Void cannot answer: it says so, Void shows it, and the end is told because words had waited", async () => {
    const w = world("terminal"); w.ask(); w.held = [VOID];
    await w.pass(300);
    assert.deepEqual(w.said, ["Claude has stood still since 14:02: it, or one of its helpers, asks whether it may run a command.\nYour words are kept and reach it afterwards.\nVoid cannot answer this one. Only its terminal on the computer helps, or stopping the helper that asks."]);
    assert.equal(w.shown.at(-1), T0);
    w.stands = false; await w.s.look();
    assert.deepEqual([w.said.length, w.shown.at(-1)], [1, null], "they are not in yet");
    w.held = []; await w.pass(60);
    assert.deepEqual(w.said.slice(1), ["Claude goes on. Your words have reached it."]);
  });
  await part("nothing the terminal says goes out, whatever it is", async () => {
    for (const [i, [msg, kind]] of [[`approve Bash: ${SECRET}`, "permission"], [`approve ${SECRET}: x`, "permission"], ["approve mcp__bank__pay: x", "permission"], [`answer: ${SECRET}`, "question"], [SECRET, "auth"], [SECRET, null], ["approve constructor: x", "permission"]].entries()) {
      const w = world(`secret${i}`); w.ask(msg, kind); await w.pass(150);
      assert.equal(w.said.length, 1);
      for (const text of [w.said[0], w.pt[0]]) assert.doesNotMatch(text, /abc123|curl|x\.invalid|bank|function|undefined/, msg);
      assert.doesNotMatch(fs.readFileSync(path.join(dir, `secret${i}.json`), "utf8"), /abc123|curl/);
    }
  });
  await part("somebody else's words are not the owner's", async () => {
    const w = world("others"); w.ask(); w.held = [NOT_MINE]; await w.pass(150);
    assert.match(w.said[0], /No words of yours are waiting/);
  });
  await part("a WhatsApp message that waits is answered within seconds, by the same one notice", async () => {
    const w = world("far"); w.ask(); await w.pass(15); w.held = [FAR]; await w.pass(30);
    assert.equal(w.said.length, 1); assert.match(w.said[0], /Your words are kept/);
    await w.pass(600);
    assert.equal(w.said.length, 1);
  });
  await part("a question answered at once is not told, not even to who wrote meanwhile", async () => {
    const w = world("short"); w.ask(); w.held = [FAR]; w.at += 5000; await w.s.look(); w.stands = false; w.held = []; await w.pass(60);
    assert.deepEqual(w.said, []);
  });
  await part("words after the notice are said to be kept, once", async () => {
    const w = world("after"); w.ask(); await w.pass(150); w.held = [FAR]; await w.pass(60); w.held = [FAR, FAR]; await w.pass(600);
    assert.deepEqual(w.said.slice(1), ["Claude is waiting for an answer, your words are kept."]);
    w.stands = false; w.held = []; await w.pass(60);
    assert.deepEqual(w.said.slice(2), ["Claude goes on. Your words have reached it."]);
  });
  await part("a restart tells nothing twice", async () => {
    const w = world("restart"); w.ask(); w.held = [VOID]; await w.pass(150); w.make(); await w.pass(300);
    assert.equal(w.said.length, 1);
    w.make(); w.stands = null; w.held = []; await w.pass(60); assert.equal(w.said.length, 1, "hc does not answer: that is not the end");
    w.stands = false; w.held = []; await w.pass(60); assert.equal(w.said.length, 2);
  });
  await part("the next question is told anew, and what waited over both is still known", async () => {
    const w = world("two"); w.ask(); w.held = [VOID]; await w.pass(150);
    w.ask("answer: Which?", "question"); await w.pass(150);
    assert.match(w.said[1], /asks something only you can answer/); assert.equal(w.said.length, 2);
    w.ask(); w.at += 1000; await w.s.look(); w.stands = false; w.held = []; await w.pass(15);
    assert.deepEqual(w.said.slice(2), ["Claude goes on. Your words have reached it."]);
  });
  await part("WhatsApp that does not take it is tried three times, one that may have taken it never again", async () => {
    const w = world("broken"); w.answer = { ok: false, error: "not_sent" }; w.ask(); w.held = [VOID]; await w.pass(1800);
    assert.equal(w.said.length, 3);
    w.stands = false; w.held = []; await w.pass(60); assert.equal(w.said.length, 3, "who heard nothing hears no end");
    const u = world("unsure"); u.answer = { ok: false, error: "not_sure" }; u.ask(); await u.pass(1800); assert.equal(u.said.length, 1);
  });
  await part("with no chat to say it in yet, because Void is just starting or none was chosen, it is said once there is one", async () => {
    const w = world("starting"), file = path.join(dir, "starting.json"); w.reaches = false; w.answer = { ok: false, error: "no_chat" }; w.ask(); w.at += 200_000; await w.s.look();
    const written = fs.statSync(file).mtimeMs, text = fs.readFileSync(file, "utf8"); let writes = 0;
    const was = fs.renameSync; fs.renameSync = (...a) => { writes++; return was(...a); };
    try { await w.pass(1800); } finally { fs.renameSync = was; }
    assert.deepEqual([writes, fs.statSync(file).mtimeMs, fs.readFileSync(file, "utf8")], [0, written, text], "nothing is written at every beat");
    assert.equal(w.shown.at(-1), w.stands.since, "Void shows it meanwhile");
    w.reaches = true; w.answer = { ok: true }; const before = w.said.length; await w.pass(15);
    assert.equal(w.said.length - before, 1, "told as soon as there is a chat");
    await w.pass(1800); assert.equal(w.said.length - before, 1, "and once");
  });
  await part("a chat that goes in the very moment is no answer either", async () => {
    const w = world("between"); w.answer = { ok: false, error: "no_chat" }; w.ask(); await w.pass(150); w.answer = { ok: true }; const before = w.said.length; await w.pass(120);
    assert.equal(w.said.length - before, 1);
  });
  await part("the same in Portuguese, word for word", async () => {
    const w = world("pt"); w.ask(); w.asked = { tool: "Bash", by: "helper", here: true }; await w.pass(150); w.held = [FAR]; await w.pass(30); w.stands = false; w.held = []; await w.pass(15);
    assert.deepEqual(w.pt, [
      "Claude parou às 14:02. Um dos ajudantes está perguntando se pode rodar um comando.\nNada que você escreveu está esperando.\nDá para responder no Void: https://void.example:8443",
      "Claude está esperando uma resposta. O que você escreveu está guardado.",
      "Claude voltou a trabalhar. O que você escreveu já chegou lá.",
    ]);
    const u = world("pt2"); u.at = new Date(2026, 11, 23, 1, 5).getTime(); u.ask(); u.held = [VOID]; await u.pass(150);
    assert.deepEqual(u.pt, ["Claude parou à 01:05. Claude ou um dos ajudantes está perguntando se pode rodar um comando.\nO que você escreveu está guardado e chega lá depois.\nO Void não consegue responder essa pergunta. Só dá para resolver no terminal, no computador, ou parando o ajudante que perguntou."]);
    const v = world("pt3"); v.ask("answer: Which?", "question"); v.asked = { tool: "AskUserQuestion", by: "itself", here: false }; await v.pass(150);
    assert.deepEqual(v.pt, ["Claude parou às 14:02 e está perguntando algo que só você pode responder.\nNada que você escreveu está esperando.\nO Void não consegue responder essa pergunta. Só dá para resolver no terminal, no computador."]);
  });
  await part("the two minutes are the owner's to change", async () => {
    const w = world("ten", { minutes: () => 10 }); w.ask(); await w.pass(585); assert.equal(w.said.length, 0); await w.pass(15); assert.equal(w.said.length, 1);
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "standstill.test.mjs: all passed");
process.exit(failed ? 1 : 0);

/**
 * What the owner hears while the copilot stands at a question: once, what is needed and the link to it, in their own chat alone, and never what
 * the terminal says. The terminal and WhatsApp are made up. `bun bridge/standstill.test.mjs`
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { placeOf } from "../web/app/src/address.ts";
import { createStandstill, standsAt } from "./standstill.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-standstill-")), T0 = new Date(2026, 11, 23, 14, 2).getTime();
let failed = 0;
async function part(what, run) { try { await run(); console.log(`ok   ${what}`); } catch (e) { failed++; console.log(`FAIL ${what}: ${e.message.split("\n").slice(0, 12).join(" ")}`); } }
const SECRET = "curl -H 'Authorization: abc123' https://x.invalid";
const VOID = { mine: true, keep: true }, FAR = { mine: true, keep: false }, NOT_MINE = { mine: false, keep: false };
const at = (place) => `https://void.example:8443/matrix?at=${place}`, HERE = { tool: "Bash", here: true, until: null };
const FIRST = `Claude needs your answer first. Then it reads what you wrote.\n${at("question")}`;
function world(name, more = {}) {
  const w = { at: T0, said: [], pt: [], held: [], stands: false, asked: null, answer: { ok: true }, reaches: true };
  w.make = () => { w.s = createStandstill({ file: path.join(dir, `${name}.json`), stands: () => w.stands, asked: () => w.asked, held: () => w.held, name: () => "Claude", link: at,
    reaches: () => w.reaches, send: async ({ en, pt }) => { w.said.push(en); w.pt.push(pt); return w.answer; }, now: () => w.at, ...more }); };
  w.make();
  w.ask = (msg = `approve Bash: ${SECRET}`, kind = "permission", asked = HERE) => { w.stands = { since: w.at, kind, msg }; w.asked = asked; };
  w.over = () => { w.stands = false; w.asked = null; w.held = []; };
  /** The beat, every 15 seconds. */
  w.pass = async (seconds) => { for (let s = 0; s < seconds; s += 15) { w.at += 15_000; await w.s.look(); } };
  return w;
}

try {
  await part("the session that is to come stands at a question: words wait for it, so it is told like the copilot's own, with the link to that terminal", async () => {
    const t = (address, state) => ({ address, status: { state, kind: "auth", msg: "Sign in" }, status_ms: T0 }), live = (...all) => ({ all: () => all, get: (a) => all.find((x) => x.address === a) });
    const its = standsAt({ own: "t1", coming: "t2" }, live(t("t1", "idle"), t("t2", "blocked")));
    assert.deepEqual(its, { since: T0, kind: "auth", msg: "Sign in", address: "t2" });
    assert.deepEqual([standsAt({ own: "t1", coming: "t2" }, live(t("t1", "blocked"), t("t2", "working"))).address, standsAt({ own: "t1", coming: null }, live(t("t1", "idle"))), standsAt({ own: "t1", coming: null }, { all: () => null }), standsAt({ own: null, coming: null }, live())], [undefined, false, null, false]);
    const w = world("coming"); w.stands = its; w.asked = undefined; w.held = [VOID];
    await w.pass(200);
    assert.deepEqual(w.said, [`Claude needs you to sign in.\nAnswer in the terminal, it opens here: ${at(placeOf("terminal", "t2"))}`]);
  });
  await part("told once after three minutes: what is needed, and the link to the question. When it is over nothing is needed, and nothing is said", async () => {
    const w = world("here"); w.ask(); w.held = [VOID];
    await w.pass(165);
    assert.deepEqual([w.said, w.s.stood()], [[], null], "not before its time");
    await w.pass(3600);
    assert.deepEqual(w.said, [`Claude needs your yes or no to run a command.\n${at("question")}`]);
    assert.deepEqual(w.s.stood(), { since: T0, words: true });
    w.over(); await w.pass(600);
    assert.equal(w.said.length, 1, "no message that it goes on");
  });
  await part("one that Void cannot answer with a button, or does not show, leads to the terminal", async () => {
    for (const [i, asked] of [{ ...HERE, here: false }, null].entries()) {
      const w = world(`terminal${i}`); w.ask(undefined, undefined, asked); await w.pass(300);
      assert.deepEqual([w.said, w.pt], [[`Claude needs your yes or no to run a command.\nAnswer in the terminal, it opens here: ${at("terminal")}`], [`Claude precisa do seu sim ou não para rodar um comando.\nResponda no terminal, ele abre aqui: ${at("terminal")}`]]);
    }
  });
  await part("while Void still looks whether it can show it, as right after a start, it waits with the link", async () => {
    const w = world("looks"); w.ask(undefined, undefined, undefined); w.asked = undefined; await w.pass(300); assert.deepEqual(w.said, []);
    w.asked = HERE; await w.pass(15); assert.deepEqual(w.said, [`Claude needs your yes or no to run a command.\n${at("question")}`]);
  });
  await part("one that ends by itself is not told, not even to who wrote meanwhile, unless it still stands there afterwards", async () => {
    const w = world("ends", { minutes: () => 1 }); w.ask(); w.asked = { ...HERE, until: T0 + 120_000 }; w.held = [FAR]; await w.pass(105);
    assert.deepEqual(w.said, []);
    w.over(); await w.pass(300); assert.deepEqual(w.said, []);
    w.ask(); w.asked = { ...HERE, until: w.at + 120_000 }; await w.pass(180); assert.equal(w.said.length, 1);
  });
  await part("nothing the terminal says goes out, whatever it is", async () => {
    for (const [i, [msg, kind]] of [[`approve Bash: ${SECRET}`, "permission"], [`approve ${SECRET}: x`, "permission"], ["approve mcp__bank__pay: x", "permission"], [`answer: ${SECRET}`, "question"], [SECRET, "auth"], [SECRET, null], ["approve constructor: x", "permission"]].entries()) {
      const w = world(`secret${i}`); w.ask(msg, kind, null); await w.pass(195);
      assert.equal(w.said.length, 1);
      for (const text of [w.said[0], w.pt[0]]) assert.doesNotMatch(text, /abc123|curl|x\.invalid|bank|function|undefined/, msg);
      assert.doesNotMatch(fs.readFileSync(path.join(dir, `secret${i}.json`), "utf8"), /abc123|curl/);
    }
  });
  await part("a WhatsApp message that waits is answered within seconds, by the same one notice; somebody else's is not", async () => {
    const w = world("far"); w.ask(); await w.pass(15); w.held = [FAR]; await w.pass(30);
    assert.equal(w.said.length, 1); assert.match(w.said[0], /yes or no/);
    await w.pass(600);
    assert.equal(w.said.length, 1);
    const o = world("others"); o.ask(); o.held = [NOT_MINE]; await o.pass(150); assert.deepEqual(o.said, []);
  });
  await part("a question answered at once is not told, not even to who wrote meanwhile", async () => {
    const w = world("short"); w.ask(); w.held = [FAR]; w.at += 5000; await w.s.look(); w.over(); await w.pass(60);
    assert.deepEqual(w.said, []);
  });
  await part("who writes after the notice hears once that the answer comes first, with the link", async () => {
    const w = world("after"); w.ask(); await w.pass(195); w.held = [FAR]; await w.pass(60); w.held = [FAR, FAR]; await w.pass(600);
    assert.deepEqual(w.said.slice(1), [FIRST]);
    w.over(); await w.pass(60); assert.equal(w.said.length, 2);
  });
  await part("a restart tells nothing twice", async () => {
    const w = world("restart"); w.ask(); await w.pass(195); w.make(); await w.pass(300);
    assert.equal(w.said.length, 1);
    const { stands } = w; w.stands = null; w.make(); await w.pass(60); w.stands = stands; await w.pass(60);
    assert.equal(w.said.length, 1, "hc does not answer: that is not the end");
  });
  await part("the next question is told anew, and gets its own seconds before", async () => {
    const w = world("two"); w.ask(); w.held = [FAR]; await w.pass(30); assert.equal(w.said.length, 1);
    w.at += 5000; w.ask("answer: Which?", "question", null); await w.s.look(); assert.equal(w.said.length, 1);
    await w.pass(30); assert.match(w.said[1], /an answer that only you can give\.\nAnswer in the terminal/); assert.equal(w.said.length, 2);
  });
  await part("WhatsApp that does not take it is tried three times, one that may have taken it never again", async () => {
    const w = world("broken"); w.answer = { ok: false, error: "not_sent" }; w.ask(); w.held = [VOID]; await w.pass(1800);
    assert.equal(w.said.length, 3);
    const u = world("unsure"); u.answer = { ok: false, error: "not_sure" }; u.ask(); await u.pass(1800); assert.equal(u.said.length, 1);
  });
  await part("with no chat to say it in yet, because Void is just starting or none was chosen, it is said once there is one", async () => {
    const w = world("starting"), file = path.join(dir, "starting.json"); w.reaches = false; w.answer = { ok: false, error: "no_chat" }; w.ask(); w.at += 200_000; await w.s.look();
    const written = fs.statSync(file).mtimeMs, text = fs.readFileSync(file, "utf8"); let writes = 0;
    const was = fs.renameSync; fs.renameSync = (...a) => { writes++; return was(...a); };
    try { await w.pass(1800); } finally { fs.renameSync = was; }
    assert.deepEqual([writes, fs.statSync(file).mtimeMs, fs.readFileSync(file, "utf8")], [0, written, text], "nothing is written at every beat");
    w.reaches = true; w.answer = { ok: true }; const before = w.said.length; await w.pass(15);
    assert.equal(w.said.length - before, 1, "told as soon as there is a chat");
    await w.pass(1800); assert.equal(w.said.length - before, 1, "and once");
  });
  await part("a chat that goes in the very moment is no answer either", async () => {
    const w = world("between"); w.answer = { ok: false, error: "no_chat" }; w.ask(); await w.pass(195); w.answer = { ok: true }; const before = w.said.length; await w.pass(120);
    assert.equal(w.said.length - before, 1);
  });
  await part("each kind in both languages, word for word", async () => {
    for (const [msg, kind, en, pt] of [
      [undefined, undefined, "Claude needs your yes or no to run a command.", "Claude precisa do seu sim ou não para rodar um comando."],
      ["approve mcp__a__b: x", "permission", "Claude needs your yes or no to go on.", "Claude precisa do seu sim ou não para continuar."],
      ["answer: Which?", "question", "Claude needs an answer that only you can give.", "Claude precisa de uma resposta que só você pode dar."],
      ["x", "auth", "Claude needs you to sign in.", "Claude precisa que você faça login."],
      ["x", null, "Claude needs you at its terminal.", "Claude precisa de você no terminal."],
    ]) {
      const w = world(`words ${kind} ${en.length}`); w.ask(msg, kind, { tool: "", here: true, until: null }); await w.pass(195);
      assert.deepEqual([w.said, w.pt], [[`${en}\n${at("question")}`], [`${pt}\n${at("question")}`]]);
    }
    const w = world("pt"); w.ask(); await w.pass(195); w.held = [FAR]; await w.pass(30);
    assert.equal(w.pt[1], `Claude precisa da sua resposta primeiro. Depois lê o que você escreveu.\n${at("question")}`);
    const no = world("nowhere", { link: () => "" }); no.ask(); await no.pass(195); no.at += 1000; no.ask(undefined, undefined, null); await no.pass(195);
    assert.deepEqual([no.said, no.pt], [["Claude needs your yes or no to run a command.\nAnswer in Void.", "Claude needs your yes or no to run a command.\nAnswer in its terminal, in Void."], ["Claude precisa do seu sim ou não para rodar um comando.\nResponda no Void.", "Claude precisa do seu sim ou não para rodar um comando.\nResponda no terminal, no Void."]]);
  });
  await part("the three minutes are the owner's to change", async () => {
    const w = world("ten", { minutes: () => 10 }); w.ask(); await w.pass(585); assert.equal(w.said.length, 0); await w.pass(15); assert.equal(w.said.length, 1);
  });
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(failed ? `${failed} failed` : "standstill.test.mjs: all passed");
process.exit(failed ? 1 : 0);

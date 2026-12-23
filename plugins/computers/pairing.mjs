/**
 * The owner's computers as `hc` knows them, and one more or one less. `hc` has the pairing: by ssh, with a way in that is there
 * already. Void adds who may: the copilot asks (`add`, `remove`), and only a press of the owner's in the page does it.
 *
 * What is asked is kept in memory, so a restart ends it. Nothing goes through a shell, no way in is made here, and nothing is
 * put on another computer. When something is missing, `why` says what, and what to do.
 */
import crypto from "node:crypto";
import { askHc } from "../../bridge/computers.mjs";

/** As ssh takes it, `ada@attic:2222` or a Host of its own settings. Never something that ssh or `hc` reads as an option. */
const TARGET = /^(?:[A-Za-z0-9_][\w.+-]*@)?[A-Za-z0-9_][\w.-]*(?::\d{1,5})?$/, NAME = /^[A-Za-z0-9_][\w.-]{0,39}$/;
const ADDING = 120_000; // ms: hc starts over there
const fail = (error, message, status = 400) => ({ ok: false, status, error, message });
const NONE = () => fail("no_answer", "hc does not answer on this computer, so Void knows of no others.", 503);
const nameIn = (target) => target.replace(/^.*@/, "").replace(/:\d+$/, "");

function whyNot(target, { kind, message = "" }) {
  const by = `ssh ${target.replace(/^(.*):(\d+)$/, "-p $2 $1")}`;
  if (kind === "hc_missing") return `hc is not on ${target} yet, and Void works there through it. In a terminal on this Void's own computer, type “hc machine add ${target}”. It asks you, and puts it there.`;
  if (kind === "too_long") return `${target} took too long. Press again when it is awake.`;
  if (/host key/i.test(message)) return `Void's computer has not met ${target} yet. In a terminal there, type “${by}” and say yes once. Then press again.`;
  if (/permission denied/i.test(message)) return `${target} does not let Void's computer in. It needs a way in without a password: in a terminal there, “${by}” has to work first.`;
  if (/resolve hostname/i.test(message)) return `Nobody knows a computer called ${nameIn(target)}. Look at how it is written.`;
  if (/timed out|refused|no route|unreachable: /i.test(message)) return `${target} does not answer. Is it on, and does it let ssh in?`;
  return `It did not work. hc says: ${message.replace(/\s+/g, " ").trim().slice(0, 300) || kind}`;
}

export function createPairing({ hc = askHc, tell = () => {}, changed = () => {} } = {}) {
  const asks = new Map(); // id -> { id, what, name, target?, computer?, state, why? }

  async function paired() {
    try { return JSON.parse((await hc(["machine", "ls", "--json"])).out).machines.filter((m) => m?.id && m.name); } catch { return null; }
  }
  function ask(one) {
    const same = [...asks.values()].find((a) => a.what === one.what && a.name === one.name && a.target === one.target && a.computer === one.computer);
    const id = same?.id ?? crypto.randomBytes(8).toString("hex");
    if (!same) { asks.set(id, { id, ...one, state: "asked" }); changed(); }
    return { ok: true, id, message: "Nothing is done yet. It stands above the line your human types in, and they press there. You are told what came of it." };
  }
  function over(one, words) { asks.delete(one.id); changed(); if (words) tell(words); }

  async function run(one) {
    const { what, name, target } = one;
    if (what === "remove" && !(await paired())?.some((m) => m.id === one.computer && m.name === name)) return over(one, `${name} was not there any more, or another computer has its name now. Nothing was done.`);
    const out = await hc(what === "add" ? ["machine", "add", "--json", `--name=${name}`, "--", target] : ["machine", "rm", "--json", "--", name], ADDING);
    if (out.ok) return over(one, what === "add" ? `${name} is added: your human pressed Add.` : `${name} is taken away: your human pressed it. Its terminals go on there, and no agent on it gets into Void any more.`);
    one.state = "failed";
    one.why = what === "add" ? whyNot(target, out) : `It did not work. hc says: ${(out.message || out.kind).slice(0, 300)}`;
    changed();
    tell(`${name} was not ${what === "add" ? "added" : "taken away"}. ${one.why}`);
  }
  function start(one) {
    one.state = "doing";
    delete one.why;
    changed();
    void run(one).catch((err) => { one.state = "failed"; one.why = "It did not work."; changed(); console.error(`[computers] ${err.message}`); });
    return { ok: true };
  }

  return {
    async stand() {
      const [there, out] = await Promise.all([paired(), hc(["ls", "--json"])]);
      let terminals = null;
      try { terminals = JSON.parse(out.out).terminals; } catch {}
      if (!there || !Array.isArray(terminals)) return NONE();
      const agents = terminals.filter((t) => t.agent && (t.state ?? "live") === "live").map((t) => ({ on: t.address.includes("/") ? t.address.split("/")[0] : "", works: t.status === "working" }));
      const count = (name) => { const its = agents.filter((a) => a.on === name), works = its.filter((a) => a.works).length; return { works, waits: its.length - works }; };
      return {
        ok: true,
        computers: [{ name: "This computer", here: true, state: "connected", ...count("") },
          ...there.map((m) => ({ id: m.id, name: m.name, state: m.state, ...(m.state !== "connected" && m.since_ms && { since: m.since_ms }), ...count(m.name) }))],
        asks: [...asks.values()].map(({ computer, ...a }) => a),
      };
    },
    async add({ target, name } = {}) {
      if (typeof target !== "string" || target.length > 200 || !TARGET.test(target)) return fail("bad_target", "target is how ssh reaches it from this computer: vps, ada@vps or ada@vps:2222.");
      const called = name === undefined ? nameIn(target).slice(0, 40) : name;
      if (typeof called !== "string" || !NAME.test(called)) return fail("bad_name", "name is one short word, as attic.");
      const there = await paired();
      if (!there) return NONE();
      const has = there.find((m) => m.name === called || m.target === target);
      if (has) return fail("there_already", `${has.name} is there already.`, 409);
      return ask({ what: "add", target, name: called });
    },
    async remove({ name } = {}) {
      const there = await paired();
      if (!there) return NONE();
      const has = there.find((m) => m.name === name);
      return has ? ask({ what: "remove", name: has.name, computer: has.id }) : fail("not_there", `There is no computer called that. There are: ${there.map((m) => m.name).join(", ") || "none"}.`, 404);
    },
    /** The owner's press on what was asked. */
    press(said) {
      const { id, yes } = said ?? {};
      const one = asks.get(id);
      if (!one || typeof yes !== "boolean") return fail("gone", "This was decided already.", 409);
      if (one.state === "doing") return fail("doing", "It is being done.", 409);
      if (yes) return start(one);
      over(one, one.state === "failed" ? "" : `Your human said No: ${one.name} is not ${one.what === "add" ? "added" : "taken away"}.`);
      return { ok: true };
    },
    /** The owner adds one in the page, which nobody asked for. How it goes stands where a question would. */
    async put(target) {
      const out = await this.add({ target });
      if (/^bad_/.test(out.error)) return fail(out.error, "Write it as attic, or as ada@attic when you have another name there.");
      return out.ok ? this.press({ id: out.id, yes: true }) : out;
    },
    /** The owner takes one away in the list, which nobody asked for. */
    async take(id) {
      const has = (await paired())?.find((m) => m.id === id);
      if (!has) return fail("not_there", "It is not in the list any more.", 404);
      const { id: made } = ask({ what: "remove", name: has.name, computer: has.id });
      return this.press({ id: made, yes: true });
    },
  };
}

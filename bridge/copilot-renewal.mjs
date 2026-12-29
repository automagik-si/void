/**
 * The copilot's own fresh session, before one is a day old or too full. Like a lead's (overseers.mjs): it is asked to hand over, its successor starts
 * beside it and says in its own words what it takes over, and only then the chat turns to it. The old terminal is closed when it rests.
 *
 * All of it stands in copilot.json, so a Void that stops in the middle goes on where it was:
 *   renewal  { asked_at, self, stopped, not_yet, why, heard, note, next: { slot, term_name, started_at, conversation_id, hc_id, log_path, log_offset, words } }
 *            `self`: Void asked for it by itself. `heard`: { last: [{ at, turn, mine }], left }, what was said since it was asked, which its successor gets, too
 *   closing  [{ address, name, log, now, tell }]   `now`: also when something still runs beneath it, as it said itself; `tell`: it still has to hear that it is over
 *   renewed  when Void began one by itself; `first`: how much this session held when it began
 * What people say between the handover and the change waits, and goes to whoever has the chat then. It never waits longer than UP_MS: by
 * then the successor has the chat, or the one before goes on.
 */
import fs from "node:fs";
import path from "node:path";
import { HANDOVER_FORM } from "./lead-terminal.mjs";
import { isDue, lately, QUIET, tooOften } from "./session-age.mjs";

const HOUR = 3_600_000, UP_MS = 5 * 60_000; // how long people's words wait at most, whatever keeps the successor: a question, a hung start, an old one at work
const LONG = 24_000; // letters of a handover
const MANY = 32_000; // bytes of what was said meanwhile: a program takes no more than 128 kB in one piece, and it has to read them, too
const OVER = "[Void · your session]: Your successor has the chat now. End your turn here: start nothing more and send nothing to anybody. Void takes nothing from you any more, and closes this terminal when it rests.";

export const NOTHING = { last: [], left: 0 };
/** What was said, `one` more, of the last hour and not too much at once: the owner's words first, then the newest. `left`: how many are gone, or were cut. */
export function keepLast({ last, left }, now, one = null) {
  const all = one ? [...last, one] : last, kept = new Set();
  let room = MANY;
  for (const s of [...all.filter((x) => x.mine).toReversed(), ...all.filter((x) => !x.mine).toReversed()]) {
    const size = Buffer.byteLength(s.turn);
    if (s.at > now - HOUR && !kept.size && size > room && !s.cut) { // longer alone than all may be
      Object.assign(s, { cut: true, turn: `${Buffer.from(s.turn).subarray(0, room - 100).toString("utf8").replace(/\uFFFD+$/, "")} … (Void cut this here)` });
      left++;
    } else if (s.at <= now - HOUR || size > room) { left += s.cut ? 0 : 1; continue; }
    kept.add(s);
    room -= Buffer.byteLength(s.turn);
  }
  return { last: all.filter((s) => kept.has(s)), left };
}

const ASK = "Your session is nearly as old, or as full, as one may get, and a fresh one takes over from you. Finish the step you are in and start nothing new. Your helpers end with your session: wait for them, or write what becomes of their work. Then call void_pilot({ action: \"renew\", handoff_note }). If something must not be cut now, call it with not_yet and the reason instead.";

/**
 * `read` and `write`: copilot.json. `open(cur, next, handover)`: starts a session beside the one that has the chat, and returns { stream, up }; `up`
 * tells whether that could be started. `adopt(stream, next)`: the chat turns to it. `holds`: how many tokens its session holds. `rests`: whether the one that has the chat is not at work. `busy`: how many helpers of it are.
 * `parked`: the words that wait go out now. `said`: what people said in the turn it is in.
 */
export function createCopilotRenewal({ stateDir, read, write, open, adopt, tell, rests, terminals, changed = () => {}, parked = () => {}, said = () => NOTHING, hours = () => 24, tokens = () => Infinity, holds = () => null, itself = () => true, settled = () => true, busy = async () => 0, now = Date.now }) {
  const began = now();
  let coming = null, by = 0, asks = false, helpers = 0, running = null; // `by`: when the one that comes must have spoken
  const ahead = () => (hours() * HOUR) / 24, bornAt = (cur) => Date.parse(cur.paired_at), isLate = (cur) => now() >= bornAt(cur) + hours() * HOUR;
  const on = () => read()?.renewal?.note !== undefined;
  const patch = (change) => { const cur = read(), next = cur?.renewal?.next; if (!next) return null; Object.assign(next, change); write(cur); return next; };

  /** What would end with its session: its helpers, and what hc knows to run beneath its terminal. */
  const still = async () => Math.max(await busy(), terminals.beneath(await terminals.look(read()?.hc_id ?? "")));

  /** One after the other: two of them at once would start two successors. */
  const step = () => (running ??= go().catch((err) => console.error(`copilot renewal: ${err.message}`)).finally(() => { running = null; }));
  async function go() {
    if (on()) carry(); // first of all: words wait for it
    await closeOld().catch((err) => console.error(`copilot renewal: ${err.message}`));
    const cur = read(), r = cur?.renewal;
    if (!cur || on() || cur.status !== "connected" || !cur.conversation_id) return;
    const held = holds(cur), age = { since: bornAt(cur), first: cur.first, holds: held };
    if (cur.first === undefined && held) write({ ...cur, first: (age.first = now() - age.since < HOUR ? held : 0) });
    if (!settled() || !itself() || now() - began < QUIET || !isDue(age, { hours: hours(), tokens: tokens(), now: now() }) || (r && now() - r.asked_at < ahead())) return;
    if (tooOften(cur.renewed, hours(), now())) return stop();
    helpers = await still();
    if (on() || !rests() || !tell(ASK)) return;
    write({ ...read(), renewal: { asked_at: now(), self: true, heard: NOTHING, ...(r?.why && !r.stopped && { why: r.why }) } });
    changed();
  }
  /** Something fills its sessions at once, or none comes up: that costs, and more of the same helps nobody. */
  function stop() {
    const cur = read(), n = lately(cur.renewed, now()).length;
    if (cur.renewal?.stopped) return;
    write({ ...cur, renewal: { asked_at: now(), stopped: true, why: `Void began a fresh session ${n} times within a day, and stops with that until tomorrow` } });
    tell(`Void began a fresh session for you ${n} times within a day, and stops with that until tomorrow. Either they are full too soon (the setting session_tokens), or they do not come up. Look why, and tell your human in one sentence. void_pilot renew still works when you want it.`);
    changed();
  }

  function carry() {
    const cur = read(), { note, next } = cur.renewal;
    if (!next) {
      const names = (cur.closing ?? []).map((c) => c.slot), slot = ["", "2", "3", "4", "5"].find((s) => s !== (cur.slot ?? "") && !names.includes(s));
      if (slot === undefined) return fail("too many sessions before this one are still open");
      cur.renewal.next = { slot, started_at: now(), conversation_id: null };
      if (cur.renewal.self) cur.renewed = [...lately(cur.renewed, now()), now()];
      write(cur);
      return begin(note);
    }
    if (!coming) return begin(note); // Void was stopped: it is found again, or, if nobody knows its conversation, started again
    if (next.words && (rests() || now() >= by)) return take();
    if (now() >= by) fail(asks ? "it stands at a question in its terminal" : `it did not say within ${UP_MS / 60_000} minutes what it takes over`);
  }
  function begin(note) {
    const cur = read(), handover = path.join(stateDir, `copilot-handover-${cur.id}.md`);
    asks = false;
    by = now() + UP_MS;
    try {
      fs.writeFileSync(handover, note, { mode: 0o600 });
      const { stream, up } = open(cur, cur.renewal.next, handover);
      coming = stream;
      void Promise.resolve(up).then((out) => { if (coming === stream && out && !out.ok) fail(out.error || "it could not be started"); });
    } catch (err) { return fail(err.message); } // else what people say would wait for nobody
    changed();
  }
  function take() {
    const stream = coming, cur = read(), old = { address: cur.hc_id || cur.term_name, name: cur.term_name, slot: cur.slot ?? "", log: cur.log_path, tell: true, now: cur.renewal.gives_up && rests() }; // one that is still at work closes when it rests
    coming = null;
    adopt(stream, { ...cur.renewal.next, note: cur.renewal.note, heard: cur.renewal.heard ?? NOTHING, closing: [...(cur.closing ?? []), old] });
    void parked();
  }
  function fail(why) {
    const stream = coming, cur = read(), n = cur?.renewal?.next ?? {};
    if (cur?.renewal?.note === undefined) return;
    coming = null;
    stream?.leave();
    write({ ...cur, renewal: { asked_at: now(), why: `its successor did not come up: ${why}` }, closing: [...(cur.closing ?? []), { address: n.hc_id || n.term_name, name: n.term_name, slot: n.slot, log: n.log_path, now: true }].filter((c) => c.name) });
    tell(`Your successor did not come up: ${why}. You go on, and hear again later that it is time. People could not reach you since your handover: what they said comes now.`);
    void parked();
    changed();
  }
  /** Closes what is over: the exact terminal, and only when it rests and nothing runs beneath it. */
  async function closeOld() {
    for (const c of read()?.closing ?? []) {
      const t = await terminals.look(c.address);
      if (c.tell && t?.name === c.name && !c.now && !terminals.isFree(t) && (await terminals.say(c.address, OVER))) { const cur = read(), its = cur?.closing?.find((x) => x.name === c.name); if (its) { delete its.tell; write(cur); } }
      if (!t || (!t.gone && !c.now && !terminals.isFree(t)) || (!t.gone && !(await terminals.end(c.address, c.name)))) continue;
      const cur = read();
      if (!cur) return;
      const closing = cur.closing.filter((x) => x.name !== c.name);
      write({ ...cur, closing: closing.length ? closing : undefined });
      if (path.dirname(c.log ?? "") === path.resolve(stateDir)) fs.rmSync(c.log, { force: true }); // Void's own record of the hooks, never a program's
    }
  }

  return {
    on, beat: step,
    /** What the copilot says of it: { handoff_note }, or { not_yet }. `asked`: what its human said last asked for this and for nothing else. */
    async ask({ handoff_note, helpers: theirs, not_yet, asked } = {}) {
      const cur = read(), note = String(handoff_note ?? "").trim(), why = String(not_yet ?? "").replace(/\s+/g, " ").trim().slice(0, 200).replace(/[.\s]+$/, "");
      if (!cur) return { ok: false, status: 404, error: "no_paired_copilot" };
      if (on()) return { ok: false, error: "renewing", message: "You have handed over already. End your turn: your successor takes over." };
      if (why && !note) {
        write({ ...cur, renewal: { ...(cur.renewal?.self && { self: true }), asked_at: now(), not_yet: true, heard: NOTHING, why: `it says “${why}”` } });
        changed();
        return { ok: true, message: "Then go on. You hear again later that it is time; when what you wait for is over, hand over by yourself." };
      }
      if (!note) return { ok: false, error: "no_handover", how: HANDOVER_FORM };
      if (note.length > LONG) return { ok: false, error: "too_long", message: `A handover has at most ${LONG} letters.` };
      if (!cur.conversation_id) return { ok: false, error: "not_on_board" };
      helpers = await still();
      const says = String(theirs ?? "").trim();
      if (helpers && !says) return { ok: false, error: "helpers_at_work", message: `${helpers === 1 ? "One helper or command of yours is" : `${helpers} helpers or commands of yours are`} still at work, and would end with you. Wait for them, or write in \`helpers\` what becomes of their work.` };
      const was = read();
      // A renewal alone makes nothing of the owner's done. Only the copilot can say that their words asked for this; and where two of them stand, it may not have read the last.
      const heard = keepLast(was.renewal?.heard ?? said(), now()), its = heard.last.filter((x) => x.mine), done = asked === true && its.length === 1 ? its[0] : null;
      write({ ...was, renewal: { asked_at: now(), ...(was.renewal?.self && !was.renewal.stopped && { self: true }), heard: { ...heard, last: heard.last.filter((x) => x !== done) }, note: `${note}${says ? `\n\n## Helpers that were still at work\n${says}` : ""}${done ? `\n\n## What your human said last\nThe session before you took it as the request for a fresh session, and for nothing else. Look whether it says more.\n${done.turn}` : ""}`, ...(says && { gives_up: true }) } });
      await step();
      return { ok: true, message: `Your successor starts now, and reads your handover. What people say waits for it. End your turn: do nothing more. Should it not come up within ${UP_MS / 60_000} minutes, you hear of it and go on.` };
    },
    /** What a coming session does, instead of what the one with the chat does. */
    hears: (stream) => (stream !== coming ? null : {
      onInit: ({ conversation_id }) => { if (conversation_id) patch({ conversation_id }); },
      onLogOffset: ({ path: log_path, offset }) => patch({ log_path, log_offset: offset }),
      onActivity: (a) => { const is = a?.phase === "blocked"; if (is === asks) return; asks = is; changed(); },
      onTerminal: ({ hc_id }) => { if (hc_id) patch({ hc_id }); else fail("its terminal was closed"); },
      onTurnComplete: ({ status, response }) => {
        if (status !== "ok") return fail(response || "its first turn failed");
        if (response && !read()?.renewal?.next?.words) { patch({ words: response }); void step(); }
      },
    }),
    /** The human changes ships, or sends it away: who was coming goes, too, and what was closing closes. */
    cancel() {
      const cur = read();
      coming?.leave();
      coming = null;
      const n = cur?.renewal?.next;
      for (const c of [...(cur?.closing ?? []), ...(n?.term_name ? [{ address: n.hc_id || n.term_name, name: n.term_name }] : [])]) void terminals.end(c.address, c.name);
    },
    /** Somebody said this to the one that has the chat, after it was asked to hand over: it may not come to answer it. False when nobody asked it. */
    hearsNow(one) {
      const cur = read(), r = cur?.renewal;
      if (!r?.heard || r.note !== undefined) return false;
      r.heard = keepLast(r.heard, now(), one);
      write(cur);
      return true;
    },
    isComing: (address) => Boolean(address) && read()?.renewal?.next?.hc_id === address,
    /** For the page: whether it is late, and what one reads of the renewal. */
    day() {
      const cur = read(), r = cur?.renewal;
      if (!cur?.paired_at) return { late: false, day: "" };
      const late = isLate(cur), why = r?.why ?? (helpers && r ? `${helpers === 1 ? "one helper or command of it is" : `${helpers} helpers or commands of it are`} still at work` : null);
      return { late, day: r?.note !== undefined ? (asks ? `The next session waits at a question that only you can answer, in the terminal ${r.next?.hc_id ?? r.next?.term_name}. If nobody answers, this one goes on in a few minutes.` : "The next session comes on board. What you say waits for it.")
        : why ? `${late ? "Its day is over, and it goes on" : "It is not renewed yet"}: ${why}.` : r ? "It writes down what the next session has to know." : !late ? "" : itself() ? "Its day is over. It is renewed as soon as it rests." : "Its day is over. It goes on until you ask it to hand over, because you set it so." };
    },
  };
}

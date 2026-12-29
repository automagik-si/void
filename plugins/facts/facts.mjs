/**
 * What is true of a task now, beside what somebody typed on its card. Nothing here writes to a card: it goes there as `live`, and the
 * copilot hears of it once.
 *
 *   live[task].facts   [{ label, state, words, tone?, since?, when?, at? }]: the names in its `facts`, as the river has them now (bridge/river.mjs).
 *                      The page reads them itself; here they are for the copilot, and nobody is woken for them
 *   live[task].waits   the same of the one name in its `waits_for`, with `until` ("is done") and `met`: whether that is so now. This one is kept awake
 *   live[task].idle    { word, why, since?, when? } when it says `now` and nobody works on it. What nobody can know is not said.
 *   live[task].typed   [{ field, label, at, says? }]: typed words that are older than what they speak of (`typedOf`)
 *   live[task].others  { facts?, waits? } as whoever else manages this Void may have them, when that is not the same: without sums of money
 *                      (bridge/river.mjs `seenBy`). bridge/guest-view.mjs `liveFor` gives each reader the right ones
 *
 * `told` is kept in a file, so that a new start of Void does not tell it again. It also gives the river `card/<id>`: how a card stands.
 */
import fs from "node:fs";
import path from "node:path";
import { quote } from "../../bridge/attention.mjs";
import { isDone, isRead, waitsForYou } from "../../web/app/src/queue.ts";
import { factFrom, named, waitsFrom } from "../../web/app/src/fact.ts";
import { namesIn } from "../../web/app/src/lease.ts";

const OWNER = { role: "owner" }, ADMIN = { role: "admin" };
const STILL = 60_000; // that nobody works on it: they may just begin, or go on
const WORKED = 10 * 60_000; // after so much new work, stopping is news again
const AT_WORK = new Set(["working", "quiet"]); // a subagent that has not ended
const NOBODY = "Nobody is on it";
const HOLDS = 45_000; // how a card stands is looked at every ten seconds, and with each change
const TERMINAL = /^(?:[\w.-]+\/)?t(?=[a-z]*\d)[0-9a-z]+$/; // an `hc` address: t9w7, mac/t11s4
/** The computer a terminal is on, or null for this one. */
const computerOf = (address) => (address.includes("/") ? address.split("/")[0] : null);

const list = (v) => (Array.isArray(v) ? v.filter((f) => f && typeof f === "object") : []);
const namesOf = (data) => [data.agent].flat().map((n) => n?.id ?? n).filter((n) => typeof n === "string" && n);
const iso = (at) => (at ? new Date(at).toISOString() : undefined);

/** `why` as it reads before a time, or `plain` when nobody knows since when. */
const lasts = (why, plain, at) => (at ? { why, since: iso(at) } : { why: plain });
/** Who should work on a task and does not: { word, why, since?, when? }. Null when somebody does, "unknown" when nobody can say. */
export function idleOf({ data }, { agents, terminals, computers, fresh = false }) {
  const names = namesOf(data), why = [];
  if (!names.length) return { word: NOBODY, why: "No agent is named for it" };
  let unknown = false, unsaid = null;
  for (const name of names) {
    const crew = agents.find((a) => a.id === name || a.title === name);
    if (crew) {
      if (AT_WORK.has(crew.state)) return null;
      why.push({ word: NOBODY, why: crew.state === "done" ? "Its agent finished" : "Its agent stopped", when: iso(crew.ended_at) });
      continue;
    }
    if (!TERMINAL.test(name)) {
      if (fresh && !agents.length) unknown = true; // Void just began, and may not know them yet
      else why.push({ word: NOBODY, why: "Its agent is not here any more" });
      continue;
    }
    const on = computerOf(name), its = on && computers?.find((c) => c.name === on), t = terminals?.find((x) => x.id === name);
    if (!terminals || (on && !computers)) unknown = true;
    // How a terminal was when its computer was last seen says nothing about now.
    else if (on && its?.state !== "connected") why.push({ word: "Not known", ...lasts("Its computer has not answered", "Its computer does not answer", its?.since_ms) });
    else if (!t) why.push({ word: NOBODY, why: "Its terminal is closed" });
    else if (t.state === "working") return null;
    // How the bridge tells a listening from work: bridge/at-work.mjs.
    else if (t.stands === "unsaid") unsaid = { word: "Not known", why: "Its agent listens, and does not say whether it also works" };
    else if (t.stands === "listens") why.push({ word: NOBODY, ...lasts("Its agent has only listened", "Its agent only listens", t.since) });
    else if (t.stands === "background") why.push({ word: "Not at work", ...lasts("Something still runs in the background. Its agent has not worked", "Something still runs in the background", t.since) });
    else if (t.stands) why.push({ word: "It stands still", ...(t.stands === "blocked" ? lasts("Its agent has waited for an answer", "Its agent waits for an answer", t.since) : { why: "Its agent stopped with an error", when: iso(t.since) }) });
    else why.push({ word: NOBODY, ...lasts("Its agent has not worked", "Its agent is not at work", t.since) });
  }
  if (unknown) return "unknown";
  if (unsaid) return unsaid; // that nobody is on it would be too much, whatever the others do
  const at = (x) => Date.parse(x.when ?? x.since) || 0;
  return why.sort((a, b) => at(b) - at(a))[0]; // of several, who was there last
}

const TASK = { you: "Waits for you", now: "Being worked on", waiting: "Waiting", next: "Comes next", later: "Comes later" };
/** A card as a value of the river: of a task how it stands, of any other thing its data. */
function cardOf(thing, idle) {
  const { face, face_by, ...data } = thing.data;
  if (thing.kind !== "task") return data;
  const all = list(data.results).filter((r) => r.text), ready = all.filter((r) => r.state === "shown" || r.state === "checked").length, more = { title: data.title, ready, of: all.length };
  return isDone(data) ? { state: "done", words: "Done", tone: "good", ...more } : { state: data.state, words: `${idle?.word ?? TASK[data.state] ?? "Not done yet"}${all.length ? `, ${ready} of ${all.length} ready` : ""}`, ...more };
}

/** How a value stands, for telling whether it is another now. One that is only a number moves all the time, and says nothing here. */
const standOf = (v) => (v && typeof v === "object" ? [v.state, v.words, v.version] : typeof v === "number" ? [] : [v]).filter((x) => ["string", "boolean"].includes(typeof x)).map(String);
const same = (a, b) => (a.length > 1 || b.length > 1 ? a[0] === b[0] && a[2] === b[2] : a[0] === b[0]);
/** Which of the words that stood for it then is in the text and no longer goes: a version, more than one word, or a long one. A short word means too much. */
const repeats = (text, was, is) => was.find((w) => !is.includes(w) && (/\d/.test(w) ? w.length > 2 : w.includes(" ") || w.length > 5) && ` ${text.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ")} `.includes(` ${w.toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").trim()} `));
const WORDS = { title: (d) => d.title, problem: (d) => d.problem, note: (d) => d.note, question: (d) => d.ask?.text };

/**
 * `tell(text)`: whether the copilot's session took it. `busy()`: it is in the middle of a turn, where much is solved before one says it.
 * `hears(card)`: it is told of this card's agents in another way (bridge/attention.mjs), so once is enough. `thing(id)`: one thing of the world.
 */
export function createFacts({ stateDir, river, thing = () => null, tell = () => false, busy = () => false, hears = () => false, on = () => true, now = Date.now, still = STILL, worked = WORKED }) {
  const file = path.join(stateDir, "facts.json"), began = now();
  const told = { idle: {}, met: {}, typed: {} }; // task id -> when it was said, or for what it waited, or { field: { text, at, was: { name: how it stood }, old: since when it is, said } }
  try { const was = JSON.parse(fs.readFileSync(file, "utf8")); for (const k of Object.keys(told)) Object.assign(told[k], was[k]); } catch { /* nothing was said yet */ }
  let saved = JSON.stringify(told);
  function save() {
    const text = JSON.stringify(told);
    if (text === saved) return;
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(`${file}.half`, text, { mode: 0o600 });
    fs.renameSync(`${file}.half`, file);
    saved = text;
  }
  const idleSince = new Map(), worksSince = new Map(); // task id -> since when, as far as Void saw it
  const held = new Map(); // name -> how to let go of it: what cards wait for stays awake
  function keep(names) {
    for (const [name, release] of held) if (!names.has(name)) { held.delete(name); release(); }
    for (const name of names) if (!held.has(name)) held.set(name, river.hold(name));
  }
  /** For the owner, and for the others who manage: what is a sum of money goes before words are made of the value. */
  const both = (say) => { const [whole, lean] = [OWNER, ADMIN].map(say); return [whole, JSON.stringify(lean) === JSON.stringify(whole) ? null : lean]; };
  const look = (f, human) => (f && river.isName(f.name) ? factFrom(f, river.seenBy(f.name, human)) : factFrom(null, {}));

  // ---- `card/<id>` ----
  const cards = new Map(); // id -> Set of { tell, lost }
  let idles = new Map(), there = true;
  function show(id, to) {
    const t = thing(id);
    if (!there) { to.said = null; return to.lost("Void's own world does not answer"); }
    // A program is nothing to be shown in a sentence.
    const is = t && t.kind !== "spring" ? cardOf(t, idles.get(id)) : { state: "gone", words: "This card is not here any more" }, text = JSON.stringify(is), at = now();
    if (to.said?.text === text && Math.abs(at - to.said.at) < HOLDS / 4) return; // it still holds
    to.said = { text, at };
    to.tell(is, { for: HOLDS });
  }
  river.own("card", { open(id, how) { const to = { ...how }; if (!cards.has(id)) cards.set(id, new Set()); cards.get(id).add(to); show(id, to); return () => { cards.get(id)?.delete(to); if (!cards.get(id)?.size) cards.delete(id); }; } });

  /**
   * Words that an agent typed grow old, and nobody sees it. Void remembers how the card's live names stood when it first saw the words. A note
   * says how things are, so it is old when one of them stands otherwise; other words only when they repeat what is no longer so.
   */
  function typedOf(task, facts, t) {
    const was = told.typed[task.id] ?? {}, next = {}, out = [];
    for (const [field, of] of Object.entries(WORDS)) {
      const text = of(task.data);
      if (typeof text !== "string" || !text || namesIn(text).length) continue; // words with a live name in them follow it by themselves
      const one = was[field]?.text === text ? was[field] : { text, at: Math.min(t, was[field] ? t : task.updated_at_ms ?? t), was: {} };
      next[field] = one;
      const before = out.length;
      for (const f of facts) {
        const s = river.peek(f.name), is = s.known ? standOf(s.value) : [];
        if (!is.length) continue;
        const then = (one.was[f.name] ??= is);
        if (same(then, is)) continue;
        const says = repeats(text, then, is);
        if (field === "note" || says) { one.old ??= t; out.push({ field, label: look(f, ADMIN).label, at: iso(one.at), ...(says && { says }) }); break; }
      }
      if (out.length === before) delete one.old; // it goes again
    }
    if (Object.values(next).some((x) => Object.keys(x.was).length)) told.typed[task.id] = next; else delete told.typed[task.id];
    return out;
  }

  /** Everything that is due, in one line for each. Nothing is lost when nobody takes it. */
  function speak(due, words, mark) {
    if (due.length && tell(words(due))) for (const one of due) mark(one);
  }

  /** `world`: whether the world answers. When it does not, nobody knows how its cards stand. */
  function live({ things, agents, terminals, world = true }) {
    there = world;
    if (!on()) { keep(new Set()); return {}; }
    const all = things("task").filter((t) => t.data && !isRead(t.data)), out = {}, put = (id, more, others) => { out[id] = { ...out[id], ...more, ...(others && { others: { ...out[id]?.others, ...others } }) }; };
    const t = now(), due = [], ready = [], old = [], quiet = busy(), awake = new Set();
    idles = new Map();
    const says = all.filter(({ data }) => data.state === "now" && !data.auto && !isDone(data) && !waitsForYou(data)); // an automatic card follows its agent by itself
    if (says.some(({ data }) => namesOf(data).some((n) => TERMINAL.test(n) && computerOf(n)))) awake.add("computer");
    const far = river.peek("computer"), computers = far.known ? far.value.computers?.map((c) => ({ ...c, state: c.online ? "connected" : "away" })) ?? null : null;
    for (const task of says) {
      const idle = idleOf(task, { agents, terminals, computers, fresh: t - began < still });
      if (idle === "unknown") continue;
      if (!idle) {
        idleSince.delete(task.id);
        if (!worksSince.has(task.id)) worksSince.set(task.id, t);
        if (t - worksSince.get(task.id) >= worked) delete told.idle[task.id];
        continue;
      }
      worksSince.delete(task.id);
      if (!idleSince.has(task.id)) idleSince.set(task.id, t);
      idles.set(task.id, idle);
      put(task.id, { idle });
      if (told.idle[task.id] || quiet || t - idleSince.get(task.id) < still) continue;
      if (hears(task.id)) told.idle[task.id] = t; else due.push({ task, idle });
    }
    const goes = new Set(says.map((x) => x.id)), known = things("task").length > 0; // a world that does not answer yet has no tasks, and says nothing of them
    for (const of of [idleSince, worksSince]) for (const id of of.keys()) if (!goes.has(id)) of.delete(id);
    if (known) for (const id of Object.keys(told.idle)) if (!goes.has(id)) delete told.idle[id];

    for (const [id, those] of cards) for (const to of those) show(id, to);

    const waiting = new Map();
    for (const task of all) {
      const { data } = task, facts = list(data.facts).map(named), [want] = list([data.waits_for]), waited = want && named(want), good = facts.filter((f) => f && river.isName(f.name)); // what it waits for says on the card by itself how it is
      if (facts.length) { const [its, theirs] = both((human) => facts.map((f) => look(f, human))); put(task.id, { facts: its }, theirs && { facts: theirs }); }
      const typed = isDone(data) || data.auto ? [] : typedOf(task, good, t);
      if (typed.length) { put(task.id, { typed }); if (!quiet) old.push(...typed.filter(({ field }) => { const one = told.typed[task.id][field]; return !one.said && t - one.old >= still; }).map((x) => ({ task, ...x }))); }
      if (!want || data.state !== "waiting" || isDone(data) || waitsForYou(data)) continue;
      const known = waited && river.isName(waited.name);
      if (known) { awake.add(waited.name); if (!held.has(waited.name)) held.set(waited.name, river.hold(waited.name)); }
      const [waits, theirs] = both((human) => waitsFrom(known ? want : {}, known ? river.seenBy(waited.name, human) : { known: false })), key = JSON.stringify(want);
      waiting.set(task.id, key);
      put(task.id, { waits }, theirs && { waits: { ...theirs, met: waits.met } });
      if (waits.met && told.met[task.id] !== key && !quiet) ready.push({ task, waits, key });
    }
    keep(awake);
    if (known) for (const id of Object.keys(told.typed)) if (!all.some((x) => x.id === id)) delete told.typed[id];
    if (known) for (const [id, key] of Object.entries(told.met)) if (waiting.get(id) !== key) delete told.met[id];

    const timed = ({ why, since, when }) => `${why.replace(/^\w/, (c) => c.toLowerCase())}${since || when ? ` ${since ? "since" : "at"} ${(since ?? when).slice(0, 16)}Z` : ""}`;
    const card = ({ id, data }) => `${quote(data.title, 80)} (${id})`;
    speak(due, (its) => `${its.length === 1 ? "This card says" : "These cards say"} now, but no agent is seen at work on ${its.length === 1 ? "it" : "them"}: ${its.map(({ task, idle }) => `${card(task)}, ${timed(idle)}`).join("; ")}. Give the work to somebody, or set the state to what is true.`, ({ task }) => { told.idle[task.id] = t; });
    speak(ready, (its) => `What ${its.length === 1 ? "a card" : "some cards"} waited for is there: ${its.map(({ task, waits, key }) => `${card(task)} can go on, ${quote(waits.label, 60)} ${waits.until}`).join("; ")}. Go on with ${its.length === 1 ? "it" : "them"}, and set the state.`, ({ task, key }) => { told.met[task.id] = key; });
    speak(old, (its) => `Words that were typed on ${its.length === 1 ? "a card are" : "cards are"} older than what they speak of: ${its.map(({ task, field, label, says }) => `the ${field} of ${card(task)}, ${says ? `which says ${quote(says, 60)}` : `since ${quote(label, 60)} changed`}`).join("; ")}. Write them anew, or put the live name into them, as {name}, so that they stay true.`, ({ task, field }) => { told.typed[task.id][field].said = true; });
    save();
    return out;
  }
  return {
    live,
    /** Before the copilot reads cards: what they name is read, for a moment at most. */
    async look({ things }) {
      if (!on()) return;
      const names = things("task").filter((t) => t.data && !isRead(t.data)).flatMap((t) => list(t.data.facts).map(named)).flatMap((f) => (f && river.isName(f.name) && !river.peek(f.name).known ? f.name : []));
      if (names.length) await river.read([...new Set(names)], 3000);
    },
  };
}

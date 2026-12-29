/**
 * What is true of a task now, beside what somebody typed on its card. Nothing here writes to a card: it goes there as `live`, and the
 * copilot hears of it once.
 *
 *   live[task].facts   [{ label, state, words, tone?, since?, when?, at? }]: the things its `facts` name, as Void read them (sources.mjs)
 *   live[task].waits   the same of the one thing its `waits_for` names, with `until` ("is done") and `met`: whether that is so now
 *   live[task].idle    { word, why, since?, when? } when it says `now` and nobody works on it. What nobody can know is not said.
 *
 * `told` is kept in a file, so that a new start of Void does not tell it again.
 */
import fs from "node:fs";
import path from "node:path";
import { quote } from "../../bridge/attention.mjs";
import { isDone, isRead, waitsForYou } from "../../web/app/src/queue.ts";
import { computerOf, createSources, TERMINAL, WAITS } from "./sources.mjs";

const STILL = 60_000; // that nobody works on it: they may just begin, or go on
const WORKED = 10 * 60_000; // after so much new work, stopping is news again
const AT_WORK = new Set(["working", "quiet"]); // a subagent that has not ended
const NOBODY = "Nobody is on it";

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

/**
 * `tell(text)`: whether the copilot's session took it. `busy()`: it is in the middle of a turn, where much is solved before one says it.
 * `hears(card)`: it is told of this card's agents in another way (bridge/attention.mjs), so once is enough.
 */
export function createFacts({ stateDir, tell = () => false, busy = () => false, hears = () => false, on = () => true, now = Date.now, sources = createSources({ now }), still = STILL, worked = WORKED }) {
  const file = path.join(stateDir, "facts.json"), began = now();
  const told = { idle: {}, met: {} }; // task id -> when it was said, or for what it waited
  try { const was = JSON.parse(fs.readFileSync(file, "utf8")); Object.assign(told.idle, was.idle); Object.assign(told.met, was.met); } catch { /* nothing was said yet */ }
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

  function waitsOf(want, seen) {
    const its = Object.hasOwn(WAITS, want.kind) ? WAITS[want.kind] : null, is = its && Object.hasOwn(its, want.is) ? its[want.is] : null, fact = sources.look(want, seen);
    if (!is) return { ...fact, until: "is ready", met: false, state: "unknown", words: "Not known: the card does not say what has to happen" };
    const until = want.kind === "release" && typeof want.version === "string" ? `${want.version.replace(/^v(?=\d)/i, "")} ${is[0]}` : want.kind === "page" && want.has === undefined && want.lacks === undefined ? "answers" : is[0];
    return { ...fact, until, met: is.slice(1).includes(fact.state) };
  }

  /** Everything that is due, in one line for each of the two. Nothing is lost when nobody takes it. */
  function speak(due, words, mark) {
    if (due.length && tell(words(due))) for (const one of due) mark(one);
  }

  function live({ things, agents, terminals }) {
    if (!on()) return {};
    const all = things("task").filter((t) => t.data && !isRead(t.data)), out = {}, put = (id, more) => { out[id] = { ...out[id], ...more }; };
    const seen = { things, terminals, idle: new Map() }, t = now(), due = [], ready = [], quiet = busy();
    const says = all.filter(({ data }) => data.state === "now" && !data.auto && !isDone(data) && !waitsForYou(data)); // an automatic card follows its agent by itself
    const far = says.some(({ data }) => namesOf(data).some((n) => TERMINAL.test(n) && computerOf(n)));
    const computers = far ? sources.computers()?.raw ?? null : null;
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
      seen.idle.set(task.id, idle);
      put(task.id, { idle });
      if (told.idle[task.id] || quiet || t - idleSince.get(task.id) < still) continue;
      if (hears(task.id)) told.idle[task.id] = t; else due.push({ task, idle });
    }
    const goes = new Set(says.map((x) => x.id)), known = things("task").length > 0; // a world that does not answer yet has no tasks, and says nothing of them
    for (const of of [idleSince, worksSince]) for (const id of of.keys()) if (!goes.has(id)) of.delete(id);
    if (known) for (const id of Object.keys(told.idle)) if (!goes.has(id)) delete told.idle[id];

    const waiting = new Map();
    for (const task of all) {
      const { data } = task, facts = list(data.facts);
      if (facts.length) put(task.id, { facts: facts.map((f) => sources.look(f, seen)) });
      const [want] = list([data.waits_for]);
      if (!want || data.state !== "waiting" || isDone(data) || waitsForYou(data)) continue;
      const waits = waitsOf(want, seen), key = JSON.stringify(want);
      waiting.set(task.id, key);
      put(task.id, { waits });
      if (waits.met && told.met[task.id] !== key && !quiet) ready.push({ task, waits, key });
    }
    if (known) for (const [id, key] of Object.entries(told.met)) if (waiting.get(id) !== key) delete told.met[id];

    const timed = ({ why, since, when }) => `${why.replace(/^\w/, (c) => c.toLowerCase())}${since || when ? ` ${since ? "since" : "at"} ${(since ?? when).slice(0, 16)}Z` : ""}`;
    const card = ({ id, data }) => `${quote(data.title, 80)} (${id})`;
    speak(due, (its) => `${its.length === 1 ? "This card says" : "These cards say"} now, but no agent is seen at work on ${its.length === 1 ? "it" : "them"}: ${its.map(({ task, idle }) => `${card(task)}, ${timed(idle)}`).join("; ")}. Give the work to somebody, or set the state to what is true.`, ({ task }) => { told.idle[task.id] = t; });
    speak(ready, (its) => `What ${its.length === 1 ? "a card" : "some cards"} waited for is there: ${its.map(({ task, waits, key }) => `${card(task)} can go on, ${quote(waits.label, 60)} ${waits.until}`).join("; ")}. Go on with ${its.length === 1 ? "it" : "them"}, and set the state.`, ({ task, key }) => { told.met[task.id] = key; });
    save();
    sources.tidy();
    return out;
  }
  return { live };
}

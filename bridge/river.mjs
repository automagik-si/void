/**
 * The river: any value under a name, the newest one kept, and only for as long as it may count as true (docs/RIVER.md).
 *
 * The part of a name before the first "/" says who reads it: a source, { open(ask, { tell, lost, live }) => close, everybody? }. That is a
 * spring (springs.mjs), something Void knows itself (`own`), or what others put into NATS (nats-bed.mjs). A source is opened once for each
 * name, however many look, and closed a moment after nobody does. Whether a value still counts nobody here has to say: whoever shows it
 * asks web/app/src/lease.ts with their own clocks.
 */
import { clock, filled, LOOKING, NAME, namesIn, NOBODY, NOT_SHOWN, PRIVATE, seen, slipped, spoken } from "../web/app/src/lease.ts";
import { withoutSums } from "./guest-view.mjs";
import { isOwner, manages } from "./roles.mjs";

const MOST = { value: 64 * 1024, page: 400, names: 2000, inputs: 100 };
const LEASE = 60_000; // when nobody says for how long
const NOT_SAID = "What reads it did not say for how long it counts";
const fail = (status, error, message) => ({ ok: false, status, error, message });
export const partsOf = (name) => { const at = name.indexOf("/"); return at < 0 ? [name, ""] : [name.slice(0, at), name.slice(at + 1)]; };

export function createRiver({ now = clock, quiet = 20_000, gather = 40, look = 2000, onTold = () => {} } = {}) {
  const names = new Map(); // name -> { name, reading, text, v, holders, inputs, close, rest }. v: the number of this value, never the same for two
  const own = new Map(), others = []; // first part -> source; (first part) => source or null
  const pages = new Map(); // which page -> { human, send, held: name -> release, told: name -> v, due }
  const memory = new Map(); // first part -> Set of names: what the program that reads it has read of others since it began, under whichever of its names
  const start = Math.random().toString(36).slice(2, 10); let numbers = 0; // the number of a value never comes again, also not after a new start of Void

  const sourceOf = (first) => own.get(first) ?? others.reduce((found, of) => found ?? of(first), null);
  const left = ({ reading: r }) => (!r || r.why !== undefined ? 0 : r.lease === null ? Infinity : r.lease - (now().mono - r.from.mono));
  const peek = (name) => seen(names.get(name)?.reading, now());
  /**
   * All that a name is made of, down to the last: what it read since it was opened, also if it listens no more, what the value that is kept came from,
   * and what its program read for any of its names: one process serves them all, and nobody sees what it keeps in a variable.
   */
  function madeOf(name, all = new Set()) {
    if (all.has(name)) return all;
    all.add(name);
    const one = names.get(name);
    for (const n of [...(one?.inputs.keys() ?? []), ...(one?.reading?.of ?? []), ...(memory.get(partsOf(name)[0]) ?? [])]) madeOf(n, all);
    return all;
  }
  /** Whether everybody may read it: its spring says so, and that goes for all it was made of. */
  const isOpen = (name) => [...madeOf(name)].every((n) => sourceOf(partsOf(n)[0])?.everybody === true);
  /** It hands this one to the program that reads `one`. Names that everybody could read until now may not be that any more, and who shows them hears it. */
  function remembers(one, name) {
    const [first] = partsOf(one.name), had = memory.get(first) ?? new Set(), more = [...madeOf(name)].filter((n) => !had.has(n));
    if (!more.length) return;
    const were = [...names.values()].filter((o) => isOpen(o.name));
    memory.set(first, new Set([...had, ...more]));
    for (const o of were) if (!isOpen(o.name)) { for (const hear of [...o.holders]) hear(peek(o.name), o); onTold(o.name); }
  }
  const asksFor = (name, wanted) => name === wanted || [...(names.get(name)?.inputs.keys() ?? [])].some((n) => asksFor(n, wanted));

  function put(one, reading) {
    one.reading = reading;
    // Stays with the value when the name is closed and lets go of them, and when the program has ended.
    reading.of = [...new Set([...one.inputs.keys(), ...(memory.get(partsOf(one.name)[0]) ?? [])].flatMap((n) => [...madeOf(n)]))].filter((n) => n !== one.name);
    for (const hear of [...one.holders]) hear(peek(one.name), one);
    onTold(one.name);
  }
  function lost(one, why) { put(one, { why: String(why).slice(0, 300), at: one.reading?.at, from: now(), lease: null }); }
  function open(one) {
    const [first, ask] = partsOf(one.name), source = sourceOf(first), mine = (one.turn = {});
    const still = (run) => (...args) => { if (one.turn === mine) run(...args); }; // what an opening before this one still says is not heard
    if (!source) return lost(one, `${NOBODY} “${first}”`);
    try {
      one.close = source.open(ask, {
        tell: still((value, { for: lease = LEASE, at } = {}) => {
          const text = JSON.stringify(value) ?? "null", from = now(), read = Number.isFinite(at) ? Math.min(at, from.wall) : from.wall;
          if (text.length > MOST.value) return lost(one, "It is too long to be shown");
          if (lease !== Infinity && !(Number.isFinite(lease) && lease > 0)) return lost(one, NOT_SAID); // never by mistake for good
          if (at !== undefined && !Number.isFinite(at)) return lost(one, "What reads it did not say when that was");
          // It never outlives what it was made of.
          const inputs = [...one.inputs.keys()], gone = inputs.map(peek).find((s) => !s.known);
          if (gone) return lost(one, gone.why);
          const most = Math.min(lease, ...inputs.map((n) => left(names.get(n)))) - (from.wall - read);
          if (one.text !== text || !one.v) one.v = `${start}-${++numbers}`;
          one.text = text;
          put(one, { value: JSON.parse(text), at: read, from, lease: most === Infinity ? null : Math.max(0, most) });
        }),
        lost: still((why) => lost(one, why)),
        /** Another name, for a value that is made of it. Who stops to hear of it has read it all the same, so it stays one of the inputs until the name is closed. */
        live: (name, hear) => {
          if (one.turn !== mine) return () => {};
          if (!NAME.test(name)) { lost(one, "It asks for something without a name"); return () => {}; }
          if (asksFor(name, one.name)) { lost(one, "It asks for itself"); return () => {}; }
          const ear = { hear }, input = one.inputs.get(name), each = still((s, ears) => { if (!s.known) { if (ears.size) lost(one, s.why); } else { if (ears.size) remembers(one, name); for (const e of [...ears]) e.hear(s.value, s); } });
          if (input) {
            input.ears.add(ear);
            if (names.get(name)?.reading) each(peek(name), new Set([ear]));
          } else {
            if (one.inputs.size >= MOST.inputs) { lost(one, "It reads too many other names"); return () => {}; }
            const made = { ears: new Set([ear]), release: () => {} };
            one.inputs.set(name, made);
            made.release = hold(name, (s) => each(s, made.ears));
            if (one.inputs.get(name) !== made) made.release(); // what it heard at once closed it
          }
          return () => { one.inputs.get(name)?.ears.delete(ear); };
        },
      }, one.name) ?? null;
    } catch (err) { console.error(`[river] ${one.name}: ${err.message}`); lost(one, "It could not be read"); }
  }
  function close(one) {
    one.turn = null;
    const { close: end, inputs } = one;
    one.close = null; one.inputs = new Map();
    for (const { release } of inputs.values()) release();
    try { end?.(); } catch (err) { console.error(`[river] ${one.name}: ${err.message}`); }
  }
  /** `hear(seen)` at once when something is known of it, and with each word of its source. Returns how to let go of it. */
  function hold(name, hear = () => {}) {
    let one = names.get(name);
    if (!one) names.set(name, (one = { name, reading: null, text: null, holders: new Set(), inputs: new Map(), close: null, turn: null, rest: null }));
    clearTimeout(one.rest);
    const mine = (s) => hear(s, one); // the same `hear` may be there twice
    one.holders.add(mine);
    if (one.reading && (one.turn || peek(name).known)) mine(peek(name)); // what still counts is there at once
    if (!one.turn) {
      if (one.reading && !peek(name).known) one.reading = { why: LOOKING, at: one.reading.at, from: now(), lease: null };
      open(one);
    }
    let gone = false;
    return () => {
      if (gone) return;
      gone = true;
      one.holders.delete(mine);
      if (one.holders.size) return;
      one.rest = setTimeout(() => { if (one.holders.size) return; close(one); if (names.size > MOST.names || left(one) <= 0) names.delete(name); }, quiet);
      one.rest.unref?.();
    };
  }
  /** Asked anew, as after a sleep, or when who reads it is another now. Until then nothing is known. */
  function again(which) {
    for (const one of [...names.values()]) if (which(partsOf(one.name)[0])) {
      if (!one.turn) { names.delete(one.name); continue; }
      close(one);
      if (one.reading) put(one, { why: LOOKING, at: one.reading.at, from: now(), lease: null });
      open(one);
    }
  }
  let last = now();
  const looking = setInterval(() => { const t = now(); if (slipped(last, t)) again(() => true); last = t; for (const one of names.values()) if (!one.turn && left(one) <= 0) names.delete(one.name); }, look);
  looking.unref?.();

  // ---- What stands on a page ----
  const mayRead = (name, human) => manages(human) || isOpen(name);
  /** How it is for this reader, null for everybody. Every value that leaves the river goes through here, before anything makes words of it: to a page, an agent, a card, a message, NATS. */
  function seenBy(name, human) {
    if (!mayRead(name, human)) return { known: false, why: PRIVATE };
    const s = peek(name);
    if (!s.known || isOwner(human) || !s.value || typeof s.value !== "object") return s;
    const value = withoutSums(s.value);
    return JSON.stringify(value) === JSON.stringify(s.value) ? s : { ...s, value, less: true };
  }
  /** For the line to a page: ages and not times, because its clock is another one. The value is left out where the page has it. */
  function wire(name, human, told) {
    if (!mayRead(name, human)) return { why: PRIVATE, no: true };
    const one = names.get(name), r = one?.reading, s = seenBy(name, human), age = s.at === undefined ? {} : { age: Math.max(0, now().wall - s.at) };
    if (!s.known) { told?.delete(name); return { why: s.why, ...age }; }
    const same = told?.get(name) === one.v;
    told?.set(name, one.v);
    return { ...(!same && { value: s.value, ...(s.less && { less: true }) }), v: one.v, ...age, left: r.lease === null ? null : left(one) };
  }
  function flush(page) {
    page.due = null;
    const at = [...page.fresh].filter((n) => page.held.has(n));
    page.fresh.clear();
    if (at.length && page.send({ type: "river", t: now().mono, now: Object.fromEntries(at.map((n) => [n, wire(n, page.human, page.told)])) }) === false) leave(page.id);
  }
  function leave(id) {
    const page = pages.get(id);
    if (!page) return;
    pages.delete(id);
    clearTimeout(page.due);
    for (const release of page.held.values()) release();
  }
  /** These names, and no others, stand on this page now. Answers how they are, all of them whole. */
  function watch(id, human, wanted, send) {
    if (!Array.isArray(wanted) || wanted.length > MOST.page || !wanted.every((n) => typeof n === "string" && NAME.test(n))) return fail(400, "bad_names", `names is a list of at most ${MOST.page} names.`);
    if (pages.has(id) && pages.get(id).human?.id !== human?.id) leave(id);
    let page = pages.get(id);
    if (!page) pages.set(id, (page = { id, held: new Map(), told: new Map(), fresh: new Set(), due: null }));
    Object.assign(page, { human, send });
    const all = new Set(wanted);
    for (const [name, release] of page.held) if (!all.has(name)) { page.held.delete(name); page.told.delete(name); release(); }
    // What somebody may not read is not even opened for them: their looking wakes nothing.
    for (const name of all) if (!page.held.has(name) && mayRead(name, human)) {
      page.held.set(name, () => {});
      page.held.set(name, hold(name, () => { page.fresh.add(name); page.due ??= setTimeout(() => flush(page), gather); }));
    }
    page.told.clear();
    return { ok: true, t: now().mono, now: Object.fromEntries([...all].map((n) => [n, wire(n, human, page.told)])) };
  }

  /**
   * Words with live names in them that leave Void, as a message does: how they are now stands there instead. Other braces stay. `human`: who
   * reads them, null for others. Then what is not for everybody, and sums of money, stay out: { text, left_out: those names }.
   */
  async function fill(text, human) {
    const wanted = [...new Set(namesIn(text))].filter((n) => sourceOf(partsOf(n)[0])), left_out = new Set();
    if (!wanted.length) return { text, left_out: [] };
    await read(wanted.filter((n) => mayRead(n, human)), 5000);
    const said = filled(text, (n, part) => {
      if (!wanted.includes(n)) return null;
      const s = seenBy(n, human); // asked only now: what was read says what it is made of
      if (s.why === PRIVATE || (s.less && spoken(s, part) !== spoken(peek(n), part))) left_out.add(n);
      return s.why === PRIVATE ? NOT_SHOWN : s.why === LOOKING ? { ...s, why: "It did not answer" } : s;
    });
    return { text: said, left_out: [...left_out] };
  }
  /** How they are, whole, as only the owner may have them (`seenBy` for anybody else): waits up to `wait` ms for those of which nothing is known yet. */
  async function read(wanted, wait = 8000) {
    const releases = [];
    await Promise.all(wanted.map((name) => new Promise((done) => {
      const timer = setTimeout(done, wait);
      releases.push(hold(name, (s) => { if (s.known || s.why !== LOOKING) { clearTimeout(timer); done(); } }));
    })));
    const out = Object.fromEntries(wanted.map((n) => [n, peek(n)]));
    for (const release of releases) release();
    return out;
  }

  return {
    /** ms for which it still counts here; Infinity: for good. */
    left: (name) => left(names.get(name) ?? {}),
    isName: (n) => typeof n === "string" && NAME.test(n),
    hold, peek, read, seenBy, fill, again, watch, leave, isOpen, mayRead,
    /** The program that reads this first part has ended, and with it what it kept. Its values still know what they came from. */
    forgets: (first) => { memory.delete(first); },
    /** Something Void itself knows, under a first part of its own. No spring gets that name. */
    own: (first, source) => { own.set(first, source); again((f) => f === first); },
    owns: (first) => own.has(first),
    /** Who else reads: the first that knows the first part. */
    from: (of) => { others.push(of); },
    /** Every name of which something is known or wanted. */
    list: () => [...names.values()].map((o) => ({ name: o.name, looked_at: o.holders.size > 0, ...peek(o.name) })),
    held: (first) => [...names.values()].some((o) => o.turn && partsOf(o.name)[0] === first),
    close() { clearInterval(looking); for (const id of [...pages.keys()]) leave(id); for (const one of names.values()) { clearTimeout(one.rest); close(one); } },
  };
}

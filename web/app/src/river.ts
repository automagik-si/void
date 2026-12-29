/**
 * The river on this page (docs/RIVER.md): the live names that stand on the screen, and no others, are asked for and followed over the line
 * the page already has. Whether a value still counts this page decides itself, once a second, with its own clocks (lease.ts): when the
 * line is cut or the computer slept, nobody comes to say so.
 */
import { useEffect, useState, type RefObject } from "react";
import { clock, seen, slipped, type Clock, type Reading, type Seen } from "./lease";

type Wire = { value?: unknown; less?: boolean; v?: string; why?: string; age?: number; left?: number | null }; // v: the number of this value. Without a value it renews the one with that number
type Kept = Reading & { v?: string; sent: number }; // sent: when Void said it, by its own clock
const kept = new Map<string, Kept>(), looks = new Map<string, Set<() => void>>(), shown = new Map<string, string>(); // shown: how it stood when who shows it last heard
const CUT = 5000, SILENT = 40_000; // the browser said that the line is gone; nothing came for longer than two beats of the server
const HIDDEN = 60_000, AGAIN = 2000;
let heardAt = clock(), cutAt: Clock | null = null, quickest = Infinity, last = clock(), hiddenAt = 0, down = false;

const lineDown = (now: Clock) => (cutAt !== null && now.mono - cutAt.mono > CUT) || now.mono - heardAt.mono > SILENT || slipped(heardAt, now);
/** Since when this page has had no line to Void, in ms; null while it has one. */
export const cutSince = () => (lineDown(clock()) ? heardAt.wall : null);
export function seenNow(name: string): Seen {
  const now = clock(), s = seen(kept.get(name), now);
  return s.known && lineDown(now) ? { known: false, why: "This page has no line to Void", at: Math.min(s.at ?? Infinity, heardAt.wall) } : s;
}

/** Wakes who shows a name, when what they show is no longer so. */
function wake(names: Iterable<string>) {
  for (const name of names) {
    const s = seenNow(name), is = JSON.stringify([s.known, s.value, s.why, s.at && Math.floor(s.at / 60_000)]);
    if (shown.get(name) === is) continue;
    shown.set(name, is);
    looks.get(name)?.forEach((f) => f());
  }
}
/**
 * `sent`: the server's clock that only runs forward, when it said this. The quickest message so far says what one that was held up on its way has
 * lost. An answer and the line overtake each other: of each name only what was said last counts.
 */
function take(now: Record<string, Wire>, sent: number, asked?: Clock) {
  const t = clock();
  quickest = Math.min(quickest, t.mono - sent);
  const late = Math.max(t.mono - sent - quickest, asked ? t.mono - asked.mono : 0), from = { wall: t.wall - late, mono: t.mono - late };
  let missing = false;
  for (const [name, m] of Object.entries(now)) {
    const at = m.age === undefined ? undefined : from.wall - m.age, old = kept.get(name);
    if (old && old.sent > sent) continue;
    if (m.why !== undefined) kept.set(name, { why: m.why, at, from, lease: null, sent });
    else if ("value" in m || (old?.why === undefined && old?.v === m.v)) kept.set(name, { value: "value" in m ? m.value : old!.value, less: "value" in m ? m.less : old!.less, v: m.v, at, from, lease: m.left ?? null, sent });
    else missing = true; // it was told that nothing changed, and holds another value
  }
  if (missing) ask();
  wake(Object.keys(now));
}

let timer: ReturnType<typeof setTimeout> | undefined, asking = false, more = false, told = "";
const ask = (ms = 30) => { told = ""; clearTimeout(timer); timer = setTimeout(sync, ms); };
/** Says which names stand here now, and gets how they are. */
async function sync() {
  if (asking) { more = true; return; }
  const names = hiddenAt && Date.now() - hiddenAt > HIDDEN ? [] : [...looks.keys()].slice(0, 400), text = names.join("\n");
  const line = (window as { VoidLine?: string }).VoidLine; // matrix.js: what Void calls the line of this page
  if (text === told || !line) return;
  asking = true; more = false;
  const began = clock();
  try {
    const r = await fetch("/api/river", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ line, names }), signal: AbortSignal.timeout(10_000) }), d = await r.json();
    if (!d.ok) throw new Error(d.message);
    if ((window as { VoidLine?: string }).VoidLine !== line) { more = true; return; } // Void began anew meanwhile, and its clock too
    told = text;
    heardAt = clock(); // Void answers only a page that has its line
    take(d.now, d.t, began);
  } catch { if (looks.size) { clearTimeout(timer); timer = setTimeout(sync, AGAIN); } } finally { asking = false; if (more) ask(0); }
}

/** Until it is let go, `f` hears when the value of this name is another, or does not count any more. */
export function look(name: string, f: () => void) {
  if (!looks.has(name)) looks.set(name, new Set());
  looks.get(name)!.add(f);
  clearTimeout(timer);
  timer = setTimeout(sync, 30);
  return () => {
    looks.get(name)?.delete(f);
    if (looks.get(name)?.size) return;
    looks.delete(name); shown.delete(name);
    if (kept.size > 2000) for (const n of kept.keys()) if (!looks.has(n)) kept.delete(n);
    clearTimeout(timer);
    timer = setTimeout(sync, 1000);
  };
}

if (typeof document !== "undefined") { // the tests of what only draws have none
addEventListener("void-sse-event", (e) => {
  const d = (e as CustomEvent).detail;
  heardAt = clock(); cutAt = null;
  if (d?.type === "init") { quickest = Infinity; for (const k of kept.values()) { k.sent = -Infinity; k.v = undefined; } ask(0); } // a new line, and perhaps another start of Void with a clock of its own
  if (d?.type === "river" && d.t !== undefined) take(d.now, d.t); // without a time Void only tries whether the line is there
  tick();
});
addEventListener("void-beat", () => { heardAt = clock(); cutAt = null; });
addEventListener("void-away", () => { cutAt ??= clock(); });
document.addEventListener("visibilitychange", () => { hiddenAt = document.hidden ? Date.now() : 0; if (document.hidden) setTimeout(() => { if (hiddenAt) ask(); }, HIDDEN + 100); else { tick(); ask(0); } });
setInterval(tick, 1000);
}
/** What nobody comes to say: a lease that ended, a line that is silent, a night's sleep. */
function tick() {
  const now = clock();
  if (slipped(last, now)) { quickest = Infinity; ask(0); }
  last = now;
  if (lineDown(now) !== down) { down = !down; dispatchEvent(new Event("void-line")); }
  wake([...looks.keys()]);
}

// ---- For what is drawn ----
const watched = new WeakMap<Element, (inSight: boolean) => void>();
let sight: IntersectionObserver | null = null;
/** Whether an element is on the screen; it counts for two more seconds, so that moving the canvas asks for nothing anew. */
export function useSight(at: RefObject<Element | null>) {
  const [is, set] = useState(false);
  useEffect(() => {
    const el = at.current;
    if (!el) return;
    let gone: ReturnType<typeof setTimeout> | undefined;
    watched.set(el, (now) => { clearTimeout(gone); if (now) set(true); else gone = setTimeout(set, 2000, false); });
    (sight ??= new IntersectionObserver((all) => { for (const e of all) watched.get(e.target)?.(e.isIntersecting); })).observe(el);
    return () => { clearTimeout(gone); sight?.unobserve(el); };
  }, []);
  return is;
}
/** These names, followed while `at` is on the screen. */
export function useRiver(names: string[], at: RefObject<Element | null>): (name: string) => Seen {
  const [, again] = useState(0), inSight = useSight(at), key = names.join("\n");
  useEffect(() => {
    if (!inSight || !key) return;
    const f = () => again((n) => n + 1), off = key.split("\n").map((n) => look(n, f));
    return () => off.forEach((end) => end());
  }, [key, inSight]);
  return seenNow;
}

/**
 * Where a face's code runs: a worker inside the thing's frame. Faces are written by agents and by strangers, so nothing
 * here is trusted by anybody outside, and nothing outside can be reached: no page, no network, no storage, no other
 * worker. What it returns goes to frame.ts as a list of changes, and that decides what is drawn. When it hangs, the
 * frame ends this worker and nothing else stops.
 */
import { canvas, connect, flush, happened, root } from "./dom"; // first: Preact looks for `document` when it loads
import * as React from "preact/compat";
import { isPlain, LOOKING, namesIn, piecesOf, spoken, unknownWords } from "../lease";

type State = { me: Thing; world: Thing[]; live: unknown; view: Record<string, unknown> };
type Thing = { id: string; kind: string; version: number; data: Record<string, unknown>; status: string };

const send = postMessage.bind(globalThis) as (message: unknown) => void;
const hear = addEventListener.bind(globalThis);

// A face draws in two dimensions, in memory and no larger than this, on a canvas the frame made. It can make none itself,
// and nothing that would let a drawing run on the graphics card, where a slow one holds up the whole page.
const MAX_SIDE = 1200;
const Canvas = (globalThis as { OffscreenCanvas?: { prototype: OffscreenCanvas } }).OffscreenCanvas;
if (Canvas) {
  const proto = Canvas.prototype, context = proto.getContext as (this: OffscreenCanvas, type: string, how: object) => unknown;
  const fixed = (name: string, is: PropertyDescriptor) => Object.defineProperty(proto, name, { configurable: false, ...is });
  fixed("getContext", { writable: false, value(this: OffscreenCanvas, type: unknown) { return type === "2d" ? context.call(this, "2d", { willReadFrequently: true }) : null; } });
  for (const side of ["width", "height"]) {
    const { get, set } = Object.getOwnPropertyDescriptor(proto, side)!;
    fixed(side, { get, set(this: OffscreenCanvas, v: unknown) { set!.call(this, Math.max(0, Math.min(MAX_SIDE, Math.floor(Number(v)) || 0))); } });
  }
  for (const name of ["constructor", "convertToBlob", "transferToImageBitmap"]) fixed(name, { writable: false, value: undefined });
}

// While nobody sees what a face draws, its animation frames wait and its intervals skip.
let seen = true, pending = 0, frames = 0;
const waiting = new Map<number, (at: number) => void>();
const nextFrame = (globalThis as { requestAnimationFrame?: typeof requestAnimationFrame }).requestAnimationFrame?.bind(globalThis);
const every = setInterval.bind(globalThis) as (f: () => void, ms?: number) => number;
function pump() {
  if (pending || !seen || !waiting.size || !nextFrame) return;
  pending = nextFrame((at) => {
    pending = 0;
    if (seen) for (const [id, f] of [...waiting]) if (waiting.delete(id)) try { f(at); } catch (e) { queueMicrotask(() => { throw e; }); }
    pump();
  });
}
Object.assign(globalThis, {
  requestAnimationFrame: (f: (at: number) => void) => { waiting.set(++frames, f); pump(); return frames; },
  cancelAnimationFrame: (id: number) => { waiting.delete(id); },
  setInterval: (f: unknown, ms?: number, ...args: unknown[]) => every(() => { if (seen && typeof f === "function") f(...args); }, ms),
});

// What a face may use besides the language itself. The policy of the frame already forbids the network; this leaves nothing to try it with.
const KEEP = new Set(("Object Function Array Number parseFloat parseInt Infinity NaN undefined Boolean String Symbol Date Promise RegExp Error AggregateError EvalError RangeError ReferenceError " +
  "SyntaxError TypeError URIError globalThis JSON Math Intl ArrayBuffer Uint8Array Int8Array Uint16Array Int16Array Uint32Array Int32Array BigUint64Array BigInt64Array Uint8ClampedArray " +
  "Float32Array Float64Array DataView Map BigInt Set Iterator WeakMap WeakSet WeakRef Proxy Reflect decodeURI decodeURIComponent encodeURI encodeURIComponent isFinite isNaN console " +
  "self document performance setTimeout clearTimeout setInterval clearInterval requestAnimationFrame cancelAnimationFrame queueMicrotask structuredClone atob btoa URL URLSearchParams " +
  "TextEncoder TextDecoder crypto constructor __void").split(" "));
for (let o: object | null = globalThis; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
  for (const name of Object.getOwnPropertyNames(o)) if (!KEEP.has(name)) {
    try { delete (o as Record<string, unknown>)[name]; } catch { /* it cannot be deleted: hidden below */ }
    if (name in globalThis) try { Object.defineProperty(globalThis, name, { value: undefined }); } catch { /* the policy still holds */ }
  }
}

const words = (e: unknown) => String((e as Error)?.message ?? e).slice(0, 500);
/** It cannot go on. What it drew last stays: the changes that were not sent yet are not sent. */
function stop(e: unknown) { connect(null); send({ t: "bad", why: words(e) }); }

let state: State | null = null;
const watching = new Set<() => void>();
function useThing(): State {
  const [, again] = React.useState(0);
  React.useLayoutEffect(() => { const f = () => again((n) => n + 1); watching.add(f); return () => { watching.delete(f); }; }, []);
  return state!;
}

type Question = { kind?: string; id?: string; since?: number | string; until?: number | string; step?: number; fields?: string[] };
type Past = { points: { id: string; at: number; data: Record<string, unknown> }[]; from: number | null; loading: boolean; more: boolean; error?: string };
const UNKNOWN: Past = { points: [], from: null, loading: true, more: false };
const pasts = new Map<string, { n: number; now: Past; watching: Set<() => void> }>();
let questions = 0;
/** A start like `Date.now() - …` is another number at every drawing: within one minute it is the same question. */
const minute = (v: unknown) => (typeof v === "number" ? Math.round(v / 60_000) : v);
/** What things were over time. While a new question waits for its answer, the points of the one before stay. */
function useHistory(q: Question = {}): Past {
  const key = JSON.stringify([q.kind, q.id, minute(q.since), minute(q.until), q.step, q.fields]);
  const [, again] = React.useState(0);
  const before = React.useRef(UNKNOWN);
  React.useLayoutEffect(() => {
    const f = () => again((n) => n + 1);
    let one = pasts.get(key);
    if (!one) {
      pasts.set(key, (one = { n: ++questions, now: UNKNOWN, watching: new Set() }));
      send({ t: "past", n: one.n, q: JSON.parse(JSON.stringify(q)) });
    }
    const { n, watching } = one;
    watching.add(f);
    return () => {
      watching.delete(f);
      if (!watching.size) { pasts.delete(key); send({ t: "past", n }); }
    };
  }, [key]);
  const now = pasts.get(key)?.now ?? UNKNOWN;
  if (!now.loading) before.current = now;
  return now.loading && before.current !== UNKNOWN ? { ...before.current, loading: true } : now;
}
type Seen = { known: boolean; value?: unknown; at?: number; why?: string; less?: boolean };
const UNREAD: Seen = { known: false, why: LOOKING };
const river = new Map<string, { now: Seen; watching: Set<() => void> }>();
let asked = 0;
const follow = () => { asked ||= setTimeout(() => { asked = 0; send({ t: "river", names: [...river.keys()] }); }, 0) as unknown as number; };
/**
 * Live values by their names (docs/RIVER.md): `{ known, value, at, why }` for one, and an object of them for a list. When nobody can say how it is,
 * `known` is false, there is no value, and `at` is when it was last known. Void sees to that by itself.
 */
function useLive(names: string | string[]): Seen | Record<string, Seen> {
  const all = [names].flat().map(String), key = all.join("\n"), [, again] = React.useState(0);
  React.useLayoutEffect(() => {
    const f = () => again((n) => n + 1);
    for (const n of new Set(all)) { if (!river.has(n)) { river.set(n, { now: UNREAD, watching: new Set() }); follow(); } river.get(n)!.watching.add(f); }
    return () => { for (const n of new Set(all)) { const one = river.get(n); one?.watching.delete(f); if (one && !one.watching.size) { river.delete(n); follow(); } } };
  }, [key]);
  const now = (n: string) => river.get(n)?.now ?? UNREAD;
  return Array.isArray(names) ? Object.fromEntries(all.map((n) => [n, now(n)])) : now(all[0]!);
}
/** A text with `{name}` or `{name | part}` in it, each as it is now. */
function Words({ text }: { text: string }) {
  const s = String(text), now = useLive(namesIn(s)) as Record<string, Seen>;
  return React.createElement(React.Fragment, null, piecesOf(s).map((p) => (typeof p === "string" ? p : isPlain(p.name, now[p.name]!) ? `{${p.name}}` : now[p.name]!.known ? spoken(now[p.name]!, p.part) : unknownWords(now[p.name]!))));
}
const act = (name: string, args: Record<string, unknown> = {}) => send({ t: "act", name: String(name), args });
const Thing = ({ id, ...more }: { id: string }) => React.createElement("void-thing", { ...more, thing: id } as object);

/** What a thing without a face looks like: what is known about it, in words. */
function Plain() {
  const { me } = useThing();
  const h = React.createElement;
  const say = (v: unknown): string => (Array.isArray(v) ? v.map(say).join(", ") : v && typeof v === "object" ? Object.entries(v).map(([k, x]) => `${k} ${say(x)}`).join(", ") : String(v));
  const { title, ...rest } = me.data;
  const rows = Object.entries(rest).filter(([, v]) => v !== null && v !== "" && !(Array.isArray(v) && !v.length));
  return h("dl", { className: "plain" },
    h("dt", { className: "name" }, String(title ?? me.id)), h("dd", null, me.kind),
    rows.flatMap(([k, v]) => [h("dt", { key: k }, k.replace(/_/g, " ")), h("dd", { key: `${k}.` }, say(v).slice(0, 600))]));
}

class Whole extends React.Component<{ children?: unknown }> {
  componentDidCatch(e: unknown) { stop(e); }
  render() { return this.props.children as React.JSX.Element; }
}

let face: { default?: unknown } = {};
let drawn = false;
function draw() {
  if (drawn || !state) return;
  if (typeof face.default !== "function") return stop("A face needs `export default function Face()`.");
  drawn = true;
  try { React.render(React.createElement(Whole, null, React.createElement(face.default as () => React.JSX.Element, null)), root as unknown as Element); } catch (e) { return stop(e); }
  send({ t: "drawn" });
}

connect((ops) => send({ t: "ops", ops }));
hear("message", ({ data: m }: MessageEvent) => {
  if (m.t === "ping") send({ t: "pong", n: m.n });
  else if (m.t === "canvas") { try { canvas(m.id, m.canvas); flush(); } catch (e) { stop(e); } } // drawing is part of being drawn
  else if (m.t === "sight") { seen = m.seen === true; pump(); }
  else if (m.t === "state") {
    state = m.state;
    if (drawn) watching.forEach((f) => f()); else draw();
  } else if (m.t === "past") {
    for (const one of pasts.values()) if (one.n === m.n) {
      const { error, ...is } = one.now;
      one.now = { ...is, ...m.answer, loading: false };
      one.watching.forEach((f) => f());
    }
  } else if (m.t === "river") {
    for (const [n, now] of Object.entries(m.now as Record<string, Seen>)) { const one = river.get(n); if (one) { one.now = now; one.watching.forEach((f) => f()); } }
  } else if (m.t === "event") {
    happened(m.type, m.id, m.said);
    flush();
  }
});

/** For a drawing in an answer: the little it has to know, and words that the person says by pressing. */
const useView = () => { const { w = 0, day = true, still = false } = useThing().view; return { w, day, still }; };
const say = (text: unknown) => act("say", { text: String(text) });

const only: Record<string, unknown> = { react: { ...React, default: React }, void: { useThing, useHistory, useLive, Words, act, Thing, useView, say } };
(globalThis as Record<string, unknown>).__void = {
  /** The compiled face, or nothing for one that has none. bridge/face-compile.mjs writes what is called here. */
  run(code?: (from: (name: string) => unknown, face: object, h: unknown, F: unknown) => void) {
    try { if (code) code((name) => only[name], face, React.createElement, React.Fragment); else face.default = Plain; } catch (e) { return stop(e); }
    draw();
  },
};

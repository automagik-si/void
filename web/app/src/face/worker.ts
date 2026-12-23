/**
 * Where a face's code runs: a worker inside the thing's frame. Faces are written by agents and by strangers, so nothing
 * here is trusted by anybody outside, and nothing outside can be reached: no page, no network, no storage, no other
 * worker. What it returns goes to frame.ts as a list of changes, and that decides what is drawn. When it hangs, the
 * frame ends this worker and nothing else stops.
 */
import { connect, flush, happened, root } from "./dom"; // first: Preact looks for `document` when it loads
import * as React from "preact/compat";

type State = { me: Thing; world: Thing[]; live: unknown; view: Record<string, unknown> };
type Thing = { id: string; kind: string; version: number; data: Record<string, unknown>; status: string };

const send = postMessage.bind(globalThis) as (message: unknown) => void;
const hear = addEventListener.bind(globalThis);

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
  else if (m.t === "state") {
    state = m.state;
    if (drawn) watching.forEach((f) => f()); else draw();
  } else if (m.t === "event") {
    happened(m.type, m.id, m.said);
    flush();
  }
});

const only: Record<string, unknown> = { react: { ...React, default: React }, void: { useThing, act, Thing } };
(globalThis as Record<string, unknown>).__void = {
  /** The compiled face, or nothing for one that has none. bridge/face-compile.mjs writes what is called here. */
  run(code?: (from: (name: string) => unknown, face: object, h: unknown, F: unknown) => void) {
    try { if (code) code((name) => only[name], face, React.createElement, React.Fragment); else face.default = Plain; } catch (e) { return stop(e); }
    draw();
  },
};

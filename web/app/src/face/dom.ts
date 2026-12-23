/**
 * The few parts of a document Preact needs, for a worker that has none. Every change becomes one line for the frame
 * (frame.ts), which makes the real elements. Imported before Preact: it looks for `document` when it loads.
 */
export type Op = [string, ...unknown[]];

let ops: Op[] = [];
let ids = 0;
let post: ((ops: Op[]) => void) | null = null;
const soon = queueMicrotask;
const tell = (...op: Op) => { if (ops.push(op) === 1) soon(flush); };
export function flush() { const out = ops; ops = []; if (out.length && post) post(out); }
/** `null` lets nothing out any more: what is drawn stays as it is. */
export const connect = (to: typeof post) => { post = to; };

export const EVENTS = ("click dblclick input change submit keydown keyup focus blur focusin focusout paste drop dragover dragenter dragleave wheel scroll toggle contextmenu " +
  "pointerdown pointermove pointerup pointercancel pointerenter pointerleave pointerover pointerout mousedown mousemove mouseup mouseenter mouseleave mouseover mouseout " +
  "touchstart touchmove touchend animationend animationiteration transitionend ready").split(" ");
const STAYS = new Set(["focus", "blur", "pointerenter", "pointerleave", "mouseenter", "mouseleave", "scroll", "toggle", "ready"]);

type Listener = (this: Node, e: unknown) => void;
class Node {
  no = ids++; // not `id`: Preact would set that one for a face's own id="…"
  parentNode: Node | null = null;
  childNodes: Node[] = [];
  heard: Record<string, Set<Listener>> = {};
  kept: { value: unknown; checked: unknown } = { value: "", checked: false };
  drawing?: OffscreenCanvas; // of a <canvas>, once the frame has handed it over
  side: { width?: number; height?: number } = {}; // of a <canvas>, as last asked for
  style = styleOf(this.no);
  constructor(readonly nodeType: number, readonly localName: string, readonly namespaceURI: string, private words = "") {}
  get ownerDocument() { return doc; }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling(): Node | null { const all = this.parentNode?.childNodes; return all?.[all.indexOf(this) + 1] ?? null; }
  get data() { return this.words; }
  set data(text: string) { this.words = String(text); tell("d", this.no, this.words); }
  insertBefore(node: Node, before: Node | null) {
    const from = node.parentNode?.childNodes;
    from?.splice(from.indexOf(node), 1);
    node.parentNode = this;
    this.childNodes.splice(before ? this.childNodes.indexOf(before) : this.childNodes.length, 0, node);
    tell("i", this.no, node.no, before?.no ?? null);
    return node;
  }
  moveBefore(node: Node, before: Node | null) { this.insertBefore(node, before); }
  appendChild(node: Node) { return this.insertBefore(node, null); }
  removeChild(node: Node) { node.remove(); return node; }
  remove() {
    const all = this.parentNode?.childNodes;
    if (!all) return;
    all.splice(all.indexOf(this), 1);
    this.parentNode = null;
    empty(this);
    tell("r", this.no);
  }
  contains(node: Node | null): boolean { return !!node && (node === this || this.contains(node.parentNode)); }
  setAttribute(name: string, value: unknown) {
    if (name === "width" || name === "height") {
      this.side[name] = Number(value);
      if (this.drawing) this.drawing[name] = Number(value); // worker.ts holds it to what is allowed
    }
    tell("a", this.no, name, String(value));
  }
  getContext(type: string) { return this.drawing?.getContext(type as "2d") ?? null; }
  removeAttribute(name: string) { tell("a", this.no, name, null); }
  addEventListener(type: string, listener: Listener) {
    if (!this.heard[type]?.size) tell("e", this.no, type, true);
    (this.heard[type] ??= new Set()).add(listener);
  }
  removeEventListener(type: string, listener: Listener) {
    if (this.heard[type]?.delete(listener) && !this.heard[type].size) tell("e", this.no, type, false);
  }
  get value() { return this.kept.value; }
  set value(v) { this.kept.value = v; tell("p", this.no, "value", String(v ?? "")); }
  get checked() { return this.kept.checked; }
  set checked(v) { this.kept.checked = Boolean(v); tell("p", this.no, "checked", Boolean(v)); }
  focus() { tell("f", this.no, "focus"); }
  blur() { tell("f", this.no, "blur"); }
  select() { tell("f", this.no, "select"); }
  scrollIntoView() { tell("f", this.no, "scrollIntoView"); }
  setPointerCapture(pointer: number) { tell("f", this.no, "setPointerCapture", pointer); }
  releasePointerCapture(pointer: number) { tell("f", this.no, "releasePointerCapture", pointer); }
  animate(keyframes: unknown, options: unknown) { tell("m", this.no, keyframes, options); }
}
for (const type of EVENTS) (Node.prototype as unknown as Record<string, unknown>)[`on${type}`] = null; // so that Preact knows their names

function styleOf(id: number) {
  const set = (name: string, value: unknown) => { tell("s", id, name, String(value ?? "")); return true; };
  return new Proxy({} as Record<string, unknown>, { set: (_, name, value) => set(String(name), value), get: (_, name) => (name === "setProperty" ? set : "") });
}

export const doc = {
  createElementNS(ns: string, tag: string) { const n = new Node(1, tag, ns); tell("c", n.no, tag, ns.endsWith("svg")); return n; },
  createElement: (tag: string) => doc.createElementNS("http://www.w3.org/1999/xhtml", tag),
  createTextNode(text: string) { const n = new Node(3, "", "", String(text)); tell("t", n.no, n.data); return n; },
};
(globalThis as { document?: unknown }).document = doc;

/** Id 0 is the frame's own root. */
export const root = new Node(1, "div", "http://www.w3.org/1999/xhtml");

/** A canvas that is gone lets go of its pixels, whoever still holds it. */
function empty(node: Node) {
  if (node.drawing) node.drawing.width = node.drawing.height = 0;
  node.childNodes.forEach(empty);
}

/** The frame handed over the canvas of a <canvas>: the face hears `onReady`. */
export function canvas(id: number, drawing: OffscreenCanvas) {
  const node = find(id);
  if (!node) return;
  node.drawing = drawing;
  Object.assign(drawing, node.side); // what was asked while it was on its way
  happened("ready", id, {});
}

const find = (id: number, at = root): Node | null => { if (at.no === id) return at; for (const c of at.childNodes) { const n = find(id, c); if (n) return n; } return null; };

/** What the person did, told by the frame: it goes up through the elements as it would in a page. */
export function happened(type: string, id: number, said: Record<string, unknown>) {
  const target = find(id);
  if (!target) return;
  if ("value" in said) target.kept.value = said.value;
  if ("checked" in said) target.kept.checked = said.checked;
  let stopped = false;
  const e: Record<string, unknown> = { ...said, type, target, currentTarget: target, preventDefault() {}, stopPropagation() { stopped = true; }, persist() {} };
  e.nativeEvent = e;
  e.stopImmediatePropagation = e.stopPropagation;
  for (let at: Node | null = target; at && !stopped; at = STAYS.has(type) ? null : at.parentNode) {
    e.currentTarget = at;
    for (const listener of [...(at.heard[type] ?? [])]) listener.call(at, e);
  }
}

/**
 * The inside of a thing's frame. It is Void's own code, the same for every thing, in a document that belongs to nobody
 * (an opaque origin) and may load nothing. The face itself runs in a worker (worker.ts); this makes the elements it asks
 * for, from a list of what is allowed, and tells it what the person does. So a face never touches a page: it cannot make
 * a link, a frame or a connection, cannot pretend that somebody pressed something, and is ended when it hangs or floods.
 */
import type { Op } from "./dom";
declare const WORKER: string; // worker.ts, built into this file by build.mjs

const TAGS = new Set(("div span p h1 h2 h3 h4 h5 h6 b i em strong small s u sub sup mark code pre kbd samp var br hr wbr ul ol li dl dt dd table caption thead tbody tfoot tr td th colgroup col " +
  "figure figcaption blockquote q cite time abbr article section header footer main nav aside details summary form fieldset legend label button input textarea select option optgroup progress meter output img canvas " +
  "bdi bdo ruby rt rp address menu").split(" "));
const SVG_TAGS = new Set(("svg g path circle ellipse rect line polyline polygon text tspan textPath defs use symbol marker clipPath mask pattern linearGradient radialGradient stop title desc filter " +
  "feGaussianBlur feOffset feBlend feColorMatrix feComposite feFlood feMerge feMergeNode feTurbulence feDisplacementMap feMorphology feDropShadow foreignObject").split(" "));
const INPUTS = new Set("text search number range checkbox radio color date time month week datetime-local tel".split(" "));
const NEVER = /^(on.*|style|src|srcset|srcdoc|href|xlink:href|action|formaction|ping|background|poster|data|is|nonce|target|download|integrity|http-equiv|manifest|popover.*|command.*|form|autofocus|name)$/;
const PICTURE = /^data:image\/(png|jpeg|gif|webp|avif|svg\+xml)[;,]/i;
const CALLS = new Set(["focus", "blur", "select", "scrollIntoView", "setPointerCapture", "releasePointerCapture"]);
const HEARD = new Set(("click dblclick input change submit keydown keyup focus blur focusin focusout paste drop dragover dragenter dragleave wheel scroll toggle contextmenu " +
  "pointerdown pointermove pointerup pointercancel pointerenter pointerleave pointerover pointerout mousedown mousemove mouseup mouseenter mouseleave mouseover mouseout " +
  "touchstart touchmove touchend animationend animationiteration transitionend").split(" "));
/** What one face may ask for: elements at a time, characters it holds, and messages, changes and characters in one second. */
const MAX = { nodes: 6000, text: 6_000_000, words: 200_000, attribute: 2_000_000, messages: 150, changes: 60_000, characters: 6_000_000, height: 6000, things: 200, picture: 1_500_000, canvases: 4, side: 1200 };
const START_MS = 12_000, ANSWER_MS = 3000; // a busy computer takes long to start a worker, but one that runs answers
const GESTURE_MS = 1500;
const INTERACTIVE = "button, input, textarea, select, label, summary, [draggable], [data-hold]";

const above = window.parent;
/** The page this frame belongs to. Not the top window: on a visit that is the page of another space. The number in a frame's address says how many faces it stands in (`nested`). */
let page = above;
for (let n = Number(location.search.slice(1)); n > 0; n--) page = page.parent;
const toPage = (m: object) => page.postMessage(m, { targetOrigin: "*", includeUserActivation: true } as WindowPostMessageOptions);

const body = document.body;
let layer: HTMLElement = document.createElement("div"); // what is seen now
layer.className = "face";
const note = document.createElement("p");
note.className = "note";
note.hidden = true;
body.append(layer, note);

type Run = {
  face: string; trouble: string; worker: Worker; root: HTMLElement; drawn: boolean; dead: boolean;
  nodes: Map<number, Node>; ids: WeakMap<Node, number>;
  held: Map<number, Map<string, number>>; text: number; // how many characters each element holds, and all of them
  ears: WeakMap<Node, Set<string>>; types: Set<string>;
  styles: number; css: string; sheet: CSSStyleSheet;
  asked: number; sent: number; second: { at: number; messages: number; changes: number; characters: number };
  owes: number; // the ping after which the page hears that the latest state was drawn
  canvases: Set<HTMLCanvasElement>; seen: boolean;
  river: string[]; no: number; pasts: Set<number>; // its own number, and its open questions about the past
};
let runs = 0;
let shown: Run | null = null; // the one on the screen
let next: Run | null = null; // a newer one that has drawn nothing yet
let said: Record<string, unknown> | null = null; // the last state from the page
let w = 0;
let pressed = { at: -Infinity, how: "", left: 0 };
const things = new Map<string, { id: string; el: HTMLElement; frame?: HTMLIFrameElement }>(); // token -> a thing drawn inside this one
const places = new WeakSet<Node>(); // where such things stand

function tellNote(text: string) { note.textContent = text; note.hidden = !text; measure(); }

function end(run: Run | null) {
  if (!run) return;
  run.dead = true;
  run.worker.terminate(); // its drawing stops with it
  for (const c of run.canvases) { sight.unobserve(c); inSight.delete(c); }
  for (const n of run.pasts) toPage({ t: "past", n: `${run.no} ${n}` });
  if (run === next) next = null;
  if (run.river.length) tellRiver();
}
/** What this face follows, and only while somebody can see it. */
function tellRiver() { toPage({ t: "river", names: inView ? [...new Set([shown, next].flatMap((run) => (run && !run.dead ? run.river : [])))] : [] }); }
let inView = true;
new IntersectionObserver((all) => { const now = all.at(-1)!.isIntersecting; if (now !== inView) { inView = now; tellRiver(); } }).observe(document.documentElement);

/** It failed: what was drawn last stays, and the person and the page are told. */
function failed(run: Run, why: string) {
  if (run.dead) return;
  const before = run === next && shown;
  end(run);
  toPage({ t: "bad", face: run.face, why, kept: Boolean(shown) });
  if (shown) tellNote(before ? `Its new face does not work, so this is the one before. ${why}` : `Its face stopped. ${why}`); // else the page sends another one
}

function start(face: string, code: string, trouble: string) {
  end(next);
  const url = URL.createObjectURL(new Blob([WORKER, code ? `\n__void.run(function(__from,__face,__h,__F){${code}\n})` : "\n__void.run()"], { type: "text/javascript" }));
  const worker = new Worker(url);
  const root = document.createElement("div");
  root.className = "face";
  const run: Run = { worker, root, drawn: false, dead: false, face, trouble, nodes: new Map([[0, root]]), ids: new WeakMap([[root as Node, 0]]), held: new Map(), text: 0, ears: new WeakMap(), types: new Set(),
    styles: 0, css: "", sheet: new CSSStyleSheet(), asked: 0, sent: 0, second: { at: 0, messages: 0, changes: 0, characters: 0 }, owes: 0, canvases: new Set(), seen: true, no: ++runs, river: [], pasts: new Set() };
  next = run;
  worker.onmessage = (e) => { if (!run.dead) try { heard(run, e.data); } catch (err) { failed(run, String((err as Error).message)); } };
  worker.onerror = (e) => { e.preventDefault(); if (!run.drawn) failed(run, e.message || "It cannot be read."); };
  worker.onmessageerror = () => failed(run, "It sent something that is not data.");
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  state(run);
}
/** Its thing as it is now, and how wide its place is. */
function state(run: Run) {
  if (!said || run.dead) return;
  run.worker.postMessage({ t: "state", state: { ...said, view: { ...(said.view as object), w } } });
  run.worker.postMessage({ t: "ping", n: (run.owes = ++run.sent) });
  ask(run);
}

/** Every worker has to answer in time. One that does not is in a loop. */
function ask(run: Run) {
  if (run.asked || run.dead) return;
  run.asked = ++run.sent;
  run.worker.postMessage({ t: "ping", n: run.asked });
  const n = run.asked;
  setTimeout(() => { if (run.asked === n) failed(run, "It did not answer any more, so it was stopped."); }, run.drawn ? ANSWER_MS : START_MS);
}
setInterval(() => { if (!document.hidden) for (const run of [shown, next]) if (run) ask(run); }, 5000);

function heard(run: Run, m: Record<string, unknown>) {
  const now = performance.now();
  if (now - run.second.at > 1000) run.second = { at: now, messages: 0, changes: 0, characters: 0 };
  if (++run.second.messages > MAX.messages) throw new Error("It sent more than can be drawn, so it was stopped.");
  if (!m || typeof m !== "object") return;
  if (m.t === "pong") {
    if (m.n === run.asked) run.asked = 0;
    if (m.n === run.owes && run === shown) good(run);
  }
  else if (m.t === "past" && isId(m.n)) { // a question about the past, or that nobody asks it any more
    const q = JSON.stringify(m.q ?? null);
    if (q.length > 4000) throw new Error("Its question about the past is too long.");
    if (m.q) run.pasts.add(m.n); else run.pasts.delete(m.n);
    toPage({ t: "past", n: `${run.no} ${m.n}`, q: JSON.parse(q) });
  }
  else if (m.t === "river" && Array.isArray(m.names)) { // the live names it follows now
    run.river = m.names.filter((n): n is string => typeof n === "string" && n.length <= 450).slice(0, 60);
    tellRiver();
  }
  else if (m.t === "bad") failed(run, String(m.why).slice(0, 500));
  else if (m.t === "ops" && Array.isArray(m.ops)) {
    if ((run.second.changes += m.ops.length) > MAX.changes) throw new Error("It draws too much at once.");
    for (const op of m.ops) if (Array.isArray(op)) apply(run, op as Op);
    if (run.styles) dress(run);
  } else if (m.t === "drawn" && run === next) {
    // Only a face that has drawn takes the place of the one before.
    const old = shown;
    shown = run;
    next = null;
    run.drawn = true;
    end(old);
    layer.replaceWith(run.root);
    document.adoptedStyleSheets = [run.sheet];
    layer = run.root;
    for (const [token, t] of things) if (!t.el.isConnected) { things.delete(token); toPage({ t: "gone", token }); }
    size.disconnect();
    size.observe(layer);
    tellNote(run.trouble);
    good(run);
  } else if (m.t === "act" && run === shown) {
    // The person's own doing, seen by this frame and not by the face: a press, a key, a drop.
    if (now - pressed.at > GESTURE_MS || pressed.left < 1) return;
    pressed.left--;
    const args = JSON.stringify(m.args ?? {});
    if (typeof m.name === "string" && m.name.length <= 64 && args.length <= MAX.attribute) toPage({ t: "act", name: m.name, args: JSON.parse(args), how: pressed.how });
  }
}

const good = (run: Run) => toPage({ t: "good", face: run.face, v: (said?.me as { version?: number } | undefined)?.version });

const isId = (v: unknown): v is number => Number.isInteger(v);
/** Every character is counted once where it is held, and again in the second it came. */
function count(run: Run, id: number, name: string, text: string, max = MAX.words) {
  const held = run.held.get(id) ?? new Map<string, number>();
  run.held.set(id, held);
  run.text += text.length - (held.get(name) ?? 0);
  held.set(name, text.length);
  if (text.length > max || run.text > MAX.text || (run.second.characters += text.length) > MAX.characters) throw new Error("It draws too much text.");
  return text;
}

/**
 * Styles may not ask for anything outside. The policy stops the request itself; this is so that nothing is even tried.
 * Read as the browser reads it, with escapes undone. A comment inside a name ends the name there too.
 */
function plainStyle(css: string) {
  const read = css.replace(/\\(?:([0-9a-f]{1,6})\s?|([^]))/gi, (_, hex, c) => (hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : c));
  if (/@import|@font-face|@namespace|(?:image-set|src|image|cross-fade|element|paint)\(/i.test(read) || /url\((?!\s*["']?\s*(?:#|data:image\/(?:png|jpeg|gif|webp|avif|svg\+xml)[;,]))/i.test(read)) {
    throw new Error("A style cannot load anything: url() takes only #id or data:image, and there is no @import, @font-face or image-set().");
  }
  return css;
}
/** All its <style> texts together are one sheet. A sheet made this way ignores @import, too. */
function dress(run: Run) {
  const css = [...run.root.querySelectorAll("void-style")].map((s) => s.textContent).join("\n");
  if (css === run.css) return;
  run.css = css;
  run.sheet.replaceSync(plainStyle(css));
}

function apply(run: Run, [op, id, a, b]: Op) {
  if (!isId(id)) return;
  if (op === "c" || op === "t") {
    if (run.nodes.size >= MAX.nodes) throw new Error("It draws too many elements.");
    const node = op === "t" ? document.createTextNode(count(run, id, "", String(a))) : make(run, String(a), b === true);
    run.nodes.set(id, node);
    run.ids.set(node, id);
    return;
  }
  const node = run.nodes.get(id);
  if (!node) return;
  const el = node as HTMLElement;
  if (op === "i") {
    const child = isId(a) ? run.nodes.get(a) : null, before = isId(b) ? run.nodes.get(b) ?? null : null;
    if (!child || child === run.root || places.has(node) || !(node instanceof Element)) return;
    const move = (node as unknown as { moveBefore?: typeof node.insertBefore }).moveBefore;
    if (move && child.isConnected && node.isConnected) move.call(node, child, before); else node.insertBefore(child, before); // a moved frame does not start again
    if (child instanceof HTMLCanvasElement) hand(run, a as number, child);
  } else if (op === "r") {
    if (node === run.root) return;
    (node as ChildNode).remove();
    forget(run, node);
  } else if (op === "d") {
    if (node instanceof Text) node.data = count(run, id, "", String(a));
  } else if (!(node instanceof HTMLElement || node instanceof SVGElement)) return;
  else if (op === "a") attribute(run, id, el, String(a), b === null ? null : String(b));
  else if (op === "p") {
    if (a === "checked" && node instanceof HTMLInputElement) node.checked = b === true;
    else if (a === "value" && "value" in node && !(node instanceof HTMLButtonElement)) { const v = count(run, id, "value", String(b)); if ((node as HTMLInputElement).value !== v) (node as HTMLInputElement).value = v; }
  } else if (op === "s") {
    const name = String(a), value = plainStyle(count(run, id, `style ${name}`, String(b)));
    if (name === "cssText") el.style.cssText = value;
    else if (name.includes("-")) el.style.setProperty(name, value);
    else if (name in el.style) (el.style as unknown as Record<string, string>)[name] = value;
  } else if (op === "e") {
    const type = String(a);
    if (!HEARD.has(type)) return;
    const ears = run.ears.get(node) ?? new Set();
    run.ears.set(node, ears);
    if (b === true) ears.add(type); else ears.delete(type);
    if (!run.types.has(type)) { run.types.add(type); run.root.addEventListener(type, (e) => happened(run, e), { capture: true, passive: type !== "drop" && type !== "dragover" }); }
  } else if (op === "f") {
    if (CALLS.has(String(a))) try { (el as unknown as Record<string, (x?: unknown) => void>)[String(a)]!(a === "scrollIntoView" ? { block: "nearest" } : b); } catch { /* it is not there any more */ }
  } else if (op === "m") {
    plainStyle(JSON.stringify(a) ?? "");
    try { el.animate(a as Keyframe[], (typeof b === "object" && b ? b : Number(b) || 0) as KeyframeAnimationOptions); } catch { /* not a movement */ }
  }
}

function make(run: Run, tag: string, svg: boolean): Element {
  if (tag === "style") { run.styles++; return document.createElement("void-style"); } // see dress()
  if (svg) return document.createElementNS("http://www.w3.org/2000/svg", SVG_TAGS.has(tag) ? tag : "g");
  const name = tag.toLowerCase();
  if (name === "void-thing") {
    const el = document.createElement("div"); // see nest()
    places.add(el);
    return el;
  }
  const el = document.createElement(TAGS.has(name) ? name : "div");
  if (el instanceof HTMLButtonElement) el.type = "button";
  if (el instanceof HTMLCanvasElement) {
    if (run.canvases.size >= MAX.canvases) throw new Error(`It has too many canvases: at most ${MAX.canvases}.`);
    run.canvases.add(el);
  }
  return el;
}

function attribute(run: Run, id: number, el: HTMLElement, name: string, value: string | null) {
  const low = name.toLowerCase();
  if (!/^[a-z_][\w:.-]{0,60}$/i.test(name)) return;
  if (places.has(el)) {
    if (low === "thing" && value !== null) nest(el, value.slice(0, 200));
    else if (low === "class") el.className = value ?? "";
    return;
  }
  if (value !== null) count(run, id, low, value, MAX.attribute);
  // A canvas that was handed to the worker takes its size from there.
  if (el instanceof HTMLCanvasElement && (low === "width" || low === "height")) { if (!handed.has(el)) el[low] = Math.max(0, Math.min(MAX.side, Number(value) || 0)); return; }
  if (low === "style") el.style.cssText = plainStyle(value ?? "");
  else if (el instanceof SVGElement) {
    if (low === "href" || low === "xlink:href") { if (value === null || /^#[\w-]+$/.test(value)) set(el, "href", value); }
    else if (!NEVER.test(low)) set(el, name, value && plainStyle(value));
  } else if (low === "src") { if (el instanceof HTMLImageElement) set(el, "src", value !== null && PICTURE.test(value) ? value : null); }
  else if (low === "type") {
    if (el instanceof HTMLInputElement) el.type = INPUTS.has(String(value)) ? value! : "text";
    else if (el instanceof HTMLButtonElement) el.type = value === "submit" ? "submit" : "button";
  } else if (low === "name" ? el instanceof HTMLInputElement : !NEVER.test(low)) set(el, low === "htmlfor" ? "for" : name, value); // a name groups choices
}
const set = (el: Element, name: string, value: string | null) => { if (value === null) el.removeAttribute(name); else el.setAttribute(name, value); };

function forget(run: Run, node: Node) {
  for (const n of [node, ...(node instanceof Element ? all(node) : [])]) {
    const id = run.ids.get(n);
    if (id !== undefined) {
      run.nodes.delete(id);
      for (const n of run.held.get(id)?.values() ?? []) run.text -= n;
      run.held.delete(id);
    }
    if (n instanceof HTMLCanvasElement) { run.canvases.delete(n); sight.unobserve(n); inSight.delete(n); }
    if (places.has(n)) for (const [token, t] of things) if (t.el === n) { things.delete(token); toPage({ t: "gone", token }); }
  }
}
function* all(node: Node): Generator<Node> { for (const c of node.childNodes) { yield c; yield* all(c); } }

// ---- Drawing in two dimensions ----
const handed = new WeakSet<HTMLCanvasElement>(), inSight = new Set<Element>();
/** The worker draws on it, this shows it. */
function hand(run: Run, id: number, canvas: HTMLCanvasElement) {
  if (handed.has(canvas)) return;
  handed.add(canvas);
  const off = canvas.transferControlToOffscreen();
  run.seen = false; // until it is found on the screen
  run.worker.postMessage({ t: "sight", seen: false });
  run.worker.postMessage({ t: "canvas", id, canvas: off }, [off]);
  sight.observe(canvas);
}
/** A face whose canvases nobody sees stands still (worker.ts). */
function look() {
  for (const run of [shown, next]) {
    if (!run?.canvases.size || run.dead) continue;
    const seen = !document.hidden && [...run.canvases].some((c) => inSight.has(c));
    if (seen !== run.seen) run.worker.postMessage({ t: "sight", seen: (run.seen = seen) });
  }
}
const sight = new IntersectionObserver((all) => { for (const e of all) if (e.isIntersecting) inSight.add(e.target); else inSight.delete(e.target); look(); });
document.addEventListener("visibilitychange", look);

/** Another thing stands here: a frame like this one, inside this one, once the page has said that it may. */
function nest(el: HTMLElement, id: string) {
  for (const [token, t] of things) if (t.el === el) { if (t.id === id) return; things.delete(token); toPage({ t: "gone", token }); }
  if (things.size >= MAX.things) return;
  const token = crypto.randomUUID();
  things.set(token, { id, el });
  el.replaceChildren();
  toPage({ t: "nest", token, id });
}
function nested(token: string, why?: string) {
  const t = things.get(token);
  if (!t || t.frame) return;
  if (why) { t.el.textContent = why; return; }
  const frame = (t.frame = document.createElement("iframe"));
  frame.setAttribute("sandbox", "allow-scripts");
  frame.className = "void-thing";
  frame.name = token;
  frame.src = `${location.pathname}?${Number(location.search.slice(1)) + 1}`; // a browser leaves a frame empty when two around it have the same address
  t.el.replaceChildren(frame);
}

// ---- What the person does ----
const GESTURES = new Set(["click", "submit", "drop", "paste", "change", "pointerup"]);
const isGesture = (e: Event) => GESTURES.has(e.type) || (e.type === "keydown" && ((e as KeyboardEvent).key === "Enter" || (e as KeyboardEvent).key === " "));

let moved: { run: Run; e: Event } | null = null;
function happened(run: Run, e: Event) {
  if (!e.isTrusted || run !== shown) return; // nobody but the person
  if (e.type === "submit" || e.type === "drop" || e.type === "dragover") e.preventDefault();
  if (/move$/.test(e.type)) { // once per picture is enough
    if (!moved) requestAnimationFrame(() => { const m = moved!; moved = null; pass(m.run, m.e); });
    moved = { run, e };
  } else pass(run, e);
}
function pass(run: Run, e: Event) {
  let hears = false;
  for (let n = e.target as Node | null; n && !hears; n = n === run.root ? null : n.parentNode) hears = run.ears.get(n)?.has(e.type) ?? false;
  const id = run.ids.get(e.target as Node);
  if (!hears || id === undefined || run !== shown) return;
  if (isGesture(e)) pressed = { at: performance.now(), how: e.type, left: 3 };
  const t = e.target as HTMLInputElement, x = e as unknown as Record<string, unknown>;
  const more: Record<string, unknown> = {};
  for (const key of ["key", "code", "ctrlKey", "shiftKey", "altKey", "metaKey", "clientX", "clientY", "offsetX", "offsetY", "button", "buttons", "pointerId", "pointerType", "pressure", "deltaX", "deltaY", "animationName", "propertyName", "detail", "isComposing"]) if (["string", "number", "boolean"].includes(typeof x[key])) more[key] = x[key];
  if ("value" in t && typeof t.value === "string") more.value = t.value;
  if (typeof t.checked === "boolean") more.checked = t.checked;
  const given = (e as ClipboardEvent).clipboardData ?? (e as DragEvent).dataTransfer;
  const say = () => { run.worker.postMessage({ t: "event", type: e.type, id, said: more }); ask(run); };
  if (!given || (e.type !== "drop" && e.type !== "paste")) return say();
  const text = (given.getData("text/uri-list") || given.getData("text/plain")).slice(0, MAX.words);
  const files = [...given.files].filter((f) => PICTURE.test(`data:${f.type};`) && f.size <= MAX.picture).slice(0, 8);
  void Promise.all(files.map((f) => new Promise<string>((done) => { const r = new FileReader(); r.onload = () => done(String(r.result)); r.onerror = () => done(""); r.readAsDataURL(f); }))).then((images) => {
    more.data = { text, images: images.filter(Boolean) };
    say();
  });
}
document.addEventListener("keydown", (e) => {
  const t = e.target;
  if (e.key === "Enter" && !e.shiftKey && !e.isComposing && t instanceof HTMLTextAreaElement && t.enterKeyHint === "send") e.preventDefault();
}, true);
document.addEventListener("dragstart", (e) => { if (!(e.target as Element).closest?.("[draggable]")) e.preventDefault(); }); // it would take the pointer away from the canvas
for (const type of ["submit", "dragover", "drop"]) document.addEventListener(type, (e) => e.preventDefault());

// ---- The canvas goes on under the pointer: what is no use to the face moves the canvas ----
const canScroll = (from: Node | null, dx: number, dy: number) => {
  for (let n = from as Element | null; n && n !== body; n = n.parentElement) {
    if (!(n instanceof HTMLElement)) continue;
    const s = getComputedStyle(n);
    if (dy && /auto|scroll/.test(s.overflowY) && n.scrollHeight > n.clientHeight + 1 && (dy < 0 ? n.scrollTop > 0 : n.scrollTop + n.clientHeight < n.scrollHeight - 1)) return true;
    if (dx && /auto|scroll/.test(s.overflowX) && n.scrollWidth > n.clientWidth + 1 && (dx < 0 ? n.scrollLeft > 0 : n.scrollLeft + n.clientWidth < n.scrollWidth - 1)) return true;
  }
  return false;
};
const up = (m: object) => above.postMessage({ t: "canvas", ...m }, "*");
document.addEventListener("wheel", (e) => {
  if (!e.ctrlKey && canScroll(e.target as Node, e.deltaX, e.deltaY)) return;
  e.preventDefault();
  up({ how: "wheel", x: e.clientX, y: e.clientY, dx: e.deltaX, dy: e.deltaY, mode: e.deltaMode, ctrl: e.ctrlKey });
}, { passive: false });
document.addEventListener("pointerdown", (e) => {
  if (e.button > 0 || (e.target as Element).closest?.(INTERACTIVE) || heldBy(e.target as Node)) return;
  if (getComputedStyle(e.target as Element).userSelect !== "none") return; // its text is being selected
  up({ how: "down", x: e.clientX, y: e.clientY, sx: e.screenX, sy: e.screenY, pointer: e.pointerId });
  const move = (m: PointerEvent) => { if (m.pointerId === e.pointerId) up({ how: "move", sx: m.screenX, sy: m.screenY, pointer: m.pointerId }); };
  const done = (m: PointerEvent) => { if (m.pointerId !== e.pointerId) return; up({ how: "up", pointer: m.pointerId }); removeEventListener("pointermove", move); removeEventListener("pointerup", done); removeEventListener("pointercancel", done); };
  addEventListener("pointermove", move);
  addEventListener("pointerup", done);
  addEventListener("pointercancel", done);
});
/** The face itself does something with a pointer that goes down here. */
const heldBy = (from: Node | null) => { for (let n = from; n && n !== layer; n = n.parentNode) if (shown?.ears.get(n)?.has("pointerdown")) return true; return false; };

// ---- Size ----
let h = -1;
function measure() {
  const now = Math.min(MAX.height, Math.ceil(layer.getBoundingClientRect().height + (note.hidden ? 0 : note.offsetHeight + 8)));
  if (now !== h) { h = now; above.postMessage({ t: "size", h }, "*"); if (above !== page) toPage({ t: "size", h }); }
}
const size = new ResizeObserver(measure);
size.observe(layer);
new ResizeObserver(() => {
  if (innerWidth === w) return;
  w = innerWidth;
  for (const run of [shown, next]) if (run) state(run);
}).observe(document.documentElement);

// ---- Messages: from the page, and from the frames of the things in here ----
addEventListener("message", (e) => {
  const m = e.data;
  if (!m || typeof m !== "object") return;
  if (e.source === page && m.t === "show") {
    for (const [name, value] of Object.entries(m.vars ?? {})) document.documentElement.style.setProperty(name, String(value));
    said = m.state;
    document.body.classList.toggle("drawing", (said?.me as { kind?: string } | undefined)?.kind === "drawing");
    clearInterval(hello);
    const last = next ?? shown;
    if (typeof m.code === "string" && (m.face !== last?.face || last?.dead)) return start(String(m.face), m.code, String(m.trouble ?? ""));
    const now = next ?? shown;
    if (now && !now.dead && m.face === now.face) { now.trouble = String(m.trouble ?? ""); if (now === shown) tellNote(now.trouble); }
    for (const run of [shown, next]) if (run) state(run);
    return;
  }
  if (e.source === page && m.t === "past") {
    const [no, n] = String(m.n).split(" ").map(Number);
    for (const run of [shown, next]) if (run?.no === no && !run.dead) { run.worker.postMessage({ t: "past", n, answer: m.answer }); ask(run); }
    return;
  }
  if (e.source === page && m.t === "river" && m.now) {
    for (const run of [shown, next]) if (run && !run.dead && run.river.some((n) => Object.hasOwn(m.now, n))) { run.worker.postMessage({ t: "river", now: m.now }); ask(run); }
    return;
  }
  if (e.source === page && m.t === "ping") return toPage({ t: "pong" });
  if (e.source === page && m.t === "nested") return nested(String(m.token), m.why && String(m.why));
  if (e.source === page && m.t === "refused") {
    const before = note.hidden ? "" : note.textContent!;
    tellNote(String(m.why).slice(0, 500));
    setTimeout(() => { if (note.textContent === String(m.why).slice(0, 500)) tellNote(before); }, 6000);
    return;
  }
  const inner = [...things.values()].find((t) => t.frame?.contentWindow === e.source)?.frame;
  if (!inner) return;
  if (m.t === "size" && Number.isFinite(m.h)) inner.style.height = `${Math.min(MAX.height, Math.max(0, m.h))}px`;
  else if (m.t === "canvas") {
    const r = inner.getBoundingClientRect();
    up({ ...m, ...(Number.isFinite(m.x) && { x: r.left + (m.x * r.width) / (inner.offsetWidth || 1), y: r.top + (m.y * r.height) / (inner.offsetHeight || 1) }) });
  }
});

// A document that belongs to somebody could reach what is theirs: then nothing runs here.
let hello = 0;
if (self.origin === "null" && above !== window) {
  const token = window.name;
  const greet = () => toPage({ t: "hello", token });
  greet();
  hello = window.setInterval(greet, 400);
}

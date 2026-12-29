/**
 * The things the canvas draws, and the talk with the frames they are drawn in (face/frame.ts). A frame is known by its
 * window, never by what it says: a message counts only for the thing that window was given.
 */
import type { Agent } from "./crew";
import { isHere } from "./live-page";
import { cutSince, look as follow, seenNow } from "./river";

export type Face = { hash: string; by?: string } | null;
export type ThingData = { id: string; kind: string; version: number; status: string; owner: string | null; data: Record<string, unknown>; face: Face };
type Kind = { kind: string; label: string; actions: string[]; face: Face };
type Answer = { code?: string; error?: string };
type Drawn = {
  win: Window; el: HTMLIFrameElement | null; id: string; token: string; above: Drawn | null; depth: number;
  inside: Map<string, { id: string; ok: boolean }>; // token -> the thing its face puts there, and whether it may
  held: number; full: boolean; // of a whole card: how many things stand in it, and whether one was turned away
  open: boolean; told: string; face: string | null; // what it was given last
  bad: Map<string, string>; good: string; // faces that failed here and why, and the last one that worked
  said: string; // which face and version Void last heard of as drawn
  pasts: Map<string, Past>; // what it asked about the past
  river: Map<string, () => void>; // the live names it follows, and how to let go of each
  acts: number[]; at: number; asked: number; // when it was last given something, and pings it has not answered
};

/** `late`: something changed while its answer was on the way, or just after. */
type Past = { q: Record<string, unknown>; asking: boolean; late: boolean };

const FRAME = "/matrix/dist/face.html";
const TERMINAL = /^(?:[\w.-]+\/)?t(?=[a-z]*\d)[0-9a-z]+$/; // an `hc` address: t9w7, mac/t11s4
const MAX_PASTS = 8, PAST_MS = 3000; // questions about the past in one face, and the least time between two answers to one
const MAX_DEPTH = 3, MAX_INSIDE = 120; // things in one card, however they are nested
const things = new Map<string, ThingData>(), kinds = new Map<string, Kind>(), live = new Map<string, unknown>();
const frames = new Map<Window, Drawn>();
const codes = new Map<string, Promise<Answer>>();
const still = matchMedia("(prefers-reduced-motion: reduce)");
let ready = false;

/** Says whether there is a world to draw from, and wakes who waits for a thing that comes later. */
const watchers = new Set<() => void>();
export const watchThings = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
export const thingOf = (id: string) => things.get(id) ?? null;
export const liveOf = (id: string) => { const cut = cutSince(); return cut === null ? live.get(id) : { ...(live.get(id) as object), cut }; };
export const allThings = () => [...things.values()];
export const thingsKnown = () => ready;

// What Void tells while a list is on its way may be missing in that list: it is told again once the list is here.
let loading = 0, meanwhile: Told[] = [];
type Told = { changed: ThingData[]; removed: string[]; kinds?: Kind[]; live?: Record<string, unknown> };
async function load() {
  loading++;
  try {
    const d = await (await fetch("/api/things", { cache: "no-store" })).json();
    if (!d.ok) return;
    things.clear(); kinds.clear(); live.clear();
    for (const t of d.things as ThingData[]) things.set(t.id, t);
    for (const k of d.kinds as Kind[]) kinds.set(k.kind, k);
    for (const [id, now] of Object.entries(d.live ?? {})) live.set(id, now);
    meanwhile.forEach(hear);
    ready = true;
    changed();
    lookAgain(() => true);
  } catch { /* the next connection reads it */ } finally { if (!--loading) meanwhile = []; }
}
function hear(d: Told) {
  for (const t of d.changed) {
    // Written again: a face that failed with what was there before gets another try.
    if (things.get(t.id)?.version !== t.version) for (const f of frames.values()) if (f.id === t.id && f.bad.size) { f.bad.clear(); f.said = ""; f.told = ""; f.face = null; }
    things.set(t.id, t);
  }
  for (const id of d.removed) things.delete(id);
  for (const k of d.kinds ?? []) kinds.set(k.kind, k);
  for (const [id, now] of Object.entries(d.live ?? {})) if (now) live.set(id, now); else live.delete(id);
}
const changed = () => { watchers.forEach((f) => f()); frames.forEach((f) => { offerAll(f); void tell(f); }); };

/** Asks what things were, again when that changes. The face gets the answer as Void gives it: Void decides what it may see. */
async function lookBack(f: Drawn, n: string, p: Past) {
  if (p.asking) { p.late = true; return; }
  p.asking = true;
  p.late = false;
  const q = new URLSearchParams();
  for (const name of ["kind", "id", "since", "until", "step", "fields"]) if (p.q[name] != null) q.set(name, String(p.q[name]));
  q.set("from", f.id);
  let answer: object;
  try {
    const d = await (await fetch(`/api/things/history?${q}`, { cache: "no-store" })).json();
    answer = d.ok ? { points: d.points, from: d.from, more: d.more } : { error: d.message ?? "That cannot be answered." };
  } catch { answer = { error: "Void did not answer." }; }
  const still = () => frames.get(f.win) === f && f.pasts.get(n) === p;
  if (still()) f.win.postMessage({ t: "past", n, answer }, "*");
  setTimeout(() => { p.asking = false; if (p.late && still()) void lookBack(f, n, p); }, PAST_MS);
}
const lookAgain = (about: (q: Past["q"]) => boolean) => { for (const f of frames.values()) for (const [n, p] of f.pasts) if (about(p.q)) void lookBack(f, n, p); };

/** Somebody from another space looks at this page: Void does not ask what it drew. */
const visiting = () => window.VoidViewer?.()?.role === "visitor";
/** Whether who sits here may change what a face lets people change. */
const edits = () => { const me = window.VoidViewer?.(); return me?.role === "owner" || me?.role === "admin" || (me?.role === "visitor" && me.may === "edit"); };
async function post(action: string, body: object) {
  if (action === "said" && visiting()) return { ok: true };
  try { return (await (await fetch(`/api/things/${action}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json()) as { ok: boolean; message?: string }; } catch { return { ok: false, message: "Void did not answer. Try again." }; }
}
/** The proofs of a thing that are pages, those that answer now (bridge/proofs.mjs). */
export async function pagesThatAnswer(id: string): Promise<string[]> {
  try { return (await (await fetch(`/api/things/proof?id=${encodeURIComponent(id)}`)).json()).urls ?? []; } catch { return []; }
}
/** The page's own buttons on a card. A face can not do this: its words always come with the thing it draws (`act`, below). */
export const press = (id: string, name: string, args?: object) => post("act", { id, name, args });
function codeOf(hash: string) {
  let c = codes.get(hash);
  if (!c) {
    codes.set(hash, (c = fetch(`/api/things/face?hash=${hash}`).then((r) => r.json() as Promise<Answer>).catch(() => ({ error: "Void did not answer." }))));
    void c.then((a) => { if (a.error === "Void did not answer.") codes.delete(hash); });
  }
  return c;
}

/** The kinds a thing shows. A face that an agent made shows only its own thing. */
const showsOf = (t: ThingData) => (t.face?.by === "agent" || kinds.get(t.kind)?.face?.by === "agent" || !Array.isArray(t.data.shows) ? [] : t.data.shows.filter((k) => typeof k === "string")) as string[];

/** Its own face, the last one that worked, its kind's, or none (""): the first that compiles and did not fail here. */
async function choose(f: Drawn, t: ThingData) {
  const kinds_ = kinds.get(t.kind)?.face?.hash, wanted = t.face?.hash ?? kinds_;
  const trouble = (now: string) => (wanted && f.bad.has(wanted) ? `Its ${now && now === f.good ? "new face does not work, so this is the one before." : "face does not work."} ${f.bad.get(wanted)}` : "");
  for (const face of [wanted, f.good, kinds_]) {
    if (!face || f.bad.has(face)) continue;
    const { code, error } = await codeOf(face);
    if (code) return { face, code, trouble: trouble(face) };
    failed(f, face, error ?? "");
  }
  return { face: "", code: "", trouble: trouble("") };
}
function failed(f: Drawn, face: string, why: string) {
  if (f.bad.has(face)) return;
  f.bad.set(face, why);
  void post("said", { id: f.id, face, why });
}

const css = (el: Element, name: string, or: string) => getComputedStyle(el).getPropertyValue(name).trim() || or;
export function look(light: unknown) {
  const page = document.documentElement;
  return {
    "--ink": css(page, "--space-ink", "#1b1a22"), "--muted": css(page, "--space-muted", "#777"), "--paper": css(page, "--vc-panel", "#fff"), "--edge": css(page, "--vc-line", "#ddd"),
    "--light": /^#[0-9a-f]{3,8}$/i.test(String(light)) ? String(light) : "#8a8f9e",
    "--sans": '"DM Sans", system-ui, sans-serif', "--mono": 'ui-monospace, "IBM Plex Mono", monospace',
  };
}

/** Who works on a thing: the names its `agent` gives, one or a list, each a text or { id, as }, and what is known of each now. */
export type Worker = { name: string; as?: string; now?: Known };
/** What the crew knows of an agent. `now` is one sentence of its own on what it does. Of a terminal only id, title and state are known. */
type Known = Agent & { terminal?: boolean; stands?: "blocked" | "error" | "listens" | "background" | "unsaid"; recent?: { at: string; kind: string; what: string }[]; cost_usd?: number | null };
export function workersOf(t: ThingData, crew: Agent[] = []): Worker[] {
  const now: Known[] = [...((live.get(t.id) as { agents?: Known[] } | undefined)?.agents ?? []), ...crew];
  return [t.data.agent].flat().flatMap((n) => {
    const { id: name, as } = (typeof n === "string" ? { id: n } : n ?? {}) as { id?: unknown; as?: unknown };
    return typeof name === "string" && name ? [{ name, ...(typeof as === "string" && as && { as }), now: now.find((a) => a.id === name || a.title === name) }] : [];
  });
}
/** Where the page they make opens in a tab of its own (bridge/previews.mjs): while it answers, and only on the computer it is on. */
export function previewOf(id: string): string | null {
  const at = (live.get(id) as { preview?: unknown } | undefined)?.preview;
  return typeof at === "string" && /^http:\/\/[a-z0-9-]+\.localhost[:/]/.test(at) && isHere(location.hostname) ? at : null;
}
/** Whether things of its kind take an answer: then they are work, also while nobody is on it. */
export const isWork = (t: ThingData) => Boolean(kinds.get(t.kind)?.actions?.includes("answer"));
export const hasFace = (t: ThingData) => Boolean(t.face ?? kinds.get(t.kind)?.face);
/** A thing without a face was drawn by the page itself: whoever wrote it waits to hear so. */
export const drawnBare = (t: ThingData) => void post("said", { id: t.id, face: "", version: t.version });
/** This page, by the name its line to Void has (matrix.js). */
const page = () => sessionStorage.getItem("matrix_ui_client_id") ?? "";
/**
 * A card that stands here without its face, behind another one or finished: whoever wrote it need not wait for this page. Asked a moment
 * later, as the face may stand elsewhere on it, in a tab. Returns how to take that back.
 */
export function notShown(t: ThingData) {
  const later = setTimeout(() => { if (![...frames.values()].some((f) => f.id === t.id)) void post("said", { page: page(), unseen: true, id: t.id, version: t.version }); }, 0);
  return () => clearTimeout(later);
}
// In the background a phone soon stops altogether: it says so while it can, and again on each new line to Void, which may have started anew.
const saysWhere = () => void post("said", { page: page(), away: document.hidden });
addEventListener("visibilitychange", saysWhere);
addEventListener("void-sse-event", (e) => { if ((e as CustomEvent).detail?.type === "init") saysWhere(); });
export const isTerminal = (name: string) => TERMINAL.test(name);
/** Opens an agent: the crew's large panel, or the Workbench for a terminal, which only the owner can attach. */
export function lookAt(name: string) {
  if (isTerminal(name)) window.VoidWorkbench?.openTab(name);
  else dispatchEvent(new CustomEvent("void-look", { detail: { agent: name } }));
}
/** What it does, as it does it: its terminal, in the chat's place. One of another computer, or without a chat, opens as ever. */
export function showWork(card: { id: string; title: string }, name: string) {
  if (name.includes("/") || !window.VoidChatState || window.VoidChatState.guest) lookAt(name);
  else window.VoidUnit?.watch(card, name);
}

const plain = ({ id, kind, version, status, data }: ThingData) => ({ id, kind, version, status, data });

/** Gives a frame its thing as it is now, once per change. */
async function tell(f: Drawn) {
  const t = things.get(f.id);
  if (!t) return;
  const { face, code, trouble } = await choose(f, t);
  if (frames.get(f.win) !== f || things.get(f.id) !== t) return; // it changed while the face was fetched: that has its own turn
  const shows = showsOf(t);
  const world = shows.length ? [...things.values()].filter((o) => o !== t && shows.includes(o.kind)) : [];
  const now = shows.length ? Object.fromEntries([t, ...world].map((o) => [o.id, liveOf(o.id)]).filter(([, its]) => its)) : liveOf(t.id) ?? {};
  const message = {
    t: "show", trouble, vars: look((live.get(t.id) as { color?: unknown } | undefined)?.color ?? t.data.color),
    state: { me: plain(t), world: world.map(plain), live: now, view: { day: document.documentElement.dataset.theme === "day", still: still.matches, open: f.open, edits: edits() } },
  };
  const told = face + JSON.stringify(message);
  if (told === f.told) return;
  f.told = told;
  f.win.postMessage({ ...message, face, ...(face !== f.face && { code }) }, "*"); // its document belongs to nobody, so there is no origin to name
  f.face = face;
  f.at = performance.now();
}

/** Whether a face may show a thing inside: its own thing names that kind, nothing stands inside itself, and there is an end. */
function may(above: Drawn, id: string) {
  const mine = things.get(above.id), t = things.get(id);
  if (!mine || !t || above.depth >= MAX_DEPTH || !showsOf(mine).includes(t.kind)) return false;
  for (let a: Drawn | null = above; a; a = a.above) if (a.id === id) return false;
  return true;
}
const cardOf = (f: Drawn) => { while (f.above) f = f.above; return f; };
/** Lets a face put a thing where it asked to. One that comes into the world later gets its place then. */
function offer(f: Drawn, token: string) {
  const place = f.inside.get(token), card = cardOf(f);
  if (!place || place.ok || !may(f, place.id)) return;
  const why = card.held >= MAX_INSIDE ? `Not shown: at most ${MAX_INSIDE} things fit in one card.` : "";
  if (why) card.full = true; else { place.ok = true; card.held++; }
  f.win.postMessage({ t: "nested", token, why }, "*");
}
const offerAll = (f: Drawn) => { for (const [token, place] of f.inside) if (!place.ok) offer(f, token); };

/** A frame said hello: it is one the page made, or one that a frame it knows was allowed to make. */
function greet(win: Window, token: string) {
  let f = frames.get(win);
  if (!f) {
    const above = frames.get(win.parent), place = above?.inside.get(token);
    if (!above || !place?.ok || !may(above, place.id)) return;
    f = frame(win, null, place.id, above, token);
  }
  for (const token of [...f.inside.keys()]) drop(f, token); // it starts again
  f.pasts.clear();
  for (const end of f.river.values()) end();
  f.river.clear();
  Object.assign(f, { told: "", face: null, asked: 0 });
  void tell(f);
}
function frame(win: Window, el: HTMLIFrameElement | null, id: string, above: Drawn | null, token = "") {
  const f: Drawn = { win, el, id, token, above, depth: above ? above.depth + 1 : 0, inside: new Map(), held: 0, full: false, open: false, told: "", face: null, bad: new Map(), good: "", said: "", pasts: new Map(), river: new Map(), acts: [], at: 0, asked: 0 };
  frames.set(win, f);
  return f;
}
function drop(f: Drawn, token?: string) {
  for (const [t, place] of [...f.inside]) if (token === undefined || t === token) {
    for (const g of [...frames.values()]) if (g.above === f && g.token === t) drop(g);
    if (place.ok) cardOf(f).held--;
    f.inside.delete(t);
  }
  if (token === undefined) { frames.delete(f.win); for (const end of f.river.values()) end(); f.river.clear(); }
}

/** The page's own frame for a thing. Returns how to take it away. */
export function mount(el: HTMLIFrameElement, id: string, onSize: (h: number) => void) {
  guard();
  let f: Drawn | null = null;
  const onLoad = () => { if (!f && el.contentWindow) f = frame(el.contentWindow, el, id, null); };
  onLoad();
  sizes.set(el, onSize);
  return () => { if (f) drop(f); sizes.delete(el); };
}
const sizes = new Map<HTMLIFrameElement, (h: number) => void>();

/** Even a frame that got out of its hands could go nowhere: this page may only frame Void's own files. */
export function guard() {
  if (document.querySelector('meta[data-by="things"]')) return;
  const meta = document.createElement("meta");
  meta.httpEquiv = "Content-Security-Policy";
  meta.content = `frame-src ${location.origin}${FRAME} ${location.origin}/visit/`; // and the edge around a visit (bridge/doors.mjs)
  meta.dataset.by = "things";
  document.head.append(meta);
}

addEventListener("message", (e: MessageEvent & { userActivation?: UserActivation }) => {
  const win = e.source as Window | null, m = e.data;
  if (!win || win === window || e.origin !== "null" || !m || typeof m !== "object") return;
  if (m.t === "hello") return greet(win, String(m.token));
  const f = frames.get(win);
  if (!f) return;
  f.asked = 0;
  if ((m.t === "good" || m.t === "bad") && f === trying) setTimeout(() => cleared(f), CLEARED_MS);
  if (m.t === "size") { if (f.el && Number.isFinite(m.h)) sizes.get(f.el)?.(Math.max(0, Math.min(6000, m.h))); }
  else if (m.t === "canvas") canvas(f, m);
  else if (m.t === "nest") { if (f.inside.size < 200 && typeof m.token === "string" && typeof m.id === "string" && !f.inside.has(m.token)) { f.inside.set(m.token, { id: m.id, ok: false }); offer(f, m.token); } }
  else if (m.t === "gone") {
    drop(f, String(m.token));
    const card = cardOf(f);
    if (card.full) { card.full = false; for (const g of [...frames.values()]) if (cardOf(g) === card) offerAll(g); } // there is room again
  }
  else if (m.t === "past" && typeof m.n === "string") {
    if (!m.q || typeof m.q !== "object") return void f.pasts.delete(m.n);
    if (f.pasts.size >= MAX_PASTS) return f.win.postMessage({ t: "past", n: m.n, answer: { error: `A face asks at most ${MAX_PASTS} questions about the past.` } }, "*");
    const p = { q: m.q, asking: false, late: false };
    f.pasts.set(m.n, p);
    void lookBack(f, m.n, p);
  }
  else if (m.t === "river" && Array.isArray(m.names)) flow(f, m.names);
  else if (m.t === "good" && typeof m.face === "string") {
    if (m.face) f.good = m.face;
    const drawn = `${m.face} ${m.v}`;
    if (f.said !== drawn) { f.said = drawn; void post("said", { id: f.id, face: m.face, version: m.v }); } // whoever wrote it waits for this
  }
  else if (m.t === "bad" && m.face) {
    failed(f, String(m.face), String(m.why).slice(0, 500));
    if (!m.kept) void tell(f); // it shows nothing yet; otherwise the last picture stays until something changes
  } else if (m.t === "act") void act(f, m, e.userActivation);
});

/** The live names a face follows, while it is in sight. Void decides which of them who looks at it may read. */
function flow(f: Drawn, wanted: unknown[]) {
  const names = new Set(wanted.filter((n): n is string => typeof n === "string" && n.length <= 450).slice(0, 60));
  const say = (n: string) => { if (frames.get(f.win) === f) f.win.postMessage({ t: "river", now: { [n]: seenNow(n) } }, "*"); };
  for (const [n, end] of f.river) if (!names.has(n)) { end(); f.river.delete(n); }
  for (const n of names) if (!f.river.has(n)) { f.river.set(n, follow(n, () => say(n))); say(n); }
}

async function act(f: Drawn, m: { name: string; args: Record<string, unknown>; how: string }, person?: UserActivation) {
  // The frame saw a press. The browser says so too, where it can; it does not count a drop.
  if (person && !person.isActive && m.how !== "drop") return;
  const now = Date.now();
  f.acts = f.acts.filter((at) => now - at < 1000);
  if (f.acts.push(now) > 5) return;
  const { id = f.id, ...args } = (m.args && typeof m.args === "object" ? m.args : {}) as Record<string, unknown>;
  if (m.name === "open" || m.name === "close") {
    for (const g of frames.values()) if ((g === f && id === f.id) || (g.above === f && g.id === id)) { g.open = m.name === "open"; void tell(g); }
    return;
  }
  if (m.name === "look") { // a face that an agent made opens only who works on its own thing
    const t = things.get(f.id);
    if (!t) return;
    const own = workersOf(t), asked = args.agent, mine = asked === undefined ? own[0] : own.find((w) => w.name === asked || w.now?.id === asked);
    const made = (t.face ?? kinds.get(t.kind)?.face)?.by === "agent";
    const agent = mine ? mine.now?.id ?? mine.name : made ? null : asked;
    if (typeof agent === "string") lookAt(agent);
    else f.win.postMessage({ t: "refused", why: "This card can open only the agents that work on it." }, "*");
    return;
  }
  const d = await post("act", { from: f.id, id, name: m.name, args });
  if (!d.ok && frames.get(f.win) === f) f.win.postMessage({ t: "refused", why: d.message ?? "That did not work." }, "*");
}

// ---- All frames share one process: a face that uses up the memory ends it, and the others have to come back ----
const TICK_MS = 2000, CLEARED_MS = 1500, TRIAL_MS = 20_000, RECENT_MS = 10_000;
let suspects: Drawn[] = [], trying: Drawn | null = null;
const again = (f: Drawn) => { f.face = null; f.asked = 0; if (f.el) f.el.src = FRAME; };
/** One suspect at a time: it is cleared a moment after its face has drawn. */
function tryNext() {
  const f = (trying = suspects.shift() ?? null);
  if (!f) return;
  again(f);
  setTimeout(() => cleared(f), TRIAL_MS);
}
const cleared = (f: Drawn) => { if (trying === f) tryNext(); };

function watch() {
  const roots = [...frames.values()].filter((f) => f.el);
  const lost = roots.filter((f) => f.asked >= (f.face === null ? 6 : 2) && !suspects.includes(f)); // one that is still loading has more time
  for (const f of roots) if (!lost.includes(f)) { f.asked++; f.win.postMessage({ t: "ping" }, "*"); }
  if (!lost.length) return;
  const now = performance.now();
  const recent = trying ? [trying].filter((f) => lost.includes(f)) : lost.filter((f) => f.face !== null && now - f.at < RECENT_MS);
  if (recent.length < 2) {
    // Found: only this one stays away, all others come back.
    if (recent[0]?.face) failed(recent[0], recent[0].face, "It used up the memory.");
    const back = new Set([...lost, ...suspects]);
    suspects = [];
    trying = null;
    back.forEach(again);
  } else {
    lost.forEach((f) => { if (!recent.includes(f)) again(f); }); // it was given nothing lately
    suspects = recent;
    tryNext();
  }
}
/** The frames are asked whether they are there: more often while one of them is under suspicion. */
const tick = () => setTimeout(() => { if (!document.hidden) watch(); tick(); }, trying ? TICK_MS / 3 : TICK_MS);
tick();

// ---- The pointer over a frame still moves the canvas ----
let held: { x: number; y: number; far: number } | null = null; // far: how much it has moved since it went down
function canvas(f: Drawn, m: Record<string, number> & { how: string; ctrl?: boolean }) {
  if (!f.el) return;
  const r = f.el.getBoundingClientRect(), z = r.width / (f.el.offsetWidth || 1);
  if (m.how === "wheel") {
    if (![m.x, m.y, m.dx, m.dy].every(Number.isFinite)) return;
    f.el.dispatchEvent(new WheelEvent("wheel", { bubbles: true, cancelable: true, clientX: r.left + m.x! * z, clientY: r.top + m.y! * z, deltaX: m.dx, deltaY: m.dy, deltaMode: m.mode, ctrlKey: Boolean(m.ctrl) }));
  } else if (m.how === "down") held = { x: m.sx!, y: m.sy!, far: 0 };
  else if (m.how === "up") {
    if (held && held.far <= 4) f.el.dispatchEvent(new MouseEvent("click", { bubbles: true })); // a press on the card, like anywhere else on it
    held = null;
  }
  else if (m.how === "move" && held && Number.isFinite(m.sx) && Number.isFinite(m.sy)) {
    window.VoidField?.pan(m.sx! - held.x, m.sy! - held.y);
    held = { x: m.sx!, y: m.sy!, far: held.far + Math.abs(m.sx! - held.x) + Math.abs(m.sy! - held.y) };
  }
}

addEventListener("void-sse-event", (e) => {
  const d = (e as CustomEvent).detail;
  if (d?.type === "init") return void load();
  if (d?.type !== "things") return;
  if (loading) meanwhile.push(d);
  if (!ready) return;
  hear(d);
  changed();
  lookAgain((q) => (d.changed as ThingData[]).some((t) => (q.id != null ? t.id === q.id : t.kind === q.kind)));
});
new MutationObserver(changed).observe(document.documentElement, { attributeFilter: ["data-theme"] });
still.addEventListener("change", changed);
addEventListener("void-line", changed); // the line is cut, or there again: how work stands is another now
void load();
export const FRAME_URL = FRAME;

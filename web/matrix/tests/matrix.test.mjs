import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const plain = value => JSON.parse(JSON.stringify(value));
const read = file => readFileSync(new URL("../" + file, import.meta.url), "utf8");
const html = read("index.html");
const actor = { id: "alex", kind: "agent", name: "Alex", hc_id: "t01" };
const viewer = { id: "ada", name: "Ada Lee", authenticated: true, role: "owner" };

function element() {
  const classes = new Set();
  return {
    value: "", textContent: "", children: [], dataset: {}, style: {}, handlers: {},
    classList: {
      add: c => classes.add(c), remove: c => classes.delete(c), contains: c => classes.has(c),
      toggle(c, on) { if (on) classes.add(c); else classes.delete(c); },
    },
    addEventListener(type, fn) { this.handlers[type] = fn; },
    dispatchEvent(event) { this.handlers[event.type]?.(event); },
    append(...nodes) { this.children.push(...nodes); },
    appendChild(node) { this.append(node); },
    prepend(node) { this.children.unshift(node); },
    replaceChildren(...nodes) { this.children = nodes; },
    querySelector(q) { return this.children.find(n => "." + n.className === q); },
    setAttribute(k, v) { this[k] = v; },
    removeAttribute(k) { delete this[k]; },
    focus() {}, before() {}, insertAdjacentHTML() {},
  };
}

function page(query = "") {
  const ids = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element()]));
  const get = id => ids.get(id);
  const storage = new Map();
  const events = [], requests = [], frames = [];
  let stream, loaded, reloads = 0, opened = 0, clock = 0;
  const later = [], each = [], on = {};
  const version = { version: "1", commit: "first" };
  const root = element();
  const env = {
    document: { body: element(), documentElement: root, getElementById: get, createElement: element, querySelector: () => null },
    location: { href: "https://example.org/matrix" + query, reload() { reloads++; } },
    history: { replaceState() {} },
    sessionStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    localStorage: { getItem: () => null, setItem() {} },
    EventSource: Object.assign(class { constructor() { stream = this; opened++; this.on = {}; } addEventListener(type, fn) { this.on[type] = fn; } close() { this.closed = true; } }, { CLOSED: 2 }),
    ResizeObserver: class { observe() {} },
    addEventListener(type, fn) { if (type === "DOMContentLoaded") loaded = fn; (on[type] ||= []).push(fn); }, dispatchEvent(e) { events.push(e); },
    requestAnimationFrame(fn) { frames.push(fn); },
    setInterval(fn, ms) { each.push([fn, ms]); }, setTimeout(fn, ms) { later.push([fn, ms]); }, clearTimeout() {}, Date: Object.assign(function () { return new Date(clock); }, { now: () => clock, parse: Date.parse }),
    matchMedia: () => ({ matches: false }),
    innerWidth: 1200, innerHeight: 800, performance, URL, URLSearchParams, Event, CustomEvent, AbortSignal,
    async fetch(url, options) {
      requests.push({ url, body: options && JSON.parse(options.body || "null") });
      if (url === "/health" && env.down) throw new Error("nobody listens");
      return { ok: true, status: 200, json: async () => url === "/api/version" ? version : {} };
    },
  };
  env.window = env;
  runInNewContext(read("matrix.js"), env);
  assert.equal(stream, undefined, "no news before every script can hear it");
  loaded();
  const emit = data => stream.onmessage({ data: JSON.stringify(data) });
  emit({ type: "init", actors: [actor], viewer });
  return { get, ids, emit, stream, events, requests, frames, root, version, reloads: () => reloads, env,
    later, async wait(ms = 400) { clock += ms; for (let i = 0; i < 20; i++) await null; for (const [fn] of later.splice(0).filter(([, after]) => after === 400)) fn(); for (let i = 0; i < 20; i++) await null; }, line: () => stream, opened: () => opened, after(ms) { clock += ms; for (const [fn, every] of each) if (every === 5000) fn(); }, tell(type) { for (const fn of on[type] || []) fn(); } };
}

test("the page hears of activity without a background renderer", () => {
  const { get, emit, events, requests, frames } = page();
  assert.equal(get("author-label").textContent, "Ada Lee");
  assert.equal(get("profile-details").children[1].textContent, "Owner");
  emit({ type: "activity", seats: [{ ...actor, activity: "blocked" }] });
  assert.equal(get("room-attention").textContent, "Alex · Needs your attention");
  emit({ type: "canvas", id: "card" });
  assert.equal(events.at(-1).detail.id, "card");
  assert.equal(frames.length, 0);
  assert.equal(requests.length, 0);
});

test("a seat of another terminal says nothing about this one", () => {
  const { get, emit } = page();
  emit({ type: "activity", seats: [{ id: "alex", hc_id: "old", activity: "blocked" }] });
  assert.equal(get("room-attention").textContent, "");
});

test("an agent's orders go to the one chat, and see only conversations with somebody", () => {
  const { emit, frames, requests, env } = page();
  const drafts = {};
  let aim = { to: "claude" };
  env.VoidUnit = { aim: () => aim, go: a => { aim = a; }, home: () => { aim = { to: "claude" }; }, draft: (a, words) => words === undefined ? drafts[a.id] ?? "" : drafts[a.id] = words };
  const order = (op, params) => { emit({ type: "ui_cmd", cmd_id: op, op, params }); frames.shift()(); return requests.at(-1).body; };
  assert.deepEqual(plain(order("set_draft", { actor_id: "alex", text: "Next" }).result), { room: "void", thread: "dm:ada:alex", draft: "Next", unsent: true, active_in_composer: false });
  assert.equal(order("read_draft", {}).ok, false, "what is half written to Claude is nobody's business");
  assert.equal(order("read_draft", { actor_id: "nobody" }).error, "unknown_actor:nobody");
  const open = order("open_dm", { actor_id: "alex" });
  assert.deepEqual(plain(open.result), { actor_id: "alex", thread: "dm:ada:alex", draft: "Next" });
  assert.deepEqual([open.ui_state.active_dm, open.ui_state.conv_slider], ["dm:ada:alex", true]);
  assert.equal(order("read_draft", {}).result.active_in_composer, true);
  assert.equal(order("read_draft", { thread: "dm:ada:alex" }).result.draft, "Next");
  assert.equal(order("close_dm", {}).ui_state.active_dm, null);
});

test("theme toggles and a new version waits for the current draft", async () => {
  const { get, ids, root, stream, events, version, reloads, wait } = page();
  get("btn-theme").handlers.click();
  assert.equal(get("btn-theme").textContent, "Day");
  get("btn-theme").handlers.click();
  assert.equal(root["data-theme"], "day");
  await stream.onopen();
  assert.deepEqual([events.at(-1).type, plain(events.at(-1).detail)], ["void-version", { version: "1", commit: "first", waits: false }]);
  ids.set("cs-input", { value: "Still writing" });
  version.commit = "second";
  await stream.onopen();
  assert.equal(reloads(), 0);
  assert.equal(events.at(-1).detail.waits, true, "the page can say that a new version waits");
  get("cs-input").value = "";
  await stream.onopen();
  await wait(1200);
  assert.equal(reloads(), 1);
});

test("the page leaves only for a server that stands: once, however often it is told to", async () => {
  const { emit, stream, env, reloads, events, wait } = page();
  await wait(5000);
  for (let i = 0; i < 3; i++) { emit({ type: "hmr", file: "a.js" }); await wait(300); }
  assert.equal(reloads(), 0, "its files still change");
  env.down = true;
  stream.onerror();
  for (let i = 0; i < 10; i++) await wait();
  assert.equal(reloads(), 0, "nobody listens");
  assert.equal(events.at(-1).type, "void-restarts", "and it says why it waits");
  env.down = false;
  await wait();
  assert.equal(reloads(), 0, "one answer is not enough");
  await wait();
  assert.equal(reloads(), 1);
  for (let i = 0; i < 5; i++) await wait();
  assert.equal(reloads(), 1);
});

test("who begins to write while the server restarts keeps the page, unless they asked for the new one", async () => {
  for (const pressed of [false, true]) {
    const { emit, ids, get, env, reloads, events, wait, version } = page();
    await wait(5000);
    env.down = true;
    emit({ type: "hmr", file: "a.js" });
    await wait(1300);
    ids.set("cs-input", { value: "Half a" });
    version.commit = "second";
    if (pressed) { emit({ type: "hmr", file: "a.js" }); get("hmr-badge").handlers.click(); }
    env.down = false;
    for (let i = 0; i < 6; i++) await wait();
    assert.equal(reloads(), pressed ? 1 : 0);
    if (!pressed) assert.equal(events.at(-1).type, "void-version", "the tag says what is so now");
  }
});

test("somebody else signed in: the page loads again", () => {
  const { emit, reloads } = page();
  emit({ type: "init", actors: [actor], viewer });
  assert.equal(reloads(), 0);
  emit({ type: "init", actors: [actor], viewer: { ...viewer, id: "ben" } });
  assert.equal(reloads(), 1);
});

test("a terminal opens and closes in its sheet", () => {
  const { get, env } = page();
  let socket;
  env.location.protocol = "https:";
  env.location.host = "example.org";
  env.Terminal = class {
    cols = 80;
    rows = 24;
    loadAddon() {} open() {} onData() {} onResize() {} focus() {} dispose() {}
  };
  env.FitAddon = { FitAddon: class { fit() {} } };
  env.WebSocket = class {
    constructor(url) { this.url = url; socket = this; }
    close() { this.closed = true; }
  };
  env.openHcTerminal("t01", "Alex");
  assert.equal(socket.url, "wss://example.org/ws/hc/t01?cols=80&rows=24");
  assert.equal(get("term-sheet").hidden, false);
  get("btn-term-close").handlers.click();
  assert.equal(socket.closed, true);
  assert.equal(get("term-sheet").hidden, true);
});

test("only the visible copilot picker schedules the onboarding renderer", () => {
  const { env } = page();
  const callbacks = new Map();
  let id = 0, draws = 0, receive;
  env.requestAnimationFrame = fn => { callbacks.set(++id, fn); return id; };
  env.cancelAnimationFrame = key => callbacks.delete(key);
  env.VoidFleet = { setHangar() {}, draw() { draws++; } };
  env.navigator = {};
  env.addEventListener = (type, fn) => { if (type === "void-sse-event") receive = fn; };
  Object.assign(env.document, {
    readyState: "loading", addEventListener() {}, querySelector: () => null,
    createElement: () => ({
      ...element(), querySelectorAll: () => [],
      querySelector: q => ["#cs-input", "#cs-form"].includes(q) ? element() : null,
    }),
  });
  runInNewContext(read("copilot.js"), env);
  const session = value => receive({ detail: { type: "copilot_state", session: value } });
  session(null);
  session(null);
  assert.equal(callbacks.size, 1);
  const frame = callbacks.get(id);
  callbacks.delete(id);
  frame(100);
  assert.equal(draws, 1);
  assert.equal(callbacks.size, 1);
  const next = id;
  session({ ...actor, status: "connected" });
  assert.equal(callbacks.has(next), false);
  assert.equal(env.document.body.classList.contains("hangar-open"), false);
});

test("a dead line is opened again, without loading the page", async () => {
  const { line, opened, later, after, tell, env, reloads } = page();
  // An answer that is no line: the browser gives up, the page does not.
  Object.assign(line(), { readyState: 2 }).onerror();
  assert.equal(later.at(-1)[1], 1000);
  later.pop()[0]();
  Object.assign(line(), { readyState: 2 }).onerror();
  assert.equal(later.at(-1)[1], 2000, "it waits longer each time");
  later.pop()[0]();
  assert.equal(opened(), 3);
  // The server beats each 15 seconds. Silence means that the line is dead.
  await line().onopen();
  after(100_000);
  assert.equal(opened(), 3, "a server without a beat says nothing");
  line().on.beat();
  after(30_000);
  assert.equal(opened(), 3);
  const old = line();
  after(15_000);
  assert.deepEqual([opened(), old.closed], [4, true]);
  // The phone wakes up.
  after(10_000);
  tell("visibilitychange");
  assert.equal(opened(), 4, "a short look elsewhere");
  env.document.hidden = true;
  after(25_000);
  env.document.hidden = false;
  tell("visibilitychange");
  assert.equal(opened(), 5);
  tell("online");
  assert.equal(opened(), 6);
  assert.equal(reloads(), 0);
});

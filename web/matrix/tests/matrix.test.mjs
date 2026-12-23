import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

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
    focus() {}, before() {},
  };
}

function page(query = "") {
  const ids = new Map([...html.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, element()]));
  const get = id => ids.get(id);
  const storage = new Map();
  const events = [], requests = [], frames = [];
  let stream, reloads = 0;
  const version = { version: "1", commit: "first" };
  const root = element();
  const env = {
    document: { body: element(), documentElement: root, getElementById: get, createElement: element },
    location: { href: "https://example.org/matrix" + query, reload() { reloads++; } },
    history: { replaceState() {} },
    sessionStorage: { getItem: k => storage.get(k), setItem: (k,v) => storage.set(k,v), removeItem: k => storage.delete(k) },
    localStorage: { getItem: () => null, setItem() {} },
    EventSource: class { constructor() { stream = this; } },
    ResizeObserver: class { observe() {} },
    addEventListener() {}, dispatchEvent(e) { events.push(e); },
    requestAnimationFrame(fn) { frames.push(fn); },
    setInterval() {}, setTimeout() {}, clearTimeout() {},
    matchMedia: () => ({ matches: false }),
    innerWidth: 1200, innerHeight: 800, performance, URL, URLSearchParams, Event, CustomEvent, AbortSignal,
    async fetch(url, options) {
      requests.push({ url, body: options && JSON.parse(options.body || "null") });
      return { ok: true, json: async () => url === "/api/version" ? version : {} };
    },
  };
  env.window = env;
  runInNewContext(read("matrix.js"), env);
  const emit = data => stream.onmessage({ data: JSON.stringify(data) });
  emit({ type: "init", actors: [actor], viewer });
  return { get, emit, stream, events, requests, frames, root, version, reloads: () => reloads, env };
}

test("a room receives live messages and activity without a background renderer", () => {
  const { get, emit, events, requests, frames } = page();
  assert.equal(get("author-label").textContent, "Ada Lee");
  assert.equal(get("profile-details").children[1].textContent, "Owner");
  emit({ type: "message", message: { id: "m1", sender_id: "alex", room: "void", thread: "room:void", text: "Hi" } });
  assert.equal(get("room-stream").textContent, "alex · Hi");
  emit({ type: "activity", seats: [{ ...actor, activity: "blocked" }] });
  assert.equal(get("room-attention").textContent, "Alex · Needs your attention");
  emit({ type: "canvas", id: "card" });
  assert.equal(events.at(-1).detail.id, "card");
  assert.equal(frames.length, 0);
  assert.equal(requests.length, 0);
});

test("a seat of another terminal says nothing about this one", () => {
  const { get, emit } = page("?dm=alex");
  emit({ type: "activity", seats: [{ id: "alex", hc_id: "t01", activity: "working" }] });
  assert.equal(get("conv-title").dataset.activity, "working");
  emit({ type: "activity", seats: [{ id: "alex", hc_id: "old", activity: "blocked" }] });
  assert.equal(get("conv-title").dataset.activity, "unknown");
  assert.equal(get("room-attention").textContent, "");
});

test("a DM link opens the right thread, keeps receipts and accepts unsent drafts", () => {
  const { get, emit, frames, requests } = page("?dm=alex");
  assert.equal(get("conv-popover").hidden, false);
  assert.equal(get("conv-title").textContent, "Alex");
  assert.match(requests[0].url, /thread=dm%3Aada%3Aalex/);
  emit({ type: "message", message: { id: "m2", room: "void", thread: "dm:ada:alex", sender_id: "ada", text: "Hi", delivery: "pending" } });
  emit({ type: "delivery", id: "m2", delivery: "delivered" });
  emit({ type: "delivery", id: "m2", delivery: "queued" });
  assert.equal(get("conv-feed").children[0].children.at(-1).dataset.delivery, "delivered");
  emit({ type: "ui_cmd", cmd_id: "draft", op: "set_draft", params: { text: "Next" } });
  frames.shift()();
  assert.equal(requests.at(-1).body.ui_state.active_dm, "dm:ada:alex");
  assert.equal(requests.at(-1).body.result.unsent, true);
  assert.equal(get("composer-input").value, "Next");
  get("target-chip").handlers.click();
  assert.equal(get("composer-input").value, "");
  assert.equal(requests.at(-1).url, "/api/matrix/unfocus");
});

test("theme toggles and a new version waits for the current draft", async () => {
  const { get, root, stream, version, reloads } = page();
  get("btn-theme").handlers.click();
  assert.equal(get("btn-theme").textContent, "Day");
  get("btn-theme").handlers.click();
  assert.equal(root["data-theme"], "day");
  await stream.onopen();
  assert.equal(get("void-version").textContent, "v1");
  get("composer-input").value = "Still writing";
  version.commit = "second";
  await stream.onopen();
  assert.equal(reloads(), 0);
  get("composer-input").value = "";
  await stream.onopen();
  assert.equal(reloads(), 1);
});

test("a local DM opens and closes its live terminal", () => {
  const { get, env } = page("?dm=alex");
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
  get("btn-expand-term").handlers.click();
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

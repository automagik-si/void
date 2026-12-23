import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url), "utf8");
const plain = (v) => JSON.parse(JSON.stringify(v));
const core = {};
for (const file of ["workbench.js", "command-palette.js"]) runInNewContext(read(file), {window: core});
const {EMPTY, running, plan, cut} = core.VoidWorkbenchCore;

const copilot = {name: "Ember", hc_id: "t01"};
const purposes = [
  {id: "p1", goal: "Fix the\n  footer", status: "working", hc_id: "t02"},
  {id: "p2", goal: "Old one", status: "done", hc_id: "t03"},
  {id: "p3", goal: "Not up yet", status: "starting", hc_id: null},
  {id: "p4", goal: "Pick a color", status: "waiting", hc_id: "t04"},
];
const three = [{id: "t01", title: "Ember"}, {id: "t02", title: "Fix the footer"}, {id: "t04", title: "Pick a color"}];

// ---- The stylesheets, as far as the chat's place goes ----
const rules = [];
for (const file of ["copilot.css", "workbench.css", "purposes.css", "cockpit.css"]) { // as index.html loads them
  const css = read(file).replace(/\/\*[\s\S]*?\*\//g, "");
  const parse = (text, max = Infinity) => {
    for (const [, head, body] of text.matchAll(/([^{}]+)\{((?:[^{}]|\{[^{}]*\})*)\}/g)) {
      const media = /@media\s*\(max-width:\s*(\d+)px\)\s*$/.exec(head.trim());
      if (media) parse(body, Number(media[1]));
      else if (!head.trim().startsWith("@")) for (const sel of head.split(",")) {
        const m = /^(?:body((?:\.[\w-]+|\[data-workbench="\w+"\])*) )?((?:#copilot-strip)+)( \.cs-sky-chat)?$/.exec(sel.trim());
        if (!m) continue;
        const needs = (m[1] || "").match(/\.[\w-]+|\[[^\]]+\]/g) || [];
        const props = Object.fromEntries(body.split(";").filter((d) => d.includes(":")).map((d) => [d.slice(0, d.indexOf(":")).trim(), d.slice(d.indexOf(":") + 1).trim()]));
        rules.push({needs, props, max, inner: Boolean(m[3]), weight: m[2].split("#").length * 1000 + needs.length * 10 + (m[3] ? 10 : 0) + (sel.trim().startsWith("body") ? 1 : 0), order: rules.length});
      }
    }
  };
  parse(css);
}
function styleOf(inner, view, classes, mode) {
  const on = (n) => (n[0] === "." ? classes.includes(n.slice(1)) : n === `[data-workbench="${mode}"]`);
  return Object.assign({}, ...rules.filter((r) => r.inner === inner && view.w <= r.max && r.needs.every(on))
    .sort((a, b) => a.weight - b.weight || a.order - b.order).map((r) => r.props));
}
function px(value, view, vars, whole) {
  let v = value;
  for (let i = 0; /var\(/.test(v); i++) {
    assert.ok(i < 20, value);
    v = v.replace(/var\((--[\w-]+)(?:,\s*([^()]*))?\)/, (_, name, other) => `(${vars[name] ?? other})`);
  }
  v = v.replace(/([\d.]+)(px|vw|vh|%)/g, (_, n, unit) => `(${n * {px: 1, vw: view.w / 100, vh: view.h / 100, "%": whole / 100}[unit]})`);
  assert.match(v, /^(?:[\d.\s()+*,-]|calc|min|max)+$/, value);
  return runInNewContext(v.replaceAll("calc", ""), {min: Math.min, max: Math.max});
}
/** Where the chat really is, with as many words in it as it lets in. */
function chatRect(view, classes, mode, vars = {}) {
  const own = styleOf(false, view, classes, mode), all = {...own, ...vars};
  const width = px(own.width, view, all, view.w), middle = px(own.left, view, all, view.w);
  const words = classes.includes("chat-open") ? px(styleOf(true, view, classes, mode)["max-height"], view, all, view.h) : 60;
  const height = own.height ? px(own.height, view, all, view.h) : words + 26 + 58;
  const bottom = view.h - px(own.bottom, view, all, view.h);
  return {left: middle - width / 2, right: middle + width / 2, top: bottom - height, bottom, width, height};
}
const apart = (a, b) => a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom;

const VIEWS = [{w: 1265, h: 800}, {w: 1265, h: 640}, {w: 1920, h: 1080}, {w: 900, h: 700}, {w: 780, h: 1000}, {w: 779, h: 1000}, {w: 390, h: 844}, {w: 360, h: 640}, {w: 844, h: 390}, {w: 667, h: 375}];
const CHATS = {"the chat": ["chat-open"], "the whole chat": ["chat-open", "chat-all"], "the copilot's terminal": ["chat-open", "chat-terminal"], "no chat yet": []};

test("the terminals are the copilot's and those of live purposes, named by their purpose", () => {
  assert.deepEqual(plain(running(copilot, purposes)), three);
  assert.deepEqual(plain(running(null, purposes.slice(1, 3))), []);
  assert.deepEqual(plain(running({name: "Ember", hc_id: null}, null)), []);
  assert.deepEqual(plain(running(copilot, purposes, new Set(["t01", "t04"]))), [three[1]], "one that closed is not offered");
});

test("the search offers the Workbench and only running terminals", () => {
  const opened = [];
  const items = core.VoidPaletteCore.terminalItems({running: () => running(copilot, purposes), openTab: (id) => opened.push(id), toggleWorkbench: () => opened.push("all")});
  assert.deepEqual(plain(items.map((i) => i.label)), ["▣ Workbench", ...three.map((t) => `>_ Terminal · ${t.title}`)]);
  items.forEach((i) => i.run());
  assert.deepEqual(opened, ["all", "t01", "t02", "t04"]);
  for (const file of ["workbench.js", "command-palette.js"]) assert.doesNotMatch(read(file), /engine-logs|antigravity|state\.actors[^;]*hc_id/i);
});

test("the panel covers neither the chat nor the copilot's terminal, and both stay usable", () => {
  for (const view of VIEWS) for (const [what, classes] of Object.entries(CHATS)) for (const dock of ["left", "right", "full"]) for (const width of [null, 50, 5000]) {
    const p = plan(view, {dock, width});
    const chat = chatRect(view, classes, p.mode, p.chat && {"--wb-chat-middle": `${p.chat.middle}px`, "--wb-chat-width": `${p.chat.width}px`});
    const r = cut(p.panel, [chat]), say = `${view.w}x${view.h} ${what} ${dock} ${width}: ${JSON.stringify({r, chat})}`;
    assert.ok(apart(r, chat), say);
    assert.ok(chat.left >= 0 && chat.right <= view.w && chat.width >= 300, say);
    assert.ok(r.left >= 0 && r.right <= view.w && r.top >= 72 && r.bottom <= view.h, say);
    if (p.mode === "side") assert.deepEqual(plain(r), plain(p.panel), `it moves over, nothing is cut: ${say}`);
    if (view.h >= 640) assert.ok(r.right - r.left >= 240 && r.bottom - r.top >= 180, say);
  }
});

test("whatever else is in the way is left free too", () => {
  const panel = {left: 0, top: 0, right: 100, bottom: 100};
  assert.deepEqual(plain(cut(panel, [{left: 200, top: 0, right: 300, bottom: 100}])), panel);
  for (const b of [{left: 60, top: 0, right: 100, bottom: 100}, {left: 10, top: 70, right: 90, bottom: 95}, {left: -5, top: -5, right: 105, bottom: 105}]) {
    const r = cut(panel, [b]);
    assert.ok(apart(r, b) || (r.right - r.left) * (r.bottom - r.top) === 0, JSON.stringify(r));
  }
});

// ---- The real script on a page just large enough for it ----
function page({view = {w: 1265, h: 800}, session = null, list = [], classes = ["chat-open", "chat-terminal"]} = {}) {
  const watchers = [], sockets = [], heard = {}, timers = [];
  class El {
    constructor(tag) {
      Object.assign(this, {tag, children: [], dataset: {}, hidden: false, className: "", textContent: "", attrs: {}});
      this.style = {vars: {}, setProperty(k, v) { this.vars[k] = v; }};
      const names = () => this.className.split(" ").filter(Boolean);
      this.classList = {
        contains: (n) => names().includes(n),
        toggle: (n, on = !names().includes(n)) => { this.className = [...names().filter((x) => x !== n), ...(on ? [n] : [])].join(" "); },
      };
    }
    append(...els) { for (const e of els) { e.parent = this; this.children.push(e); } }
    prepend(...els) { for (const e of els) { e.parent = this; this.children.unshift(e); } }
    replaceChildren(...els) { this.children = []; this.append(...els); }
    remove() { this.parent.children = this.parent.children.filter((e) => e !== this); }
    setAttribute(k, v) { this.attrs[k] = v; }
    addEventListener() {}
    get offsetHeight() { return this.hidden ? 0 : parseFloat(this.style.height); }
    get offsetParent() { return this; }
    all() { return [this, ...this.children.flatMap((c) => c.all())]; }
  }
  const body = new El("body"), actions = new El("div"), strip = new El("section"), sheet = new El("aside");
  body.className = classes.join(" ");
  strip.id = "copilot-strip";
  sheet.id = "term-sheet";
  sheet.hidden = true;
  body.append(actions, strip, sheet);
  strip.getBoundingClientRect = () => chatRect(view, body.className.split(" "), body.dataset.workbench, body.style.vars);
  const window = {innerWidth: view.w, innerHeight: view.h, VoidCopilot: {get: () => session}, addEventListener: (type, f) => (heard[type] ||= []).push(f)};
  const state = {openTermHcId: null};
  class Socket { constructor(url) { this.id = /\/ws\/hc\/([^?]+)/.exec(url)[1]; sockets.push(this); } send() {} close() { this.shut = true; } }
  class Observer { constructor(f) { this.f = f; } observe(el) { watchers.push([el, this.f]); } disconnect() {} }
  runInNewContext(read("workbench.js"), {
    window, state, WebSocket: Socket, ResizeObserver: Observer, MutationObserver: Observer, clearTimeout() {},
    document: {readyState: "complete", body, createElement: (t) => new El(t), querySelector: () => actions, getElementById: (id) => body.all().find((e) => e.id === id) || null},
    location: {protocol: "http:", host: "void.test"}, navigator: {}, setTimeout: (f) => timers.push(f),
    fetch: async () => ({json: async () => ({ok: true, purposes: list})}),
    Terminal: class { loadAddon() {} open() {} attachCustomKeyEventHandler() {} onData() {} dispose() {} focus() {} write() {} },
    FitAddon: {FitAddon: class { fit() {} }},
    closeHcTerminal() { sheet.hidden = true; state.openTermHcId = null; },
  });
  const root = body.all().find((e) => e.id === "void-workbench");
  const by = (name) => root.all().filter((e) => e.classList.contains(name));
  return {
    window, body, root, sheet, state, strip,
    settle: () => new Promise((r) => setTimeout(r)),
    tabs: () => by("wb-tab").map((t) => t.textContent),
    attached: () => sockets.filter((s) => !s.shut).map((s) => s.id),
    line: () => (by("wb-empty")[0].hidden ? null : by("wb-empty")[0].textContent),
    rect: () => { const [left, top, w, h] = ["left", "top", "width", "height"].map((k) => parseFloat(root.style[k])); return {left, top, right: left + w, bottom: top + h}; },
    tell: (detail) => heard["void-sse-event"].forEach((f) => f({detail})),
    changed: (el) => watchers.filter(([e]) => e === el).forEach(([, f]) => f()),
    run: () => timers.splice(0).forEach((f) => f()),
    sockets, list: (next) => { list = next; },
  };
}

test("with nothing running it opens nothing and says so in one line", async () => {
  const p = page({list: [purposes[1]]});
  await p.settle();
  p.window.VoidWorkbench.toggleWorkbench();
  await p.settle();
  assert.equal(p.root.hidden, false);
  assert.equal(p.line(), EMPTY);
  assert.deepEqual([p.tabs(), p.attached()], [[], []]);
});

test("its tabs follow what is running", async () => {
  const p = page({session: copilot, list: purposes});
  await p.settle();
  const wb = p.window.VoidWorkbench;
  wb.toggleWorkbench();
  await p.settle();
  assert.equal(p.line(), null);
  assert.deepEqual(p.tabs(), three.map((t) => t.title));
  assert.deepEqual(p.attached(), ["t01", "t02"], "only what is on screen is attached");
  wb.openTab("t04");
  assert.ok(p.attached().includes("t04"));
  wb.openTab("t99");
  assert.ok(!p.attached().includes("t99"), "one that is not running does not open");
  p.tell({type: "purposes", purposes: purposes.map((x) => ({...x, status: "done"}))});
  assert.deepEqual([p.tabs(), p.attached()], [["Ember"], ["t01"]]);
  wb.toggleWorkbench();
  assert.deepEqual([p.root.hidden, p.attached(), p.body.dataset.workbench], [true, [], undefined]);
});

test("a terminal that shuts each time it is opened is taken off", async () => {
  const p = page({session: copilot});
  await p.settle();
  p.window.VoidWorkbench.toggleWorkbench();
  for (let i = 0; i < 3; i++) {
    const s = p.sockets.at(-1);
    s.onopen();
    s.shut = true;
    s.onclose();
    p.run();
  }
  assert.deepEqual([p.tabs(), p.attached(), p.line()], [[], [], EMPTY]);
});

test("on the page it stays off the chat while that changes, and gives its place to a terminal opened from a card", async () => {
  for (const view of VIEWS) {
    const p = page({view, session: copilot, list: purposes});
    await p.settle();
    p.sheet.hidden = false;
    p.state.openTermHcId = "t04";
    p.window.VoidWorkbench.toggleWorkbench();
    assert.equal(p.sheet.hidden, true);
    assert.ok(p.attached().includes("t04"), "the terminal that was open goes on in the Workbench");
    for (const classes of Object.values(CHATS)) {
      p.body.className = classes.join(" ");
      p.changed(p.body);
      assert.ok(apart(p.rect(), p.strip.getBoundingClientRect()), `${view.w}x${view.h} ${classes}`);
    }
    p.sheet.hidden = false;
    p.changed(p.sheet);
    assert.equal(p.root.hidden, true);
  }
});

// The card of a purpose, drawn by the real purposes.js on a page made of plain objects.
import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {runInNewContext} from "node:vm";

class Node {
  constructor(tag) { Object.assign(this, {tag, children: [], parentElement: null, dataset: {}, attrs: {}, hidden: false, own: "", className: "", handlers: {}, writes: 0}); this.style = {setProperty: (k, v) => { this.style[k] = v; }, getPropertyValue: (k) => this.style[k] || ""}; }
  get classList() {
    const all = () => new Set(this.className.split(" ").filter(Boolean)), put = (s) => { this.className = [...s].join(" "); };
    return {add: (...c) => { const s = all(); c.forEach((x) => s.add(x)); put(s); }, remove: (...c) => { const s = all(); c.forEach((x) => s.delete(x)); put(s); }, contains: (c) => all().has(c), toggle: (c, on = !all().has(c)) => { const s = all(); on ? s.add(c) : s.delete(c); put(s); return on; }};
  }
  get textContent() { return this.own + this.children.map((c) => c.textContent).join(""); }
  set textContent(t) { this.children = []; this.own = String(t); this.writes++; }
  set innerHTML(_) { throw new Error("words from agents never go in as HTML"); }
  append(...nodes) { for (const n of nodes) { n.remove(); this.children.push(n); n.parentElement = this; } }
  prepend(...nodes) { this.append(...nodes); }
  replaceChildren(...nodes) { this.children = []; this.append(...nodes); }
  remove() { if (this.parentElement) this.parentElement.children = this.parentElement.children.filter((c) => c !== this); this.parentElement = null; }
  get firstChild() { return this.children[0]; }
  get lastChild() { return this.children.at(-1); }
  get lastElementChild() { return this.children.at(-1); }
  all() { return this.children.flatMap((c) => [c, ...c.all()]); }
  is(q) { return q.startsWith(".") ? this.classList.contains(q.slice(1)) : q === '[data-state="active"]' ? this.dataset.state === "active" : this.tag === q; }
  querySelector(q) { return this.all().find((c) => c.is(q)) || null; }
  closest(q) { for (let n = this; n; n = n.parentElement) if (q.split(", ").some((x) => n.is(x))) return n; return null; }
  contains(n) { return n === this || this.all().includes(n); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(type, handler) { this.handlers[type] = handler; }
  focus() {}
  before(n) { const list = this.parentElement.children; n.remove(); list.splice(list.indexOf(this), 0, n); n.parentElement = this.parentElement; }
  get offsetWidth() { return this.classList.contains("pu") ? 640 : 0; }
  get offsetHeight() { return this.classList.contains("pu") ? 440 : 0; }
  getClientRects() { return [1]; }
  /** Every thing has its own height on the page: enough to tell places apart. */
  getBoundingClientRect() { const top = (this.parentElement?.getBoundingClientRect().top || 0) + (this.parentElement ? this.parentElement.children.indexOf(this) * 30 : 0); return {left: 0, top, width: this.offsetWidth, height: 20, right: 0, bottom: top + 20}; }
}

function page({chat} = {}) {
  const listeners = {}, asked = [], drawn = [];
  const body = new Node("body"), root = new Node("html");
  const answers = {};
  const sized = [], painting = [];
  class Watch { constructor(tell) { this.tell = tell; } observe() { sized.push(this.tell); } disconnect() {} }
  const window = {VoidChatState: chat, VoidPreview: (el, text, options) => drawn.push({el, text, options})};
  const ctx = {
    window, console, setTimeout, clearTimeout, setInterval: () => 1, clearInterval() {}, URLSearchParams, FormData, performance,
    document: {readyState: "complete", hidden: false, body, documentElement: root, activeElement: null, createElement: (t) => new Node(t), getElementById: () => null, querySelector: () => null, addEventListener() {}},
    matchMedia: () => ({matches: false, addEventListener() {}}), ResizeObserver: Watch, MutationObserver: Watch, localStorage: {getItem: () => null, setItem() {}},
    addEventListener: (type, f) => { (listeners[type] ||= []).push(f); }, requestAnimationFrame: (f) => painting.push(f), cancelAnimationFrame() {}, innerWidth: 1200, innerHeight: 800,
    fetch: async (url) => { asked.push(url); return {json: async () => (url.startsWith("/api/purposes/preview") ? answers.preview : {ok: false})}; },
  };
  runInNewContext(readFileSync(new URL("../purposes.js", import.meta.url), "utf8"), ctx);
  const send = async (...purposes) => { listeners["void-sse-event"].forEach((f) => f({detail: {type: "purposes", purposes: JSON.parse(JSON.stringify(purposes))}})); await new Promise((r) => setTimeout(r, 5)); };
  const part = (cls) => body.all().find((n) => n.classList.contains(cls));
  /** The page gets its size and paints until nothing more happens. */
  const size = (width, height) => sized.forEach((f) => f([{contentRect: {width, height}}]));
  const paint = async () => { for (let at = 0, i = 0; i < 400; i++) { await null; painting.splice(0).forEach((f) => f(at += 50)); await new Promise((r) => setImmediate(r)); } };
  return {send, part, asked, drawn, answers, body, window, size, paint};
}

const step = (title, state) => ({title, state});
const base = {
  id: "pabc123", goal: "Make a sign-in page", agent: {id: "claude", name: "Claude", color: "#FF8754"}, status: "working", doing: "Running bun test", x: 0, y: 0, w: 640, h: 440,
  created_at: new Date(Date.now() - 20 * 60000).toISOString(), ends_at: new Date(Date.now() + 40 * 60000 + 500).toISOString(), commits: 0,
};
const work = {steps: [], pace: null, files: [], file_count: 0, at: "step", file: null, preview: 0};
const hiddenAt = (n) => { for (; n; n = n.parentElement) if (n.hidden) return true; return false; };

test("a titled card keeps the whole goal in its tooltip and above the full result", async () => {
  const {send, part} = page();
  const goal = "Build a sign-in page.\nLet people reset their password by email.";
  const title = "Sign-in & <reset>", result = "The page is ready.";
  await send({...base, title, goal, status: "done", result, ended_at: new Date().toISOString()});
  assert.equal(part("pu-goal").textContent, title);
  assert.equal(part("pu-goal").title, goal);
  const viewport = part("pf-viewport");
  const wheel = (deltaY) => viewport.handlers.wheel({deltaY, clientX: 0, clientY: 0, preventDefault() {}});
  wheel(1000);
  assert.ok(part("far").contains(part("pu-goal")));
  assert.equal(part("pu-goal").textContent, title);
  wheel(-1000);
  part("pu-more").onclick();
  const reader = part("pf-reader");
  const heading = reader.querySelector("h2"), body = reader.querySelector(".vc");
  assert.equal(reader.hidden, false);
  assert.equal(heading.textContent, goal);
  assert.equal(body.textContent, result);
  assert.ok(reader.children.indexOf(heading) < reader.children.indexOf(body));
});

test("a card at work shows its goal, agent, time, steps and files", async () => {
  const {send, part} = page();
  await send({...base, work: {...work,
    steps: [step("Read the code", "done"), step("Draw the form", "done"), step("Check the password", "active"), step("Test it", "todo")],
    pace: {from: Date.now() - 15 * 60000, last: Date.now() - 1000, done: 2, base: 0},
    files: [{path: "web/a.js", added: 12, removed: 3}, {path: "b.css", added: 4, removed: 0}], file_count: 2, at: "file", file: "b.css"}});
  assert.equal(part("pu-goal").textContent, "Make a sign-in page");
  assert.equal(part("pu-name").textContent, "Claude");
  assert.equal(part("pu-time").textContent, "Done in about 15 min");
  assert.equal(part("pu-plan").children[0].textContent, "2 of 4 steps done");
  assert.deepEqual(part("pu-plan").children[1].children.map((li) => [li.dataset.state, li.lastChild.textContent]), [["done", "Read the code"], ["done", "Draw the form"], ["active", "Check the password"], ["todo", "Test it"]]);
  assert.equal(part("pu-made").children[0].textContent, "2 files changed");
  assert.deepEqual(part("pu-made").children[1].children.map((li) => [li.textContent, li.dataset.on]), [["a.jsweb/+12 −3", "false"], ["b.css+4", "true"]]);
  assert.equal(part("pu").style.width, "640px");
  assert.equal(hiddenAt(part("pu-empty")), false);
});

test("an event that changes nothing on the card writes nothing on it", async () => {
  const {send, part} = page();
  const p = {...base, work: {...work, steps: [step("One", "active"), step("Two", "todo")], pace: {from: Date.now(), last: Date.now(), done: 0, base: 0}, files: [{path: "a", added: 1, removed: 0}, {path: "b", added: 1, removed: 0}], file_count: 2}};
  await send(p);
  const card = part("pu"), before = card.all(), writes = before.map((n) => n.writes);
  await send(p);
  assert.deepEqual(card.all(), before);
  assert.deepEqual(before.map((n) => n.writes), writes);
  // Going back to an earlier file keeps the rows where they are.
  await send({...p, work: {...p.work, files: [...p.work.files].reverse()}});
  assert.deepEqual(part("pu-made").children[1].children.map((li) => li.dataset.path), ["a", "b"]);
  assert.deepEqual(before.map((n) => n.writes), writes);
});

test("the picture is fetched once per change, drawn from its first piece, and stays after the end", async () => {
  const {send, part, asked, drawn, answers} = page();
  await send({...base, work});
  assert.equal(drawn.length, 0);
  answers.preview = {ok: true, version: 1, text: "LINES"};
  await send({...base, work: {...work, preview: 1}});
  await send({...base, doing: "Thinking", work: {...work, preview: 1}});
  assert.equal(asked.filter((u) => u.startsWith("/api/purposes/preview?id=pabc123")).length, 1);
  assert.deepEqual([drawn.length, drawn[0].text, drawn[0].options.fresh, drawn[0].el === part("pu-preview")], [1, "LINES", true, true]);
  assert.equal(part("pu-empty").hidden, true);
  await send({...base, status: "done", result: "It works.", ended_at: new Date().toISOString(), work: {...work, preview: 1}});
  assert.equal(hiddenAt(part("pu-frame")), false);
  assert.equal(hiddenAt(part("pu-plan")), true);
  assert.equal(hiddenAt(part("pu-time")), true);
  await send();
  assert.equal(drawn.at(-1).text, null, "taken off the page with its card");

  const late = page(); // opened when the picture was there already
  late.answers.preview = {ok: true, version: 4, text: "LINES"};
  await late.send({...base, work: {...work, preview: 4}});
  assert.equal(late.drawn[0].options.fresh, false);
});

test("a failed fetch is tried again, and a card from an older Void still draws", async () => {
  const {send, part, asked, drawn, answers} = page();
  answers.preview = {ok: false};
  await send({...base, work: {...work, preview: 2}});
  answers.preview = {ok: true, version: 2, text: "LINES"};
  await send({...base, work: {...work, preview: 2}});
  assert.deepEqual([asked.filter((u) => u.includes("preview")).length, drawn.length], [2, 1]);

  const old = page();
  const {w, h, ...plain} = base;
  await old.send({...plain, status: "done", result: "Fine.", ended_at: new Date().toISOString()});
  assert.equal(old.part("pu").dataset.size, "small");
  assert.equal(hiddenAt(old.part("pu-shows")), true);
  assert.equal(hiddenAt(old.part("pu-result")), false);
});

test("waiting, the question takes the place of the steps and nothing is promised", async () => {
  const {send, part} = page();
  await send({...base, status: "waiting", doing: "", question: "Red or blue?", work: {...work, steps: [step("One", "active")], pace: {from: 0, last: 1, done: 3, base: 0}}});
  assert.equal(part("pu-question").textContent, "Red or blue?");
  assert.deepEqual([hiddenAt(part("pu-question")), hiddenAt(part("pu-answer")), hiddenAt(part("pu-plan")), hiddenAt(part("pu-eta"))], [false, false, true, true]);
});

test("the ship flies when its work is somewhere else, and only then", async () => {
  const {send, window} = page();
  window.VoidChatState = {};
  const ship = () => window.VoidField.arrows()[0];
  const steps = [step("One", "active"), step("Two", "todo")], files = [{path: "a", added: 1, removed: 0}, {path: "b", added: 1, removed: 0}];
  const at = (more, p = {}) => ({...base, ...p, work: {...work, steps, files, file_count: 2, ...more}});
  await send(at({}));
  await send(at({}, {doing: "Thinking"}));
  await send(at({files: [{path: "a", added: 9, removed: 9}, files[1]]}));
  assert.equal(ship().moving, false);
  await send(at({at: "file", file: "b"}));
  assert.equal(ship().moving, true);

  const asks = page();
  asks.window.VoidChatState = {};
  await asks.send(at({}));
  await asks.send(at({}, {status: "waiting", question: "Red?"}));
  assert.equal(asks.window.VoidField.arrows()[0].moving, true);
});

test("a crew card lists the purposes, so their own cards and arrows are not shown while it is there", async () => {
  const {send, body, window} = page();
  await send(base);
  const host = new Node("div"), drawn = new Node("article");
  drawn.append(host);
  window.VoidField.setCard("crew", {x: 100, y: 200, w: 560, h: 320, el: drawn});
  const field = () => body.children.find((n) => n.tag === "section");
  const crew = window.VoidPurposes.crew;
  let told = 0;
  crew.watch(() => told++);
  const leave = crew.join(host);
  assert.ok(field().classList.contains("crewed"));
  assert.equal(window.VoidField.arrows().length, 0);
  assert.equal(window.VoidField.cards().length, 1, "only the crew card counts for Show all and the radar");
  assert.equal(crew.read()[0].status, "working");
  const before = crew.read(), was = told;
  await send({...base, status: "waiting", question: "Which one?"});
  assert.notEqual(crew.read(), before);
  assert.ok(told > was);
  assert.equal(crew.read()[0].question, "Which one?");
  drawn.dataset.agent = "a1";
  drawn.style.setProperty("--agent", "#35AEEF");
  assert.deepEqual([window.VoidField.cards()[0].agent, window.VoidField.cards()[0].color], [true, "#35AEEF"], "a card that an agent holds has its colour in the radar");
  leave();
  assert.equal(field().classList.contains("crewed"), false);
  assert.equal(window.VoidField.arrows().length, 1);
});

test("the crew panel borrows a purpose's own answer box and buttons, and gives them back", async () => {
  const {send, part, window} = page();
  await send({...base, status: "waiting", question: "Which one?"});
  const order = () => part("pu").all().filter((n) => /pu-answer|pu-how|pf-row|pf-error/.test(n.className)).map((n) => n.className);
  const was = order();
  const into = new Node("div");
  const back = window.VoidPurposes.crew.controls(base.id, into);
  assert.deepEqual(into.children.map((n) => n.className), ["pu-answer", "pf-error", "pf-row"]);
  assert.equal(into.children[0].hidden, false);
  back();
  assert.deepEqual(order(), was);
  assert.equal(into.children.length, 0);
});

test("the time limit shows only when it is near, with its bar", async () => {
  const {send, part, body} = page();
  const ends = (min) => new Date(Date.now() + min * 60000).toISOString();
  const bar = () => body.all().find((n) => n.classList.contains("pu-bar"));
  await send({...base, ends_at: ends(90), work});
  assert.equal(hiddenAt(bar()), true);
  assert.equal(part("pu-time").textContent, "");
  assert.equal(part("pu-time").hidden, true, "no empty row either");
  await send({...base, ends_at: ends(4), work});
  assert.equal(hiddenAt(bar()), false);
  assert.equal(part("pu-time").textContent, "ends in 4 min");
  assert.equal(part("pu-time").classList.contains("soon"), true);
});

test("the deck is a layer of its own only while the view moves, so words are drawn sharp once it rests", async () => {
  const {part} = page();
  const deck = part("pf-deck");
  part("pf-viewport").handlers.wheel({deltaY: -500, clientX: 0, clientY: 0, preventDefault() {}});
  assert.equal(deck.style.willChange, "transform");
  await new Promise((r) => setTimeout(r, 600));
  assert.equal(deck.style.willChange, "");
  for (const file of ["cockpit.css", "purposes.css"]) assert.doesNotMatch(readFileSync(new URL(`../${file}`, import.meta.url), "utf8"), /\.pf-(deck|world)\b[^{}]*\{[^}]*will-change/, "a layer that is always one keeps its first scale");
});

test("a live page without the focus moves the canvas when dragged, and taking the focus does not move it", () => {
  const {part} = page();
  const viewport = part("pf-viewport"), world = part("pf-world");
  viewport.setPointerCapture = () => {};
  // What is pressed on: a live page inside the words of a card, with or without the focus.
  const screen = (focused) => ({closest(q) { return q.startsWith(".lp-screen") ? (focused ? null : this) : this; }});
  const press = (focused, pointerId) => {
    viewport.handlers.pointerdown({button: 0, pointerId, clientX: 0, clientY: 0, target: screen(focused)});
    const panning = viewport.classList.contains("panning");
    viewport.handlers.pointerup({pointerId});
    return panning;
  };
  assert.equal(press(false, 1), true);
  assert.equal(press(true, 2), false);
  const tabTo = (keys) => viewport.handlers.focusin({target: {closest: () => ({}), matches: (q) => q === ":focus-visible" || (keys && q === ".lp-keys"), getBoundingClientRect: () => ({left: -900, right: -800, top: -900, bottom: -800, width: 100, height: 100})}});
  const before = world.style.transform;
  tabTo(true);
  assert.equal(world.style.transform, before);
  tabTo(false);
  assert.notEqual(world.style.transform, before);
});

test("a card shown while the ship still carries it is shown where it will be", async () => {
  const {window, body, size, paint} = page({chat: {}});
  size(1200, 800);
  const field = window.VoidField, el = new Node("article");
  field.setCard("c", {x: 0, y: 0, w: 400, h: 300, el, title: "C"});
  assert.ok(field.tow("c", {x: 0, y: 0}, {x: 5000, y: 0}, () => {}), "the ship carries it");
  field.show({card: "c"});
  await paint();
  const view = field.view();
  assert.ok(view.x <= 5000 && view.x + view.w >= 5400, `the view ends at ${view.x} to ${view.x + view.w}`);
});

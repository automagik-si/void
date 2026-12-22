import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createCanvas } from "./canvas.mjs";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-canvas-"));
const events = [];
let avoid = [];
const open = () => createCanvas({ stateDir, onEvent: (e) => events.push(e), avoid: () => avoid, author: () => ({ id: "claude", name: "Claude", color: "#fff" }) });
const draw = (id, text = "hi") => `{"op":"add","path":"/root","value":"${id}"}\n{"op":"add","path":"/elements/${id}","value":{"type":"Text","props":{"text":"${text}"},"children":[]}}`;

try {
  let canvas = open();
  // Words alone change nothing. A drawing is kept, with who drew it.
  assert.deepEqual(canvas.apply("Only words."), { changed: [], removed: [] });
  assert.equal(events.length, 0);
  canvas.apply(`Here:\n\`\`\`spec\n${draw("plan", "Ship it")}\n\`\`\``, { id: "claude", name: "Claude" });
  assert.deepEqual(events.at(-1).changed.map((c) => [c.id, c.title, c.by.id]), [["plan", "plan", "claude"]]);

  // It is still there after a restart, and the next reply can go on with it.
  canvas = open();
  assert.equal(canvas.list().length, 1);
  const created = canvas.list()[0].created_at;
  canvas.apply('{"op":"replace","path":"/elements/plan/props/text","value":"Shipped"}');
  assert.equal(canvas.tool("canvas", { id: "plan" }).card.spec.elements.plan.props.text, "Shipped");
  assert.equal(canvas.list()[0].created_at, created);

  // The list gives coordinates and words, not whole descriptions.
  const [row] = canvas.tool("canvas").cards;
  assert.equal(row.words, "Shipped");
  assert.equal(row.spec, undefined);

  // Moving, measuring and showing check what they are given.
  assert.equal(canvas.tool("canvas_move", { id: "plan", x: 900, y: -40 }).ok, true);
  assert.equal(canvas.tool("canvas_move", { id: "plan", x: NaN, y: 0 }).error, "bad_position");
  assert.equal(canvas.tool("canvas_move", { id: "nope", x: 1, y: 0 }).error, "not_found");
  assert.deepEqual(canvas.tool("canvas_show", { id: "plan" }).look, { card: "plan" });
  assert.deepEqual(events.at(-1).look, { card: "plan" });
  assert.equal(canvas.tool("canvas_show", { id: "nope" }).ok, false);
  assert.equal(canvas.tool("canvas_show", {}).ok, false);
  assert.equal(canvas.tool("open_dm", {}), null);
  assert.equal(canvas.tool("toString", {}), null);

  // An agent's card starts beside the card it is about, and covers nothing.
  avoid = [{ x: 900, y: 420, w: 360, h: 300 }];
  const at = canvas.spot(360, 300, "plan");
  const plan = canvas.list()[0];
  for (const b of [plan, ...avoid]) assert.ok(at.x + 360 <= b.x || b.x + b.w <= at.x || at.y + 300 <= b.y || b.y + b.h <= at.y);
  assert.ok(Math.hypot(at.x - plan.x, at.y - plan.y) < 900);

  // Flying somewhere that does not exist goes nowhere.
  const before = events.length;
  canvas.apply('{"op":"add","path":"/look","value":"nope"}');
  assert.equal(events.length, before);

  // What is removed leaves the canvas but not the disk.
  canvas.apply('{"op":"remove","path":"/root"}');
  assert.equal(canvas.list().length, 1);
  canvas.apply('{"op":"remove","path":"/cards/plan"}');
  assert.equal(canvas.list().length, 0);
  assert.match(fs.readFileSync(path.join(stateDir, "canvas-removed.jsonl"), "utf8"), /"id":"plan"/);

  // A damaged file is set aside, never written over.
  fs.writeFileSync(path.join(stateDir, "canvas.json"), "{broken");
  assert.equal(open().list().length, 0);
  assert.ok(fs.readdirSync(stateDir).some((f) => f.startsWith("canvas.json.unreadable-")));

  const http = async (method, route, body) => (await canvas.handleHttp(new Request(`http://void${route}`, { method, body: body && JSON.stringify(body) }), new URL(`http://void${route}`)));
  canvas.apply(draw("web"));
  assert.equal((await (await http("GET", "/api/canvas")).json()).cards.length, 1);
  assert.equal((await (await http("POST", "/api/canvas/measure", { id: "web", h: 640 })).json()).card.h, 640);
  assert.equal((await http("POST", "/api/canvas/move", { id: "web", x: "0", y: 0 })).status, 400);
  // A copilot says which side, not which numbers. Without a page it counts from the middle of the canvas.
  assert.equal(canvas.tool("canvas").view, null);
  assert.equal((await http("POST", "/api/canvas/view", { x: 0, y: 0, w: 0, h: 900 })).status, 400);
  assert.equal((await http("POST", "/api/canvas/view", { x: 1000, y: 1000, w: 1600, h: 900 })).status, 200);
  assert.equal(canvas.tool("canvas").cards.find((c) => c.id === "web").in_view, false);
  const web = canvas.list().find((c) => c.id === "web");
  const right = canvas.tool("canvas_move", { id: "web", side: "right" });
  assert.deepEqual(right.to, { x: 2600 - web.w - 28, y: 1000 + (900 - web.h) / 2 });
  assert.equal(right.card, undefined); // the answer is short
  assert.equal(canvas.tool("canvas").cards.find((c) => c.id === "web").in_view, true);
  assert.deepEqual(canvas.tool("canvas_move", { id: "web", side: "left" }).to, { x: 1028, y: right.to.y });
  avoid = [{ x: 2000, y: 1000, w: 600, h: 900 }];
  const free = canvas.tool("canvas_move", { id: "web", side: "right" }).to;
  assert.ok(free.x + web.w <= 2000 || free.x >= 2600 || free.y + web.h <= 1000 || free.y >= 1900, JSON.stringify(free));
  avoid = [];
  assert.equal((await http("POST", "/api/canvas/place", { id: "chosen", x: 1040, y: "1" })).status, 400);
  assert.equal((await http("POST", "/api/canvas/place", { id: "chosen", x: 9000, y: 9040 })).status, 200);
  canvas.apply(draw("chosen", "Stays where the page drew it"));
  assert.deepEqual(events.at(-1).changed.map((c) => [c.id, c.x, c.y]), [["chosen", 9000, 9040]]);
  canvas.tool("canvas_move", { id: "web", x: 0, y: -4000 });
  canvas.apply(draw("seen", "Opens in view"));
  assert.equal(canvas.tool("canvas").cards.find((c) => c.id === "seen").in_view, true);
  for (const id of ["chosen", "seen"]) canvas.tool("canvas_remove", { id });
  canvas.apply(draw("other", "Second"));
  canvas.tool("canvas_move", { id: "other", x: 0, y: 5000 });
  const other = canvas.list().find((c) => c.id === "other");
  assert.deepEqual(canvas.tool("canvas_move", { id: "web", beside: "other" }).to, { x: other.x + other.w + 40, y: 5000 });
  assert.deepEqual(canvas.tool("canvas_move", { id: "web", beside: "other", side: "top" }).to, { x: 0, y: 5000 - web.h - 40 });
  for (const bad of [{ side: "up" }, { beside: "web" }, { beside: "nope" }]) assert.equal(canvas.tool("canvas_move", { id: "web", ...bad }).ok, false);

  // Only what a copilot moves is carried by its ship; what the person drags is already where they put it.
  await http("POST", "/api/canvas/move", { id: "web", x: 40, y: 50 });
  assert.deepEqual(events.at(-1).towed, []);
  canvas.tool("canvas_move", { id: "web", x: 700, y: 50 });
  assert.deepEqual(events.at(-1).towed, ["web"]);
  canvas.apply('{"op":"add","path":"/card","value":"web"}\n{"op":"add","path":"/place","value":{"x":-900,"y":50}}');
  assert.deepEqual(events.at(-1).towed, ["web"]);
  // Drawing in the middle of the work: a card grows piece by piece and is not opened again for each one.
  const live = (...patches) => canvas.tool("canvas_draw", { patches });
  const text = (t, children = []) => ({ type: "Text", props: { text: t }, children });
  let drawn = live({ op: "add", path: "/root", value: "site" }, { op: "add", path: "/elements/site", value: text("Plan", ["one"]) });
  assert.deepEqual([drawn.ok, drawn.cards[0].id, drawn.cards[0].missing], [true, "site", ["one"]], "it says what is named but not there");
  assert.equal(canvas.list().find((c) => c.id === "site").by.name, "Claude");
  const { version } = canvas.list().find((c) => c.id === "site");
  drawn = live({ op: "add", path: "/card", value: "site" }, { op: "add", path: "/elements/one", value: text("First") });
  assert.deepEqual(drawn.cards[0].missing, []);
  assert.equal(canvas.list().find((c) => c.id === "site").version, version);
  assert.equal(events.at(-1).changed[0].spec.elements.one.props.text, "First");
  assert.equal(live({ op: "remove", path: "/cards/site" }).error, "bad_patches");
  assert.equal(live({ op: "add", path: "/card", value: "nope" }, { op: "add", path: "/elements/one", value: text("x") }).error, "nothing_drawn");
  for (const bad of [undefined, {}, { patches: "x" }, { patches: [] }, { patches: [null] }, { patches: [{ op: "add" }] }]) assert.equal(canvas.tool("canvas_draw", bad).error, "bad_patches");
  assert.equal(await http("GET", "/api/canvas/move"), null);
  assert.equal(await http("GET", "/api/canvases"), null);
  console.log("canvas tests passed");
} finally {
  fs.rmSync(stateDir, { recursive: true, force: true });
}

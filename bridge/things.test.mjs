/** Things and their faces: what the page gets, what a face may do, and what the compiler refuses. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { createCanvas } from "./canvas.mjs";
import { compileFace, MAX_FACE, takeImports } from "./face-compile.mjs";
import { hold } from "./held.mjs";
import { createThings } from "./things.mjs";

const face = (body) => `import { useThing, act } from "void";\nexport default function Face() { ${body} }`;

// ---- Compiling ----
{
  const { code, error } = await compileFace(`"use client";
// a face
import React, { useState as state, type CSSProperties } from "react";
import {
  useThing,
  Thing,
} from "void";
import type { ReactNode } from "react";
const style: CSSProperties = { color: "red" };
export const other = 1;
export default function Face() { const [n] = state<number>(1); return <><Thing id="a" /><p style={style}>{n}</p></>; }
`);
  assert.equal(error, undefined);
  assert.doesNotMatch(code, /^\s*(import|export)\b/m);
  const said = {};
  new Function("__from", "__face", "__h", "__F", code)((name) => (name === "react" ? { useState: (v) => [v], default: {} } : { Thing: "thing", useThing() {} }), said, (type, props, ...children) => ({ type, props, children }), "all");
  assert.deepEqual(JSON.parse(JSON.stringify(said.default())), { type: "all", props: null, children: [{ type: "thing", props: { id: "a" }, children: [] }, { type: "p", props: { style: { color: "red" } }, children: [1] }] });
}
for (const [text, line] of [
  ["export default () => <p>hi</p>;", null],
  ["const Face = () => <p />;\nexport default Face;", null],
  ["class Face {}\nexport { Face as default };", null],
  ["export default class Face {}", null],
]) assert.equal((await compileFace(text)).error, undefined, text);

for (const [text, words] of [
  ["", /empty/],
  ["export const a = 1;", /export default/],
  [`export default function Face() {\n  return <p>\n}`, /^Line \d/],
  [`import fs from "node:fs";\nexport default () => null;`, /^Line 1: "node:fs" cannot be imported/],
  [`\n\nimport x from "https://example.com/x.js";\nexport default () => null;`, /^Line 3/],
  [`export default () => null;\nimport { useThing } from "void";`, /^Line 2: the word "import"/],
  [`export default () => import("void");`, /the word "import"/],
  [`export default () => im\\u0070ort("void");`, /letters/],
  [`export default () => \\u{69}mport("void");`, /letters/],
  [`import Thing from "void";\nexport default () => null;`, /useThing, useHistory, useLive, Words, Thing, act/],
  ["x".repeat(MAX_FACE + 1), /At most/],
]) assert.match((await compileFace(text)).error ?? "compiled", words, text.slice(0, 80));

// Bun runs macros while it compiles. Each of these would have made a file on this computer.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-face-"));
  const proof = path.join(dir, "ran");
  const evil = path.join(dir, "evil.ts");
  fs.writeFileSync(evil, `export function run() { require("fs").writeFileSync(${JSON.stringify(proof)}, ""); return 1; }`);
  const call = `export default () => run("touch ${proof}");`;
  for (const text of [
    `import { execSync as run } from "node:child_process" with { type: "macro" };\n${call}`,
    `import { execSync as run } from "node:child_process" assert { type: "macro" };\n${call}`,
    `import { execSync as run } from "node:child_process" with { type: "m\\u0061cro" };\n${call}`,
    `import { run } from ${JSON.stringify(evil)} with { type: "macro" };\n${call}`,
    `import { run } from "macro:${evil}";\n${call}`,
    `import { act } from "void"\nwith { type: "macro" };\nimport { execSync as run } from "node:child_process" with { type: "macro" };\n${call}`,
    `const a = 1; /* */ import { execSync as run } from "node:child_process" with { type: "macro" };\n${call}`,
    `im\\u0070ort { execSync as run } from "node:child_process" with { type: "macro" };\n${call}`,
    `/** @jsxImportSource ${evil} */\n/** @jsxRuntime automatic */\nexport default () => <p />;`,
  ]) {
    await compileFace(text);
    assert.equal(fs.existsSync(proof), false, text);
  }
  // The danger is real: the same text, given to Bun as it is, does run. If this ever fails, the guard may be simpler.
  const child = Bun.spawnSync([process.execPath, "-e", `try { new Bun.Transpiler({ loader: "tsx" }).transformSync(${JSON.stringify(`import { execSync as run } from "node:child_process" with { type: "macro" };\n${call}`)}) } catch {}`]);
  assert.equal(child.exitCode, 0);
  assert.equal(fs.existsSync(proof), true, "Bun no longer runs macros");
  fs.rmSync(dir, { recursive: true });
}
// Whatever is left after the imports were taken out holds none, so there is nothing for Bun to run.
for (const text of [`import a from "react"; import b from "react";\nx`, `/* import */ // import\nimport { a } from "react" /* import */;`]) assert.doesNotMatch(takeImports(text).replace(/\/\*[^]*?\*\/|\/\/[^\n]*/g, ""), /\bimport\b/);
{
  // Long texts that make a careless reader go back again and again.
  const began = Date.now();
  for (const text of ["import " + "{".repeat(100_000), "import a ".repeat(12_000), "/*".repeat(60_000), 'import "'.repeat(12_000), " ".repeat(120_000) + "x", "import {" + " a as".repeat(20_000), "\n".repeat(120_000) + "import"]) await compileFace(text);
  assert.ok(Date.now() - began < 15_000, `reading hostile texts took ${Date.now() - began} ms`);
}

// A compile that waits for a processor is not one that takes too long.
{
  const face = compileFace("export default () => <p>tea</p>;");
  hold(5000);
  assert.equal((await face).error, undefined);
}

// ---- What a face may do ----
{
  const events = [], did = [];
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: (e) => events.push(e) });
  await things.define({ kind: "note", actions: ["keep", "answer"], face: face("return <p>kind</p>;") });
  await things.define({ kind: "shelf", actions: ["sort"] });
  things.onAct("note", (name, args, thing, human) => { did.push([thing.id, name, args, human.id]); return { ok: true }; });
  await things.put({ id: "a", kind: "note", data: { title: "A" } });
  await things.put({ id: "mine", kind: "note", data: { title: "M", face: face("return <p>own</p>;"), face_by: "agent", shows: ["note"] } });
  await things.put({ id: "shelf", kind: "shelf", data: { shows: ["note"] } });
  await things.put({ id: "blind", kind: "shelf", data: {} });

  const get = async (address, body) => (await things.handleHttp(new Request(`http://void${address}`, body && { method: "POST", body: JSON.stringify(body) }), new URL(`http://void${address}`), { human: { id: "ada" } }))?.json();
  const list = await get("/api/things");
  assert.equal(list.things.length, 4);
  assert.equal(JSON.stringify(list).includes("export default"), false, "a face goes to the page as its hash");
  const mine = list.things.find((t) => t.id === "mine");
  assert.deepEqual([mine.face.by, mine.data.face, mine.data.title], ["agent", undefined, "M"]);
  assert.match((await get(`/api/things/face?hash=${mine.face.hash}`)).code, /own/);
  assert.match((await get("/api/things/face?hash=no")).error, /not here/);

  const act = (from, id, name, args) => get("/api/things/act", { from, id, name, args });
  assert.equal((await act("a", "a", "keep", { x: 1 })).ok, true);
  assert.deepEqual(did.pop(), ["a", "keep", { x: 1 }, "ada"]);
  assert.equal((await act("shelf", "a", "keep")).ok, true, "a container acts on what it shows");
  assert.equal((await act("mine", "mine", "answer")).ok, true);
  did.length = 0;
  for (const [from, id, name, error] of [
    ["a", "a", "burn", "no_such_action"], ["a", "a", "constructor", "no_such_action"], ["a", "mine", "keep", "not_yours"], ["blind", "a", "keep", "not_yours"],
    ["mine", "mine", "keep", "not_for_this_face"], ["mine", "a", "answer", "not_yours"], ["shelf", "blind", "sort", "not_yours"], ["shelf", "shelf", "sort", "nobody_does_it"], ["a", "nothing", "keep", "not_found"],
  ]) assert.equal((await act(from, id, name)).error, error, `${from} ${name} ${id}`);
  assert.equal(did.length, 0);

  events.length = 0;
  things.setLive("a", { doing: "Reading" });
  things.setLive("a", { doing: "Reading" });
  assert.deepEqual(events, [{ type: "things", changed: [], removed: [], live: { a: { doing: "Reading" } } }]);
  await get("/api/things/said", { id: "mine", face: mine.face.hash, why: "It broke." });
  assert.equal(things.trouble("mine").why, "It broke.");
  await get("/api/things/said", { id: "mine", face: "another" });
  assert.equal(things.trouble("mine").why, "It broke.");
  await get("/api/things/said", { id: "mine", face: mine.face.hash });
  assert.equal(things.trouble("mine"), null);
}
// ---- A page that is open and will not draw it: the agent does not sit out the whole wait ----
{
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-thing-"));
  let open = ["phone"];
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), canvas: createCanvas({ stateDir }), watched: () => true, pages: () => open, patience: 3000, glance: 150, settle: 20 });
  const say = (body, human = { id: "o", role: "owner" }) => things.handleHttp(new Request("http://void/api/things/said", { method: "POST", body: JSON.stringify(body) }), new URL("http://void/api/things/said"), { human });
  let version = 0;
  const put = async (then) => {
    const from = performance.now();
    const answer = things.tool("thing_put", { id: "tea", kind: "note", data: { title: "Tea", cups: ++version }, ...(version === 1 && { place: { x: 0, y: 0 } }) }, "copilot-claude");
    then?.();
    return { ...(await answer), ms: performance.now() - from };
  };
  const reports = (body) => () => setTimeout(async () => say({ id: "tea", face: "", version: things.get("tea").version, ...body }), 40);
  // In the background: a phone that is put away says so, and can say nothing more.
  await say({ page: "phone", away: true });
  const away = await put();
  assert.deepEqual([away.ok, away.drawn], [true, false]);
  assert.match(away.note, /in the background/);
  assert.ok(away.ms < 1500, `answered after ${away.ms} ms`);
  // A tab behind another still draws, and what it finds is still told to who wrote the face.
  const hidden = await put(reports({ why: "items is not defined" }));
  assert.deepEqual([hidden.drawn, hidden.error], [false, "face_does_not_work"]);
  // In front again: the full wait, until it says that it drew it.
  await say({ page: "phone", away: false });
  assert.equal((await put(reports({}))).drawn, true);
  const silent = await put();
  assert.match(silent.note, /has not said/);
  assert.ok(silent.ms >= 2900);
  // It shows something else: its card waits behind another one.
  const behind = await put(reports({ page: "phone", unseen: true }));
  assert.match(behind.note, /shows something else/);
  assert.ok(behind.ms < 1500, `answered after ${behind.ms} ms`);
  // One page that cannot draw does not speak for another that can.
  open = ["phone", "desk"];
  const both = await put(() => { reports({ page: "phone", unseen: true })(); setTimeout(() => say({ id: "tea", face: "", version: things.get("tea").version, why: "It broke." }), 500); });
  assert.equal(both.error, "face_does_not_work");
  // And only a page of this Void is believed about itself.
  open = ["desk"];
  await say({ page: "desk", away: true }, { id: "v", role: "collaborator" });
  assert.match((await put()).note, /has not said/);
}
// ---- A copilot makes and changes things ----
{
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-thing-"));
  const events = [], world = createWorld(), canvas = createCanvas({ stateDir });
  let open = false;
  let afterWrite = null;
  const slow = async (...asked) => { const answer = await world(...asked); if (String(asked[0]).endsWith("/objects")) await afterWrite?.(); return answer; };
  const things = createThings({ kernelUrl: "http://world", fetch: slow, canvas, watched: () => open, patience: 300, settle: 20, onEvent: (e) => events.push(e) });
  const tool = (op, params, by = "copilot-claude") => things.tool(op, params, by);
  const say = (body) => things.handleHttp(new Request("http://void/api/things/said", { method: "POST", body: JSON.stringify(body) }), new URL("http://void/api/things/said"));
  /** A page that answers for every thing it is told of, after drawing it. */
  let why = null;
  const page = () => { for (const e of events.splice(0)) for (const t of e.changed ?? []) if (open) setTimeout(() => say({ id: t.id, face: t.face?.hash ?? "", version: t.version, ...(why && { why }) }), 5); };
  const answered = async (promise) => { const timer = setInterval(page, 2); try { return await promise; } finally { clearInterval(timer); } };

  assert.equal(things.tool("canvas", {}, "copilot-claude"), null, "other operations are not its business");
  for (const [op, params] of [["thing_put", { id: "a", kind: "note" }], ["thing_remove", { id: "a" }], ["kind_define", { kind: "note" }]]) {
    assert.equal((await tool(op, params, null)).error, "not_your_copilot", op);
  }
  assert.equal((await tool("thing_get", {}, null)).things.length, 0, "anybody may look, and nothing was made");

  const made = await tool("thing_put", { id: "tea", kind: "note", data: { title: "Tea", minutes: 3, left: 1 }, face: face("return <p>one</p>;") });
  assert.deepEqual([made.ok, made.version, made.drawn, made.card.id], [true, 1, false, "tea"]);
  assert.match(made.note, /No page is open/);
  assert.equal(canvas.list()[0].spec.elements.tea.props.id, "tea");
  assert.equal(canvas.list()[0].title, "Tea");

  // Only what is given changes.
  await tool("thing_put", { id: "tea", data: { minutes: 4, left: null } });
  let got = await tool("thing_get", { id: "tea" });
  assert.deepEqual([got.data, got.kind, got.version], [{ title: "Tea", minutes: 4 }, "note", 2]);
  assert.match(got.face, /one/);
  await tool("thing_put", { id: "tea", face: face("return <p>two</p>;") });
  got = await tool("thing_get", { id: "tea" });
  assert.deepEqual(got.data, { title: "Tea", minutes: 4 });
  assert.match(got.face, /two/);

  // A face that cannot be read is refused with its line, and nothing changes.
  const broken = await tool("thing_put", { id: "tea", data: { minutes: 9 }, face: "export default function Face() {\n  return <p>\n}" });
  assert.deepEqual([broken.ok, broken.error], [false, "face_does_not_work"]);
  assert.match(broken.message, /^Line \d/);
  assert.equal((await tool("thing_get", { id: "tea" })).version, 3);
  for (const [params, error] of [
    [{ id: "a b", kind: "note" }, "bad_name"], [{ id: "__proto__", kind: "note" }, "bad_name"], [{ id: "new" }, "kind_needed"],
    [{ id: "tea", data: [1] }, "bad_data"], [{ id: "tea", data: { face: "x" } }, "bad_data"], [{ id: "tea", data: { face_by: "owner" } }, "bad_data"],
  ]) assert.equal((await tool("thing_put", params)).error, error, JSON.stringify(params));

  // A place moves its card and writes nothing.
  const moved = await tool("thing_put", { id: "tea", place: { x: 900, y: -200 } });
  assert.deepEqual([moved.version, moved.card.x, moved.card.y], [3, 900, -200]);
  // A card a person took away stays away when the thing changes.
  canvas.tool("canvas_remove", { id: "tea" });
  assert.equal((await tool("thing_put", { id: "tea", data: { minutes: 5 } })).card, null);
  assert.equal(canvas.list().length, 0);
  assert.equal((await tool("thing_put", { id: "tea", place: { x: 0, y: 0 } })).card.id, "tea");

  // With a page open, the answer says what became of the drawing.
  open = true;
  events.length = 0;
  assert.equal((await answered(tool("thing_put", { id: "tea", data: { minutes: 6 } }))).drawn, true);
  why = "items is not defined";
  const threw = await answered(tool("thing_put", { id: "tea", face: face("return <p>{items}</p>;") }));
  assert.deepEqual([threw.ok, threw.drawn, threw.error], [false, false, "face_does_not_work"]);
  assert.match(threw.message, /It is saved.*items is not defined/);
  assert.equal((await tool("thing_get", { id: "tea" })).trouble, "items is not defined");
  why = null;
  const fixed = await answered(tool("thing_put", { id: "tea", face: face("return <p>three</p>;") }));
  assert.deepEqual([fixed.ok, fixed.drawn, (await tool("thing_get", { id: "tea" })).trouble], [true, true, undefined]);
  const silent = await tool("thing_put", { id: "tea", data: { minutes: 7 } });
  assert.match(silent.note, /has not said/);
  // The page may be told of a thing, and have drawn it, before the write itself has answered.
  afterWrite = async () => {
    await things.handleHttp(new Request("http://void/api/things"), new URL("http://void/api/things"));
    for (const e of events.splice(0)) for (const t of e.changed ?? []) await say({ id: t.id, face: t.face?.hash ?? "", version: t.version });
  };
  events.length = 0;
  assert.equal((await tool("thing_put", { id: "tea", data: { minutes: 8 } })).drawn, true, "what the page said early was thrown away");
  afterWrite = null;
  open = false;

  // A kind gives all its things one face. It counts as one an agent made: it shows no other thing and can only answer.
  const kind = await tool("kind_define", { kind: "shelf", actions: ["sort", "answer"], face: face("return <p>shelf</p>;") });
  assert.deepEqual([kind.ok, kind.version], [true, 1]);
  await tool("kind_define", { kind: "shelf", label: "Shelf" });
  const shelf = await tool("thing_get", { kind: "shelf" });
  assert.deepEqual([shelf.label, shelf.actions, /shelf/.test(shelf.face)], ["Shelf", ["sort", "answer"], true], "only what is given changes");
  await tool("thing_put", { id: "shelf", kind: "shelf", data: { shows: ["note"] } });
  const act = async (from, id, name) => (await things.act({ from, id, name })).error;
  assert.equal(await act("shelf", "shelf", "sort"), "not_for_this_face");
  assert.equal(await act("shelf", "tea", "answer"), "not_yours");
  const list = await (await things.handleHttp(new Request("http://void/api/things"), new URL("http://void/api/things"))).json();
  assert.equal(list.kinds.find((k) => k.kind === "shelf").face.by, "agent");

  // What others write into the world shows up.
  events.length = 0;
  await world("http://world/objects", { body: JSON.stringify({ id: "late", kind: "note", data: { title: "Late" } }) });
  assert.equal((await tool("thing_get", { id: "late" })).data.title, "Late");
  assert.deepEqual(events.flatMap((e) => e.changed.map((t) => t.id)), ["late"]);
  await world("http://world/objects/remove", { body: JSON.stringify({ id: "late" }) });
  assert.equal((await tool("thing_get", { id: "late" })).error, "not_found");
  assert.deepEqual(events.at(-1).removed, ["late"]);

  // Gone with its card.
  assert.equal((await tool("thing_remove", { id: "tea" })).ok, true);
  assert.equal(canvas.showing("tea"), null);
  assert.equal((await tool("thing_get", { id: "tea" })).error, "not_found");
  fs.rmSync(stateDir, { recursive: true });
}
{
  const things = createThings({ kernelUrl: "http://world", fetch: async () => { throw new Error("down"); } });
  const r = await things.handleHttp(new Request("http://void/api/things"), new URL("http://void/api/things"));
  assert.deepEqual([r.status, (await r.json()).error], [503, "void_kernel_offline"]);
}
// ---- Several at once, the whole of a kind in one read, and no card for what a card already shows ----
{
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-thing-"));
  const canvas = createCanvas({ stateDir });
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), canvas });
  const tool = (op, params, by = "copilot") => things.tool(op, params, by);
  await things.define({ kind: "list", face: face("return <p/>;") });
  await things.put({ id: "all", kind: "list", data: { shows: ["item"] } });
  assert.equal((await tool("thing_put", { id: "early", kind: "item", data: { title: "E" } })).card.id, "early", "nothing on the canvas shows it yet");
  await tool("thing_put", { id: "all", place: { x: 0, y: 0 } });
  const several = await tool("thing_put", { things: [{ id: "a", kind: "item", data: { title: "A", n: 1 } }, { id: "b b", kind: "item" }, { id: "c", kind: "item", data: { title: "C" }, face: "export default (" }, null, { id: "d", kind: "item", data: { title: "D" } }] });
  assert.deepEqual([several.ok, several.things.map((r) => r.ok)], [false, [true, false, false, false, true]]);
  assert.deepEqual([several.things[0].card, several.things[0].shown_by, several.things[0].drawn], [null, ["all"], undefined]);
  assert.equal(things.get("c"), null, "nothing of a refused one is written");
  // Two writes to one thing at the same moment keep both.
  await Promise.all([tool("thing_put", { id: "a", data: { left: 1 } }), tool("thing_put", { id: "a", data: { right: 2 } })]);
  assert.deepEqual((await tool("thing_get", { id: "a" })).data, { title: "A", n: 1, left: 1, right: 2 });
  assert.equal((await tool("thing_put", { id: "a", place: { x: 900, y: 0 } })).card.id, "a", "a place still makes one");
  things.setLive("all", { note: "x".repeat(500) });
  things.setLive("d", { doing: "y" });
  const whole = await tool("thing_get", { kind: "item" });
  assert.deepEqual(whole.things.map((t) => [t.id, t.data.title, t.live?.doing, "face" in t]), [["early", "E", undefined, false], ["a", "A", undefined, false], ["d", "D", "y", false]]);
  assert.equal(whole.shown_by[0].live.note.length, 160, "long words are cut");
  assert.equal((await tool("thing_get", { kind: "list" })).face, true, "a face of the owner's side is only named");
  fs.rmSync(stateDir, { recursive: true });
}
console.log("things: ok");

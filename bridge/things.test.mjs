/** Things and their faces: what the page gets, what a face may do, and what the compiler refuses. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createWorld } from "../web/app/checks/world.mjs";
import { compileFace, MAX_FACE, takeImports } from "./face-compile.mjs";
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
  [`import Thing from "void";\nexport default () => null;`, /useThing, Thing, act/],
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

// ---- What a face may do ----
{
  const events = [], did = [];
  const things = createThings({ kernelUrl: "http://world", fetch: createWorld(), onEvent: (e) => events.push(e) });
  await things.define({ kind: "note", actions: ["keep", "answer"], face: face("return <p>kind</p>;") });
  await things.define({ kind: "shelf", actions: ["sort"] });
  things.onAct("note", (name, args, thing, who) => { did.push([thing.id, name, args, who]); return { ok: true }; });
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
{
  const things = createThings({ kernelUrl: "http://world", fetch: async () => { throw new Error("down"); } });
  const r = await things.handleHttp(new Request("http://void/api/things"), new URL("http://void/api/things"));
  assert.deepEqual([r.status, (await r.json()).error], [503, "void_kernel_offline"]);
}
console.log("things: ok");

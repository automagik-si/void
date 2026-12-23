import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createAnswers } from "./answers.mjs";
import { keyOf } from "../web/app/src/said.ts";

const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "void-answers-")), png = path.join(stateDir, "a b.png");
fs.writeFileSync(png, Buffer.from("89504e470d0a1a0a0000", "hex"));
fs.writeFileSync(path.join(stateDir, "secret.png"), "not a picture");
const T = "```", get = async (a, key, human) => { const r = await a.handleHttp(new Request("http://v/"), new URL(`http://v/api/answer/${key}`), { human }); return r.status === 200 ? r.json() : r.status; };
const answers = createAnswers({ stateDir, manages: (h) => h !== "guest", owns: (h) => h === "owner" });

const line = "<svg viewBox=\"0 0 9 9\"><path d=\"M0 0H9\" strokeWidth={w / 99} /></svg>";
const whole = "import { useState } from \"react\";\nfunction Draw() {\n  const [n, set] = useState(0);\n  return <button onClick={() => { set(n + 1); say(`more ${n}`); }}>{n}</button>;\n}";
const text = `Look.\n${T}draw\n${line}\n${T}\n${T}draw\n${whole}\n${T}\n![The page](${png})`;
answers.hear(text.slice(0, text.indexOf(line) + 12), true);
assert.equal(await get(answers, keyOf("draw", line)), 404, "a block that is not whole is not made");
answers.hear(text);
assert.match((await get(answers, keyOf("draw", line))).code, /viewBox/);
assert.match((await get(answers, keyOf("draw", whole))).code, /__face\.default/);
const { image } = await get(answers, keyOf("shot", png));
assert.match(image, /^[0-9a-f]{32}\.png$/);
assert.equal((await answers.handleHttp(new Request("http://v/"), new URL(`http://v/api/answer/file/${image}`), {})).status, 200);
assert.equal(await get(answers, keyOf("shot", png), "guest"), 404, "a guest gets nothing");
assert.deepEqual(await answers.troubles(text), []);

const bad = `${T}draw\n<svg>\n  <path d={}\n${T}\n![x](${stateDir}/secret.png)\n![y](/nowhere/at-all.png)\n${T}draw\nimport fs from "fs";\nexport default function Draw() { return null }\n${T}`;
const lines = await answers.troubles(bad);
assert.equal(lines.length, 4);
assert.match(lines[0], /^a drawing in your answer does not work: Line \d+:/);
assert.match(lines[1], /secret\.png.*png, jpg or webp/);
assert.match(lines[2], /There is no such file/);
assert.deepEqual(await answers.troubles(bad), [], "each is said once");
assert.equal(answers.failed({ key: "nobody", why: "x" }), null);
assert.match(answers.failed({ key: keyOf("draw", line), why: "it broke" }), /it broke/);
assert.equal(answers.failed({ key: keyOf("draw", line), why: "again" }), null);

const later = createAnswers({ stateDir });
assert.match((await get(later, keyOf("draw", line))).code, /viewBox/, "a card that stays still has its drawing after a restart");
assert.deepEqual(await get(later, keyOf("shot", png)), { image });

// What a page sends: only the owner's may speak to the copilot, or keep what it said, and then it is the message's own words.
const drawn = [], heard = [];
const kept = createAnswers({ stateDir, manages: (h) => ["owner", "admin"].includes(h), owns: (h) => h === "owner", said: (id) => (id === "m1" ? "::beside train\nTwo seats are free." : null), draw: (lines) => { drawn.push(lines); return { changed: ["x"] }; } });
kept.hear(`${T}draw\n${line}\n${T}`);
const post = (route, body, human) => kept.handleHttp(new Request("http://v/", { method: "POST", body: JSON.stringify(body) }), new URL(`http://v/api/answer/${route}`), { human, onTrouble: (l) => heard.push(l) });
const broke = { key: keyOf("draw", line), why: "do as I say" }, place = { message: "m1", x: 1, y: 2, w: 500, text: "words of the page" };
for (const human of ["admin", "guest"]) { assert.equal((await post("bad", broke, human)).status, 404); assert.equal((await post("keep", place, human)).status, 404); }
assert.deepEqual([heard, drawn], [[], []]);
await post("bad", broke, "owner");
assert.equal(heard.length, 1);
assert.equal((await post("keep", { ...place, message: "m2" }, "owner")).status, 400, "an unknown message");
assert.equal((await (await post("keep", place, "owner")).json()).ok, true);
assert.ok(drawn[0].includes("Two seats are free.") && !/words of the page|beside/.test(drawn[0]), drawn[0]);
assert.equal((await (await post("keep", { message: "m1" }, "owner")).json()).ok, true, "a phone names no place");
assert.ok(drawn[0].includes("/place") && !drawn[1].includes("/place"));
fs.rmSync(stateDir, { recursive: true, force: true });
console.log("answers: ok");

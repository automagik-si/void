/** Proofs of delivery: what is taken in, what is kept, and what is served. */
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createProofs } from "./proofs.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-proofs-test-")), kept = path.join(dir, "proofs");
const file = (name, ...parts) => { const at = path.join(dir, name); fs.writeFileSync(at, Buffer.concat(parts.map((p) => Buffer.from(p)))); return at; };
const PNG = Buffer.from("89504e470d0a1a0a", "hex"), WEBM = Buffer.concat([Buffer.from("1a45dfa3", "hex"), Buffer.from("....B\x82\x84webm")]), MB = 1024 * 1024;
try {
  const asked = [], status = { "https://made.example/up": 200, "https://made.example/who": 401, "https://made.example/gone": 404, "http://127.0.0.1:7/matrix/made.html": 200, "http://127.0.0.1:7/nothing": 401, "http://127.0.0.1:7/old": 303 };
  const proofs = createProofs({ dir: kept, self: "http://127.0.0.1:7", fetch: async (address) => { asked.push(address); if (!status[address]) throw new Error("nobody"); return new Response("x", { status: status[address] }); } });

  // ---- Taken by what it is, never by its name, and kept under a name of its own ----
  const good = { png: file("a.txt", PNG, "one"), jpg: file("b", Buffer.from("ffd8ffe0", "hex"), "two"), webp: file("c", "RIFF1234WEBPVP8 "), mp4: file("d", "\0\0\0 ftypisom"), webm: file("e", WEBM) };
  const names = {};
  for (const [ext, at] of Object.entries(good)) {
    const out = await proofs.take({ file: at }), as = ext === "mp4" || ext === "webm" ? "video" : "image";
    assert.match(out[as] ?? "", new RegExp(`^[0-9a-f]{32}\\.${ext}$`), JSON.stringify([ext, out]));
    names[ext] = out[as];
  }
  assert.deepEqual(fs.readdirSync(kept).sort(), Object.values(names).sort(), "and nothing half written stays");
  fs.rmSync(good.png);
  assert.equal(await (await proofs.serve(names.png, new Request("http://v/"))).text(), "\ufffdPNG\r\n\x1a\none", "it stays when the agent's own file goes");
  fs.mkdirSync(path.join(dir, "folder"));
  for (const bad of ["a.txt", "../x.png", path.join(dir, "none.png"), path.join(dir, "folder"), file("x.png", "<svg onload=alert(1)>"), file("y.png", "<!doctype html>"), file("empty.png"), file("f.mkv", Buffer.from("1a45dfa3", "hex"), "matroska"), file("big.png", PNG, Buffer.alloc(8 * MB)), 7]) {
    assert.equal((await proofs.take({ file: bad })).error, "bad_proof", String(bad));
  }
  assert.equal((await proofs.take({})).error, "bad_proof");
  assert.equal((await proofs.take({ file: good.jpg, url: "https://made.example/up" })).error, "bad_proof");

  // ---- A page has to answer, and to stay ----
  for (const url of ["https://made.example/up", "https://made.example/who", "/matrix?a=1", "/matrix/made.html"]) assert.deepEqual(await proofs.take({ url }), { ok: true, url });
  for (const url of ["https://made.example/gone", "https://made.example/nobody", "/nothing", "/old"]) assert.match((await proofs.take({ url })).message, /does not answer/);
  const before = asked.length;
  for (const url of ["http://made.example/up", "http://127.0.0.1:5173/", "https://localhost:5173/", "https://127.0.0.1/", "https://127.1/", "https://[::1]/", "//made.example/up", "javascript:alert(1)", "file:///etc/hosts", "matrix", "", null]) {
    assert.match((await proofs.take({ url })).message, /^url is https/, String(url));
  }
  assert.equal(asked.length, before, "and none of those was asked");

  // ---- Served by its name alone ----
  const get = (name, range) => proofs.serve(name, new Request("http://v/", { headers: range ? { Range: range } : {} }));
  fs.writeFileSync(path.join(kept, "notes.txt"), "x");
  fs.writeFileSync(path.join(kept, "notes.png"), PNG);
  for (const name of ["notes.txt", "notes.png", "../y.png", "../a.txt", "..%2Fa.txt", `${"0".repeat(32)}.png`, `${names.png}/..`, ""]) assert.equal(get(name).status, 404, name);
  const all = get(names.mp4), piece = get(names.mp4, "bytes=4-7");
  assert.deepEqual([all.status, all.headers.get("content-type"), all.headers.get("x-content-type-options")], [200, "video/mp4", "nosniff"]);
  assert.deepEqual([piece.status, piece.headers.get("content-range"), await piece.text()], [206, "bytes 4-7/12", "ftyp"]);
  assert.equal(await get(names.mp4, "bytes=8-").text(), "isom");
  assert.equal(get(names.mp4, "bytes=99-").status, 416);

  // ---- What is old goes, except what something still shows ----
  for (const n of ["notes.txt", "notes.png"]) fs.rmSync(path.join(kept, n));
  for (const n of [names.png, names.jpg]) fs.utimesSync(path.join(kept, n), 1000, 1000);
  proofs.forget(2_000_000, new Set([names.png]));
  assert.deepEqual(fs.readdirSync(kept).sort(), Object.values(names).filter((n) => n !== names.jpg).sort());
  createProofs({ dir: path.join(dir, "none") }).forget(1, new Set());
  console.log("proofs: ok");
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
process.exit(0);

/** The page's own files: light, kept, and never older than they are. And what is private is stored nowhere. A real bridge. */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { createFiles } from "./files.mjs";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "void-files-")), web = path.join(import.meta.dirname, "../web/matrix");
const UNPACK = { br: zlib.brotliDecompressSync, gzip: zlib.gunzipSync, undefined: (b) => b };
let proc, kernel;
try {
  // ---- By itself ----
  const built = path.join(dir, "dist"), files = createFiles({ built, typeOf: (f) => (f.endsWith(".js") ? "application/javascript; charset=utf-8" : "font/woff2") });
  const put = (name, text) => { fs.mkdirSync(path.dirname(path.join(built, name)), { recursive: true }); fs.writeFileSync(path.join(built, name), text); return path.join(built, name); };
  const ask = async (file, headers = {}) => { const r = await files.serve(new Request("http://x/", { headers }), file), raw = Buffer.from(await r.arrayBuffer()); return { status: r.status, how: r.headers.get("cache-control"), tag: r.headers.get("etag"), way: r.headers.get("content-encoding") ?? undefined, raw }; };
  const long = "const a = 1;\n".repeat(500), page = put("chat.js", long), chunk = put("kept/chunk-12345678.js", long);
  const all = { "accept-encoding": "gzip, deflate, br, zstd" };
  for (const [headers, way] of [[all, "br"], [{ "accept-encoding": "gzip" }, "gzip"], [{}, undefined], [{ "accept-encoding": "brew" }, undefined]]) {
    const r = await ask(page, headers);
    assert.deepEqual([r.way, UNPACK[r.way](r.raw).toString() === long, r.way ? r.raw.length < 300 : true], [way, true, true]);
  }
  assert.equal((await ask(chunk, all)).how, "private, max-age=31536000, immutable");
  const first = await ask(page, all);
  assert.equal(first.how, "private, no-cache", "asked again each time");
  const again = await ask(page, { ...all, "if-none-match": `"x", ${first.tag}` });
  assert.deepEqual([again.status, again.raw.length], [304, 0]);
  // Changed, also within the same second and with the same length: never the old one.
  put("chat.js", long.replaceAll("1", "2"));
  const now = await ask(page, { ...all, "if-none-match": first.tag });
  assert.deepEqual([now.status, UNPACK.br(now.raw).toString() === long.replaceAll("1", "2")], [200, true]);
  // What the build compressed is what is sent; what is small or packed already goes as it is.
  put("kept/chunk-12345678.js.br", zlib.brotliCompressSync("ahead"));
  assert.equal(UNPACK.br((await createFiles({ built, typeOf: () => "text/css" }).serve(new Request("http://x/", { headers: all }), chunk).then((r) => r.arrayBuffer()))).toString(), "ahead");
  for (const f of [put("small.js", "1"), put("font.woff2", long)]) assert.equal((await ask(f, all)).way, undefined);

  // ---- In Void ----
  const port = await new Promise((done) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const { port: p } = s.address(); s.close(() => done(p)); }); }), sid = "filestest000000000000000000000001";
  fs.writeFileSync(path.join(dir, "human_sessions.json"), JSON.stringify({ [sid]: { id: "owner", name: "Captain", role: "owner", kind: "human", auth: "automagik-id", expiresAt: Date.now() + 600_000 } }));
  fs.writeFileSync(path.join(dir, "secret"), "s");
  kernel = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => Response.json({ ok: true, objects: [], types: [], events: [], events_count: 0, words: "private ".repeat(400) }, { headers: { "Void-Guarded": "1" } }) });
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(VOID|ARCA|HC)_/.test(k)));
  proc = Bun.spawn([process.execPath, path.join(import.meta.dirname, "void-bridge.mjs")], { stdout: "ignore", stderr: "ignore", env: { ...env, HOME: dir, VOID_STATE_DIR: dir, VOID_BEINGS_DIR: path.join(dir, "beings"), VOID_PORT: String(port), VOID_HTTPS_PORT: "0", VOID_HOST: "127.0.0.1", VOID_KERNEL_URL: kernel.url.origin, VOID_KERNEL_TOKEN_FILE: path.join(dir, "secret"), VOID_EMPTY: "1", ARCA_VOID_DISABLE_WATCH: "1" } });
  /** Not fetch, which unpacks by itself. */
  const get = (route, headers = {}) => new Promise((done, failed) => { http.get({ host: "127.0.0.1", port, path: route, headers: { ...all, cookie: `void_session=${sid}`, ...headers } }, (r) => { const parts = []; r.on("data", (d) => { parts.push(d); if (/event-stream/.test(r.headers["content-type"])) { r.destroy(); done({ status: r.statusCode, h: r.headers, raw: d }); } }); r.on("end", () => done({ status: r.statusCode, h: r.headers, raw: Buffer.concat(parts) })); r.on("error", () => {}); }).on("error", failed); });
  for (const end = Date.now() + 60_000; (await get("/health").catch(() => null))?.status !== 200; await Bun.sleep(50)) assert.ok(proc.exitCode === null && Date.now() < end, "the bridge did not start");
  for (const [route, file] of [["/matrix/matrix.js", "matrix.js"], ["/matrix/matrix.css", "matrix.css"], ["/ds/tokens.css", "ds/tokens.css"], ["/vendor/xterm/xterm/lib/xterm.js", null], ...(fs.existsSync(path.join(web, "dist/chat.js")) ? [["/matrix/dist/chat.js", "dist/chat.js"], ["/matrix/dist/face.html", "dist/face.html"]] : [])]) {
    const r = await get(route), plain = file && fs.readFileSync(path.join(web, file));
    assert.deepEqual([r.status, r.h["cache-control"], r.h["content-encoding"], r.h.vary], [200, "private, no-cache", "br", "Accept-Encoding"], route);
    if (plain) assert.ok(UNPACK.br(r.raw).equals(plain) && r.raw.length < plain.length / 1.5, route);
    const same = await get(route, { "if-none-match": r.h.etag });
    assert.deepEqual([same.status, same.raw.length, same.h["content-security-policy"]], [304, 0, r.h["content-security-policy"]], route);
  }
  const kept = path.join(web, "dist/kept");
  if (fs.existsSync(kept)) {
    const some = fs.readdirSync(kept).filter((f) => !f.endsWith(".br"));
    assert.ok(some.length > 10 && some.every((f) => /-[0-9a-z]{8}\.\w+$/.test(f)), "in this folder every name carries its content");
    assert.match((await get(`/matrix/dist/kept/${some[0]}`)).h["cache-control"], /immutable/);
  }
  // What is somebody's: compressed on its way, stored by no browser and no proxy, and it has no tag to be asked for again.
  for (const route of ["/matrix", "/matrix/index.html", "/api/kernel/world", "/api/things", "/api/canvas", "/api/matrix/world", "/api/copilot", "/api/spaces", "/api/phone", "/auth/session"]) {
    const r = await get(route), how = r.h["cache-control"] ?? "";
    assert.ok(!/max-age=[1-9]|immutable|public/.test(how), `${route}: ${how}`);
    if (route.startsWith("/api/") || route === "/matrix") assert.match(how, /no-store/, route);
    if (route.startsWith("/api/")) assert.equal(r.h.etag, undefined, route);
  }
  const world = await get("/api/kernel/world");
  assert.deepEqual([world.h["content-encoding"], JSON.parse(UNPACK.br(world.raw)).words.length], ["br", 3200]);
  assert.equal((await get("/api/kernel/world", { "accept-encoding": "identity" })).h["content-encoding"], undefined);
  const line = await get("/api/matrix/events?client_id=x");
  assert.deepEqual([line.h["content-encoding"], line.raw.toString().startsWith("data: ") || line.raw.toString().startsWith(":")], [undefined, true], "live news is not held back");
  console.log("files: ok");
} finally {
  proc?.kill("SIGKILL"); kernel?.stop(true);
  fs.rmSync(dir, { recursive: true, force: true });
}
process.exit(0);

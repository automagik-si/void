/**
 * The page's own files, as light as they can be. What the build names after its content (dist/kept/) a browser keeps for good
 * and never asks for again. Everything else it keeps, too, but asks each time whether it is still the same (ETag), so a
 * changed file is there with the next load. All of it goes compressed: what is built was compressed ahead, the rest once,
 * when it is first asked for. These files are the program and nobody's own. What is private (cards, words, sessions)
 * goes compressed and is stored nowhere: see `lighten`.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";

const TEXT = /^(text\/|application\/(javascript|json|manifest\+json)|image\/svg)/, SMALL = 1024; // below this a packet is a packet
const br = promisify(zlib.brotliCompress), gz = promisify(zlib.gzip), Q = zlib.constants.BROTLI_PARAM_QUALITY;
const PACK = { br: (raw) => br(raw, { params: { [Q]: 5 } }), gzip: (raw) => gz(raw, { level: 6 }) };
/** What this browser unpacks, the better one first. */
const packing = (req) => { const says = req.headers.get("accept-encoding") ?? ""; return ["br", "gzip"].find((p) => new RegExp(`(^|,)\\s*${p}\\s*(,|$)`).test(says)) ?? null; };

/** `built`: the folder of the build. In its `kept/` are the files whose name changes with what is in them. */
export function createFiles({ built, typeOf }) {
  const kept = path.join(built, "kept") + path.sep;
  const known = new Map(); // path -> { was, tag, br?, gzip? }
  function look(file) {
    const s = fs.statSync(file), was = `${s.mtimeMs} ${s.size} ${s.ino}`;
    let one = known.get(file);
    if (one?.was !== was) known.set(file, (one = { was, size: s.size, tag: `W/"${crypto.createHash("sha256").update(fs.readFileSync(file)).digest("base64url").slice(0, 27)}"` }));
    return one;
  }
  /** Compressed ahead by the build, or now and only once. */
  function packed(file, one, way) {
    return (one[way] ??= (async () => {
      if (way === "br" && file.startsWith(built + path.sep) && fs.existsSync(`${file}.br`)) return fs.promises.readFile(`${file}.br`);
      return PACK[way](await fs.promises.readFile(file));
    })().catch((err) => { one[way] = undefined; throw err; }));
  }
  return {
    /** A file of the page. The caller has checked that it may be asked for. */
    async serve(req, file, more = {}) {
      const one = look(file), type = typeOf(file), headers = { "Content-Type": type, ETag: one.tag, Vary: "Accept-Encoding", "Cache-Control": file.startsWith(kept) ? "private, max-age=31536000, immutable" : "private, no-cache", ...more };
      if ((req.headers.get("if-none-match") ?? "").split(",").some((t) => t.trim() === one.tag)) return new Response(null, { status: 304, headers });
      const way = TEXT.test(type) && one.size > SMALL ? packing(req) : null;
      return way ? new Response(await packed(file, one, way), { headers: { ...headers, "Content-Encoding": way } }) : new Response(Bun.file(file), { headers });
    },
    /** An answer that is made for this one request: compressed on its way, and stored by nobody, also when it does not say so itself. */
    async lighten(req, res) {
      const made = /^(text\/html|application\/json)/.test(res?.headers.get("content-type") ?? "");
      if (made && !["cache-control", "etag", "last-modified"].some((h) => res.headers.has(h))) res.headers.set("Cache-Control", "no-store");
      if (!made || !res.body || req.method !== "GET" || res.headers.has("content-encoding")) return res;
      const way = packing(req);
      if (!way) return res;
      const raw = new Uint8Array(await res.arrayBuffer()), headers = new Headers(res.headers);
      if (raw.length <= SMALL) return new Response(raw, { status: res.status, headers });
      headers.delete("content-length");
      headers.set("Content-Encoding", way);
      headers.append("Vary", "Accept-Encoding");
      return new Response(await PACK[way](raw), { status: res.status, headers });
    },
  };
}

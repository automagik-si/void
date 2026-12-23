/**
 * Proofs of delivery: what a person can look at or try to see that a piece of work is really there. A picture or a short
 * video is copied here, so it stays when the agent's own folder goes, and is served by its name alone. A page has to answer.
 */
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const MB = 1024 * 1024;
const starts = (hex) => (b) => b.subarray(0, hex.length / 2).toString("hex") === hex;
/** What a file really is, by its first bytes and never by its name. */
const TYPES = [
  { ext: "png", as: "image", type: "image/png", is: starts("89504e470d0a1a0a") },
  { ext: "jpg", as: "image", type: "image/jpeg", is: starts("ffd8ff") },
  { ext: "webp", as: "image", type: "image/webp", is: (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP" },
  { ext: "mp4", as: "video", type: "video/mp4", is: (b) => b.toString("latin1", 4, 8) === "ftyp" },
  { ext: "webm", as: "video", type: "video/webm", is: (b) => starts("1a45dfa3")(b) && b.toString("latin1", 0, 64).includes("webm") },
];
const MOST = { image: 8 * MB, video: 40 * MB };
const NAME = /^[0-9a-f]{32}\.(png|jpg|webp|mp4|webm)$/;
const HERE = "http://void.invalid";
const no = (message, status = 400) => ({ ok: false, status, error: "bad_proof", message });

/** `self`: where this Void answers on this computer. */
export function createProofs({ dir, self, fetch: ask = fetch, patience = 5000 }) {
  /** Its address when it may be shown: https, or a page of this Void (`/…`). Null: a server of this computer ends with who runs it. */
  function addressOf(url) {
    const u = typeof url === "string" ? URL.parse(url, HERE) : null;
    if (u?.origin === HERE) return url.startsWith("/") ? `${self}${u.pathname}${u.search}` : null;
    return u?.protocol === "https:" && !/^(localhost|.*\.localhost|127\.[\d.]+|0\.0\.0\.0|\[::1?\])$/.test(u.hostname) ? u.href : null;
  }
  async function answers(url) {
    const address = addressOf(url);
    if (!address) return false;
    const own = url.startsWith("/");
    if (own && ["/", "/matrix"].includes(new URL(address).pathname)) return true; // the canvas itself
    try {
      const r = await ask(address, { signal: AbortSignal.timeout(patience), redirect: own ? "manual" : "follow" });
      void r.body?.cancel().catch(() => {});
      // One that asks who you are is there. This Void asks that for every address, also where there is nothing.
      return own ? r.status === 200 : r.status < 400 || r.status === 401 || r.status === 403;
    } catch { return false; }
  }

  function copy(file) {
    if (typeof file !== "string" || !path.isAbsolute(file)) return no("file is the whole path of a picture or a video on this computer.");
    let fd;
    try {
      fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NONBLOCK);
      const stat = fs.fstatSync(fd), first = Buffer.alloc(64);
      if (!stat.isFile()) return no("That is not a file.");
      fs.readSync(fd, first, 0, 64, 0);
      const kind = TYPES.find((t) => t.is(first));
      if (!kind) return no("A proof is a png, jpg or webp picture, or an mp4 or webm video.");
      if (stat.size > MOST[kind.as]) return no(`It is too large: a picture has at most ${MOST.image / MB} MB, a video ${MOST.video / MB}.`);
      const bytes = fs.readFileSync(fd), name = `${createHash("sha256").update(bytes).digest("hex").slice(0, 32)}.${kind.ext}`;
      fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      const to = path.join(dir, name), half = `${to}.${process.pid}.half`;
      fs.writeFileSync(half, bytes, { mode: 0o600 });
      fs.renameSync(half, to);
      return { ok: true, [kind.as]: name };
    } catch (err) { return no(err.code === "ENOENT" ? "There is no such file." : `It can not be read: ${err.code ?? err.message}`); } finally { if (fd !== undefined) fs.closeSync(fd); }
  }

  return {
    answers,
    async take({ file, url }) {
      if ((file === undefined) === (url === undefined)) return no("Give either a file or a url.");
      if (file !== undefined) return copy(file);
      if (!addressOf(url)) return no("url is https, or a page of this Void that begins with /. A server you started yourself ends with you: hand in a picture or a video of it.");
      return (await answers(url)) ? { ok: true, url } : no("That page does not answer.");
    },
    /** One file by its name; a video is asked for in pieces. */
    serve(name, req) {
      const kind = NAME.test(name) && TYPES.find((t) => name.endsWith(`.${t.ext}`)), file = kind && Bun.file(path.join(dir, name));
      if (!file || !fs.existsSync(path.join(dir, name))) return new Response("Not here", { status: 404 });
      const headers = { "Content-Type": kind.type, "X-Content-Type-Options": "nosniff", "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "private, max-age=86400", "Accept-Ranges": "bytes" };
      const [, from, to] = /^bytes=(\d+)-(\d*)$/.exec(req.headers.get("range") ?? "") ?? [];
      if (from === undefined) return new Response(file, { headers });
      const start = Number(from), end = Math.min(to ? Number(to) : Infinity, file.size - 1);
      if (start > end) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${file.size}` } });
      return new Response(file.slice(start, end + 1), { status: 206, headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${file.size}` } });
    },
    /** Those that are older than `before` (ms) go, unless something still shows them. */
    forget(before, shown) {
      if (!fs.existsSync(dir)) return;
      for (const name of fs.readdirSync(dir)) if (!shown.has(name) && fs.statSync(path.join(dir, name)).mtimeMs < before) fs.rmSync(path.join(dir, name), { force: true });
    },
  };
}

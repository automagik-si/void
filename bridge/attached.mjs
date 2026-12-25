/**
 * Files that go along with what the owner writes. `hc put` brings each one beside the terminal it is for, on that terminal's own
 * computer, and there `hc` keeps it as long as the terminal lives. Void holds a file only between the browser and `hc`, in a
 * folder of its own that nobody else reads, and opens none. Words go only when all their files are there (void-bridge.mjs).
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { kindOf } from "../plugins/omni/words.mjs";
import { MOST, TOO_LARGE } from "../web/app/src/attached.ts";

const FORGET = 60 * 60_000; // a file whose words never came, because the browser is gone
const PATIENCE = 60_000; // how long words wait for `hc`; it goes on, and the next try finds what it did
const SPARE = 1024 ** 3; // stays free on the disk
/** What a browser shows as a picture and never as a page. All else is only ever saved. */
const SHOWN = { png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", gif: "image/gif", webp: "image/webp", avif: "image/avif" };

const fail = (status, error, message, more) => ({ ok: false, status, error, message, ...more });
const endingOf = (name) => /\.([a-z0-9]{1,8})$/i.exec(name)?.[1].toLowerCase() ?? "";
/** The name as people read it: no folders, nothing a terminal obeys or that turns text round, no point at its start. */
export function nameOf(given) {
  const clean = String(given ?? "").normalize("NFC").split(/[\\/]/).at(-1).replace(/[\p{Cc}\p{Cf}\p{Co}\p{Cs}\p{Zl}\p{Zp}]/gu, "").replace(/\s+/g, " ").replace(/^[\s.]+/, "").trim();
  const ending = endingOf(clean), stem = [...(ending ? clean.slice(0, -ending.length - 1) : clean)].slice(0, 80).join("").trim() || "file";
  return ending ? `${stem}.${ending}` : stem;
}
/** The same on a disk and in a terminal: letters, numbers, and nothing that means something there. */
const plain = (name) => name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^A-Za-z0-9.-]+/g, "_").replace(/^[-_.]+(?=.)/, "") || "file";

const WHY = {
  not_found: "Its terminal is closed, so no file reaches it.", finished: "Its terminal is closed, so no file reaches it.",
  unavailable: "Its computer does not answer right now. Try again in a moment.", no_copilot: "No copilot is on board.",
};

export function createAttached({ dir, statfs = fs.promises.statfs, patience = PATIENCE, now = Date.now }) {
  const waiting = new Map(); // id -> { id, by, name, folder, file, since, going, landed: { at, path } }
  fs.rmSync(dir, { recursive: true, force: true }); // of a Void that ended meanwhile
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  let last = Promise.resolve();

  const clear = (folder) => fs.rmSync(folder, { recursive: true, force: true });
  function drop(id, human) {
    const f = waiting.get(id);
    if (!f || f.by !== human.id) return false;
    waiting.delete(id);
    clear(f.folder);
    return true;
  }
  const old = setInterval(() => { for (const f of waiting.values()) if (now() - f.since > FORGET) { waiting.delete(f.id); clear(f.folder); } }, 5 * 60_000);
  old.unref?.();

  /** Takes a file from the browser as it comes, piece by piece. */
  async function take(req, given, human) {
    const size = Number(req.headers.get("content-length")) || 0, large = () => fail(413, "too_large", TOO_LARGE);
    if (size > MOST) return large();
    const disk = await statfs(dir).catch(() => null);
    if (disk && disk.bavail * disk.bsize - MOST < SPARE) return fail(507, "no_room", "The computer of this Void has too little room left for files.");
    const id = `f_${crypto.randomBytes(16).toString("hex")}`, name = nameOf(given), folder = path.join(dir, id), file = path.join(folder, plain(name));
    fs.mkdirSync(folder, { mode: 0o700 });
    let came = 0, out;
    try {
      out = await fs.promises.open(file, "wx", 0o600);
      for await (const part of req.body ?? []) {
        came += part.length;
        if (came > MOST) break;
        await out.appendFile(part);
      }
    } catch { came = -1; } finally { await out?.close().catch(() => {}); }
    if (came > MOST || came < size || came < 0 || req.signal?.aborted) {
      clear(folder);
      return came > MOST ? large() : fail(400, "cut_off", "It did not arrive whole. Try again.");
    }
    waiting.set(id, { id, by: human.id, name, folder, file, since: now(), going: null, landed: null });
    return { ok: true, id, name };
  }

  /**
   * Brings the files of one message beside a terminal, in their order. `at()`: its address now. `put(file)`: { ok, path, at } or
   * { ok: false, kind }. What is there already is not brought again, so a second try goes on where the first one stopped.
   */
  async function land(ids, human, { at, put }) {
    const all = ids.map((id) => waiting.get(id)), missing = (f) => f?.by !== human.id || (f.landed && f.landed.at !== at());
    const gone = ids.filter((_, i) => missing(all[i]));
    if (gone.length) return fail(410, "files_gone", "The files have to be sent again.", { gone });
    for (const f of all) {
      f.since = now();
      f.going ??= put(f.file).then((r) => {
        if (r.ok) { f.landed = { at: r.at, path: r.path }; clear(f.folder); } else f.going = null;
        return r;
      });
      let late;
      const r = await Promise.race([f.going, new Promise((go) => { late = setTimeout(go, patience, null); })]).finally(() => clearTimeout(late));
      if (!r) return fail(504, "slow", "The files take longer than usual. Try again in a moment.");
      if (!r.ok) return r.kind === "too_large" ? fail(413, "too_large", TOO_LARGE) : fail(502, r.kind || "failed", WHY[r.kind] ?? "The files did not get through. Try again.");
    }
    return {
      ok: true, files: all.map(({ id, name, landed }) => {
        const kind = Bun.file(name).type.split("/")[0], far = landed.at.includes("/");
        // `words`: what the agent reads of it, as of a picture from WhatsApp. On another computer only that one can read it.
        return { id, name, ...(SHOWN[endingOf(name)] && !far && { picture: true }), ...(!far && { path: landed.path }), words: `${kindOf(["image", "video"].includes(kind) ? kind : "document")} ${landed.path}` };
      }),
    };
  }

  /** `sent`: one of what `land` gave, out of a message of this person's own. */
  function show(sent) {
    let there = false;
    try { there = Boolean(sent?.path) && fs.lstatSync(sent.path).isFile(); } catch { /* it went with its terminal */ }
    if (!there) return new Response("Not here", { status: 404 });
    const type = SHOWN[endingOf(sent.name)];
    return new Response(Bun.file(sent.path), { headers: {
      "Content-Type": type ?? "application/octet-stream", "Content-Disposition": `${type ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(sent.name).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16)}`)}`,
      "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "sandbox; default-src 'none'", "Cross-Origin-Resource-Policy": "same-origin", "Cache-Control": "private, max-age=86400",
    } });
  }

  return {
    take, drop, land, show,
    /** The words went, and these with them. */
    sent: (ids, human) => { for (const id of ids) drop(id, human); },
    /** One message after the other: words that come while files are on their way do not overtake them. `using` gives the turn back. */
    async turn() {
      const before = last;
      let done;
      last = new Promise((go) => { done = go; });
      await before;
      return { [Symbol.dispose]: () => done() };
    },
    close: () => clearInterval(old),
  };
}

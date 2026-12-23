/**
 * What stands in an answer besides words: drawings, compiled as faces are (face-compile.mjs), and pictures and films from
 * a file, copied as proofs are (proofs.mjs). Both are found only in what the copilot itself wrote, as it writes it. A page
 * asks for a block by its key and can name neither a file nor a text of its own. What was found is kept, for cards that stay.
 */
import fs from "node:fs";
import path from "node:path";
import { cardLines, idOf, read } from "../web/app/src/said.ts";
import { startOf } from "../web/app/src/start-of.ts";
import { asFace, compileFace } from "./face-compile.mjs";
import { createProofs } from "./proofs.mjs";

const MOST = 400; // blocks that are kept
const MOST_IN_ONE = 24; // in one answer

/** `manages(human)`: who may see what stands on a card; `owns(human)`: whose conversation it is. `said(id)`: what the copilot said in that message. `draw(lines)`: the canvas (canvas.mjs, apply). */
export function createAnswers({ stateDir, manages = () => true, owns = manages, said = () => null, draw = () => ({ changed: [] }), compile = (text) => compileFace(asFace(text)) }) {
  const dir = path.join(stateDir, "answers"), list = path.join(dir, "blocks.json");
  const files = createProofs({ dir, self: "http://127.0.0.1" });
  let blocks = {}; // key -> { draw: text } or { image } or { video }, the oldest first
  try { blocks = JSON.parse(fs.readFileSync(list, "utf8")); } catch { /* there is none yet */ }
  const made = new Map(); // key -> Promise<{ code } | { image } | { video } | { error }>
  const names = new Map(); // key -> how the block is called when it does not work
  const told = new Set();

  function keep(key, block) {
    delete blocks[key];
    blocks[key] = block;
    const keys = Object.keys(blocks);
    for (const old of keys.slice(0, Math.max(0, keys.length - MOST))) delete blocks[old];
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(`${list}.next`, JSON.stringify(blocks), { mode: 0o600 });
    fs.renameSync(`${list}.next`, list);
  }
  function make(part) {
    if (made.has(part.key)) return;
    names.set(part.key, part.t === "draw" ? "a drawing" : `the picture ${part.file}`);
    made.set(part.key, (async () => {
      if (part.t === "draw") {
        const out = await compile(part.text);
        if (out.code) keep(part.key, { draw: part.text });
        return out;
      }
      const { ok, message, image, video } = await files.take({ file: part.file });
      if (!ok) return { error: message.replace("A proof is", "It has to be") };
      keep(part.key, image ? { image } : { video });
      return image ? { image } : { video };
    })());
  }

  return {
    /** The words so far. A block is made as soon as it is whole. */
    hear(text, writing = false) {
      if (!/draw|!\[/.test(text)) return [];
      const said = read(text, writing), parts = [said, ...said.cards].flatMap((s) => s.parts).filter((p) => (p.t === "draw" || p.t === "shot") && !p.open).slice(0, MOST_IN_ONE);
      parts.forEach(make);
      return parts;
    },
    /** One line for each block of a finished answer that did not work, each said once. */
    async troubles(text) {
      const out = [];
      for (const { key } of this.hear(text)) {
        const { error } = await made.get(key);
        if (!error || told.has(key)) continue;
        told.add(key);
        out.push(`${names.get(key)} in your answer does not work: ${error}`);
      }
      return out;
    },
    /** A drawing that compiled can still fail when it runs. A page says so; it is believed only about a block that is known. */
    failed({ key, why } = {}) {
      if (!names.has(key) || told.has(key) || typeof why !== "string") return null;
      told.add(key);
      return `${names.get(key)} in your answer does not work: ${why.replace(/\s+/g, " ").slice(0, 300)}`;
    },
    /** The /api/answer routes. `onTrouble` hears the one line. */
    async handleHttp(req, url, { human = null, onTrouble = () => {} } = {}) {
      const at = /^\/api\/answer\/(?:(file)\/)?([\w.-]+)$/.exec(url.pathname);
      if (!at) return null;
      if (!manages(human)) return new Response("Not here", { status: 404 });
      if (at[1]) return req.method === "GET" ? files.serve(at[2], req) : null;
      // Both speak to the copilot or for it: nobody else's page may.
      if (["bad", "keep"].includes(at[2]) && req.method === "POST" && !owns(human)) return new Response("Not here", { status: 404 });
      if (at[2] === "bad" && req.method === "POST") {
        const line = this.failed((await req.json().catch(() => null)) || {});
        if (line) onTrouble(line);
        return Response.json({ ok: true });
      }
      if (at[2] === "keep" && req.method === "POST") {
        const { message, x, y, w } = (await req.json().catch(() => null)) || {}, text = said(message);
        const place = [x, y, w].every(Number.isFinite) ? { x, y, w } : undefined; // a phone names none: then it gets a free one
        if (!text) return Response.json({ ok: false }, { status: 400 });
        // The words are those of the message, never those of the page. What it is called is how it begins.
        const name = startOf(text).slice(0, 60) || "An answer", id = `${idOf(name)}-${String(message).slice(-4)}`;
        const words = text.replace(/^::\s*beside\b.*\n?/gm, "");
        const lines = cardLines(name, words, place, id).map((l) => JSON.stringify(l)).join("\n");
        return Response.json({ ok: draw(lines).changed.length > 0, id });
      }
      if (req.method !== "GET") return null;
      const kept = Object.hasOwn(blocks, at[2]) ? blocks[at[2]] : null;
      if (!made.has(at[2]) && kept) made.set(at[2], kept.draw ? compile(kept.draw) : Promise.resolve(kept));
      const one = await made.get(at[2]);
      return one ? Response.json(one, { headers: { "Cache-Control": "no-store" } }) : new Response("Not here", { status: 404 });
    },
  };
}

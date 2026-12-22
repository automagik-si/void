/**
 * The canvas: what copilots deployed, each thing at its own coordinates. It is permanent. It does not depend on
 * the chat, on the copilot that drew it, or on a page being open.
 *
 * What a drawing means is in web/app/src/protocol.ts, which the page uses too, so a reply that is still being
 * written shows exactly what is kept once it ends.
 */

import fs from "node:fs";
import path from "node:path";
import { applyPatches, CARD_WIDTH, FAR_AWAY, freeSpot, readReply, START, titleOf } from "../web/app/src/protocol.ts";

const MAX_CARDS = 400;
const MAX_CARD_BYTES = 400_000;
const fail = (status, error, message) => ({ ok: false, status, error, message });
const isPlace = (n) => Number.isFinite(n) && Math.abs(n) <= FAR_AWAY;

/** Words on a card, for a copilot that wants to know what stands there without its whole description. */
function wordsOf(spec, max = 280) {
  const words = [];
  const walk = (v) => {
    if (typeof v === "string") words.push(v);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const el of Object.values(spec.elements || {})) {
    for (const key of ["title", "text", "label", "content", "message", "items", "rows"]) walk(el?.props?.[key]);
  }
  const text = words.join(" · ").replace(/\s+/g, " ");
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

export function createCanvas({ stateDir, onEvent = () => {}, avoid = () => [], now = () => new Date().toISOString() }) {
  const file = path.join(stateDir, "canvas.json");
  const removedFile = path.join(stateDir, "canvas-removed.jsonl");
  let state = { cards: [], current: null };
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(saved.cards)) state = { cards: saved.cards, current: saved.current || null };
  } catch (err) {
    // A file that cannot be read is kept: starting empty must never overwrite what was deployed.
    if (err.code !== "ENOENT") try { fs.renameSync(file, `${file}.unreadable-${Date.now()}`); } catch {}
  }

  const find = (id) => state.cards.find((c) => c.id === id);
  const titled = (c) => ({ ...c, title: c.title || titleOf(c.id, c.spec) });

  function save() {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(`${file}.next`, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(`${file}.next`, file);
  }

  function keepRemoved(cards) {
    if (cards.length) fs.appendFileSync(removedFile, cards.map((c) => `${JSON.stringify({ ...c, removed_at: now() })}\n`).join(""), { mode: 0o600 });
  }

  /** A finished reply: what it drew is kept. Returns what changed. */
  function apply(text, by = null) {
    const { patches } = readReply(String(text || ""));
    if (!patches.length) return { changed: [], removed: [] };
    const before = new Map(state.cards.map((c) => [c.id, c]));
    const next = applyPatches({ ...START, cards: state.cards, current: state.current }, patches, avoid());
    const changed = [];
    const cards = [];
    for (const card of next.cards) {
      const old = before.get(card.id);
      const json = JSON.stringify(card);
      if (old && json === JSON.stringify(old)) { cards.push(old); continue; }
      if (json.length > MAX_CARD_BYTES || (!old && cards.length >= MAX_CARDS)) { if (old) cards.push(old); continue; }
      const kept = { ...card, by: old?.by || by, created_at: old?.created_at || now(), updated_at: now() };
      cards.push(kept);
      changed.push(kept);
    }
    const removed = state.cards.filter((c) => !next.cards.some((n) => n.id === c.id));
    keepRemoved(removed);
    const moved = state.current !== next.current;
    state = { cards, current: next.current };
    if (changed.length || removed.length || moved) save();
    const towed = changed.filter((c) => { const old = before.get(c.id); return old && (old.x !== c.x || old.y !== c.y); }).map((c) => c.id);
    const look = next.look && (!next.look.card || find(next.look.card)) ? next.look : null;
    if (changed.length || removed.length || look) {
      onEvent({ type: "canvas", changed: changed.map(titled), removed: removed.map((c) => c.id), look, towed });
    }
    return { changed: changed.map((c) => c.id), removed: removed.map((c) => c.id) };
  }

  /** `towed`: a copilot did it, so its ship is seen carrying the card. */
  function change(id, patch, towed = false) {
    const card = find(id);
    if (!card) return fail(404, "not_found", "There is no such card on the canvas.");
    Object.assign(card, patch);
    save();
    onEvent({ type: "canvas", changed: [titled(card)], removed: [], look: null, towed: towed ? [id] : [] });
    return { ok: true, card: titled(card) };
  }

  function move({ id, x, y, w } = {}, towed = false) {
    if (![x, y].every(isPlace)) return fail(400, "bad_position", "That is not a place on the canvas.");
    const width = Number.isFinite(w) ? { w: Math.round(Math.min(CARD_WIDTH.max, Math.max(CARD_WIDTH.min, w))) } : {};
    return change(id, { x: Math.round(x), y: Math.round(y), ...width }, towed);
  }

  /** A page tells how tall a card came out, so that the next one is not put on top of it. */
  function measure({ id, h } = {}) {
    const card = find(id);
    if (!card || !Number.isFinite(h) || h < 20 || h > 20_000) return fail(400, "bad_size", "That is not the size of a card.");
    if (Math.abs(card.h - h) < 8) return { ok: true, card: titled(card) };
    return change(id, { h: Math.round(h) });
  }

  function remove({ id } = {}) {
    const card = find(id);
    if (!card) return fail(404, "not_found", "There is no such card on the canvas.");
    keepRemoved([card]);
    state = { cards: state.cards.filter((c) => c !== card), current: state.current === id ? null : state.current };
    save();
    onEvent({ type: "canvas", changed: [], removed: [id], look: null });
    return { ok: true, removed: id };
  }

  /** Flies every open page to a card or to a place. */
  function show({ id, x, y } = {}) {
    const look = id ? { card: String(id) } : { x: Math.round(x), y: Math.round(y) };
    if (id ? !find(id) : ![x, y].every(isPlace)) return fail(404, "not_found", "Give the id of a card on the canvas, or x and y.");
    onEvent({ type: "canvas", changed: [], removed: [], look });
    return { ok: true, look };
  }

  const summary = (c) => ({ id: c.id, title: titled(c).title, x: c.x, y: c.y, w: c.w, h: c.h, by: c.by, updated_at: c.updated_at, words: wordsOf(c.spec) });
  const OPS = {
    canvas: (p) => {
      if (!p.id) return { ok: true, cards: state.cards.map(summary) };
      const card = find(p.id);
      return card ? { ok: true, card: titled(card) } : fail(404, "not_found", "There is no such card on the canvas.");
    },
    canvas_show: show,
    canvas_move: (p) => move(p, true),
    canvas_remove: remove,
  };

  return {
    list: () => state.cards.map(titled),
    apply,
    /** A free spot for something of this size, near a card when one is named. The answer is its top left corner. */
    spot(w, h, near = null) {
      const taken = [...avoid(), ...state.cards];
      const by = near && find(near);
      if (!by) return freeSpot(taken, w, h);
      const cx = Math.round((by.x + by.w / 2) / 40) * 40, cy = Math.round((by.y + by.h / 2) / 40) * 40;
      const at = freeSpot(taken.map((b) => ({ ...b, x: b.x - cx, y: b.y - cy })), w, h);
      return { x: at.x + cx, y: at.y + cy };
    },
    /** The canvas_* operations of void_view. Null when it is not one of them. */
    tool: (op, params) => (Object.hasOwn(OPS, op) ? OPS[op](params || {}) : null),
    /** The /api/canvas routes. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {} } = {}) {
      const action = /^\/api\/canvas(?:\/(move|measure|remove))?$/.exec(url.pathname);
      if (!action) return null;
      let out;
      if (!action[1]) {
        if (req.method !== "GET") return null;
        out = { ok: true, cards: state.cards.map(titled) };
      } else {
        if (req.method !== "POST") return null;
        const body = (await req.json().catch(() => null)) || {};
        out = { move, measure, remove }[action[1]](body);
      }
      const { status = 200, ...rest } = out;
      return Response.json(rest, { status, headers: corsHeaders });
    },
  };
}

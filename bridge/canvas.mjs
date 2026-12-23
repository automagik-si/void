/**
 * The canvas: what copilots deployed, each thing at its own coordinates. It is permanent. It does not depend on
 * the chat, on the copilot that drew it, or on a page being open.
 *
 * What a drawing means is in web/app/src/protocol.ts, which the page uses too, so a reply that is still being
 * written shows exactly what is kept once it ends.
 */

import { isOwner, manages } from "./roles.mjs";
import fs from "node:fs";
import path from "node:path";
import { applyPatches, CARD_WIDTH, FAR_AWAY, freeSpot, START, titleOf } from "../web/app/src/protocol.ts";
import { drawsOf } from "../web/app/src/said.ts";
import { areaOf, headOf, PLACE, placesFor, QUEUE, roomIn, same, stack } from "../web/app/src/queue.ts";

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

export function createCanvas({ stateDir, onEvent = () => {}, avoid = () => [], author = () => null, now = () => new Date().toISOString(), hidden = () => false, onBack = () => {} }) {
  const file = path.join(stateDir, "canvas.json");
  const removedFile = path.join(stateDir, "canvas-removed.jsonl");
  let state = { cards: [], current: null, queue: null }; // queue: where the places of the projects begin, once there was one, and where each is
  try {
    const saved = JSON.parse(fs.readFileSync(file, "utf8"));
    if (Array.isArray(saved.cards)) state = { cards: saved.cards, current: saved.current || null, queue: isPlace(saved.queue?.x) && isPlace(saved.queue?.y) ? { ...saved.queue, projects: saved.queue.projects ?? [] } : null };
  } catch (err) {
    // A file that cannot be read is kept: starting empty must never overwrite what was deployed.
    if (err.code !== "ENOENT") try { fs.renameSync(file, `${file}.unreadable-${Date.now()}`); } catch {}
  }

  let view = null; // what the owner sees of the canvas now: {x, y, w, h}. The page of theirs that moved last says it.
  const places = new Map(); // card id -> where a page already draws it while its reply is being written
  const find = (id) => state.cards.find((c) => c.id === id);
  const titled = (c) => ({ ...c, title: c.title || titleOf(c.id, c.spec) });
  /** A card that shows a thing only the owner may know of (`hidden` says which): nobody else gets it or touches it. */
  const secret = (c) => Object.values(c?.spec.elements ?? {}).some((e) => e?.type === "Thing" && hidden(e.props?.id));
  const open = (queue) => queue && { x: queue.x, y: queue.y }; // what the projects are called is the owner's
  /** Events go out twice: as they are, and without a word of those cards. `gone` are the cards taken away. */
  const emit = (evt, gone = []) => {
    const theirs = new Set([...gone, ...state.cards].filter(secret).map((c) => c.id));
    onEvent(evt, {
      ...evt,
      changed: evt.changed.filter((c) => !theirs.has(c.id)),
      removed: evt.removed.filter((id) => !theirs.has(id)),
      look: theirs.has(evt.look?.card) ? null : evt.look,
      ...(evt.queue && { queue: open(evt.queue) }),
      ...(evt.towed && { towed: evt.towed.filter((id) => !theirs.has(id)) }),
    });
  };

  function save() {
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(`${file}.next`, JSON.stringify(state), { mode: 0o600 });
    fs.renameSync(`${file}.next`, file);
  }

  // ---- The queues of work (web/app/src/queue.ts). A card in one has its number among all of them as `queue`, and its `project`. One that somebody took
  // out is `loose`: it stays where it was put. ----
  const inLine = () => state.cards.filter((c) => c.queue !== undefined).sort((a, b) => a.queue - b.queue);
  const around = () => [...avoid(), ...state.cards.filter((c) => c.queue === undefined)];
  /** What no new card may cover. */
  const kept = () => (state.queue ? [...avoid(), ...state.queue.projects.map(areaOf)] : avoid());
  const nameOf = (c) => c.project ?? "Other";
  /** Where each project is that has a card here, also `more`; those in front of the queue first. */
  function placesNow(more = []) {
    const names = [...new Set([...inLine().map(nameOf), ...state.cards.flatMap((c) => c.project ?? []), ...more])];
    let at = state.queue;
    if (!at && names.length) { // in sight when there is room, with its upper edge
      const { x, y } = freeSpot(around(), PLACE.w, Math.min(PLACE.h, view?.h ?? PLACE.h), view);
      at = { x: x + QUEUE.aside, y, projects: [] };
    }
    return at && { ...at, projects: placesFor(at, names, [...avoid(), ...state.cards.filter((c) => c.queue === undefined && !c.project)]) };
  }
  /** Makes a change and closes the queues up behind it. The pages hear once of all that moved, and of `also`. */
  function settle(make, { also = [], towed = [], removed = [] } = {}) {
    const place = (c) => `${c.x} ${c.y} ${c.w} ${c.queue} ${c.project}`, before = new Map(state.cards.map((c) => [c.id, place(c)])), row = JSON.stringify(state.queue);
    make();
    const line = inLine();
    state.queue = placesNow();
    if (line.length) {
      const { spots } = stack(line, state.queue, around());
      line.forEach((c, n) => { const { x, y } = spots.get(c.id); Object.assign(c, { x, y, w: QUEUE.w, queue: n }); });
    }
    const changed = state.cards.filter((c) => also.includes(c.id) || before.get(c.id) !== place(c));
    if (!changed.length && !removed.length && row === JSON.stringify(state.queue)) return;
    save();
    emit({ type: "canvas", changed: changed.map(titled), removed: removed.map((c) => c.id), look: null, queue: state.queue, ...(also.length && { towed }) }, removed);
  }
  /** These things' cards are the queues now, front first. */
  function line({ line: things, projects }) {
    const cards = things.map(cardOf).filter((c) => c && !c.loose);
    for (const id of things) { const c = cardOf(id); if (c) c.project = projects[id]; }
    settle(() => { for (const c of state.cards) { const n = cards.indexOf(c); if (n < 0) delete c.queue; else c.queue = n; } });
  }
  /** Whether the middle of a card is on the queue of its project: put down there it goes back into it. */
  function amongThem({ x, y, w, h, project }) {
    const at = state.queue?.projects.find((p) => same(p.name, project)), midX = x + w / 2, midY = y + h / 2;
    return Boolean(at) && midX > at.x && midX < at.x + QUEUE.w && midY > at.y && midY < Math.max(at.y + QUEUE.name + 200, ...inLine().filter((c) => same(c.project, project) && c.x === at.x).map((c) => c.y + c.h));
  }
  /** Somebody drags a project by its name: it stands there with all its cards, beside another when that is in the way. */
  function moveProject({ project, x, y }) {
    const was = state.queue?.projects.find((p) => p.name === project);
    if (!was || ![x, y].every(isPlace)) return fail(404, "not_found", "There is no such project on the canvas.");
    const others = state.queue.projects.filter((p) => p !== was), want = areaOf({ x: Math.round(x), y: Math.round(y) }), areas = others.map(areaOf);
    const to = areas.some((b) => covers(want, b)) ? freeSpot(areas, PLACE.w, PLACE.h, want) : want, next = { ...was, x: to.x + QUEUE.aside, y: to.y };
    settle(() => {
      for (const c of state.cards) if (c.project && same(c.project, project) && c.queue === undefined && covers(c, areaOf(was))) Object.assign(c, { x: c.x + next.x - was.x, y: c.y + next.y - was.y });
      state.queue = { ...state.queue, projects: [...others, next] };
    });
    return { ok: true, queue: state.queue };
  }

  let gone = null; // thing id -> who took its card away last: "self" (Void, by itself) or "person" (anybody else)
  const thingIn = (c) => (c.spec?.elements?.[c.spec.root]?.type === "Thing" ? c.spec.elements[c.spec.root].props?.id : null);
  const note = (c) => { if (thingIn(c)) gone.set(thingIn(c), c.why === "self" ? "self" : "person"); };
  function removedThings() {
    if (gone) return gone;
    gone = new Map();
    let text = "";
    try { text = fs.readFileSync(removedFile, "utf8"); } catch (err) { if (err.code !== "ENOENT") console.error(`[canvas] ${err.message}`); }
    for (const line of text.split("\n")) try { note(JSON.parse(line)); } catch {} // a half written line says nothing
    return gone;
  }

  function keepRemoved(cards, why) {
    if (!cards.length) return;
    const left = cards.map((c) => ({ ...c, removed_at: now(), ...(why && { why }) }));
    fs.appendFileSync(removedFile, left.map((c) => `${JSON.stringify(c)}\n`).join(""), { mode: 0o600 });
    if (gone) left.forEach(note);
  }

  /** A finished reply: what it drew is kept. Returns what changed. */
  function apply(text, by = null) {
    return put(drawsOf(String(text || "")), by);
  }
  function put(patches, by, done = true, fresh = {}) {
    if (!patches.length) return { changed: [], removed: [] };
    const before = new Map(state.cards.map((c) => [c.id, c]));
    const chosen = [...places].filter(([, p]) => Date.now() - p.at < 600_000);
    const next = applyPatches({ ...START, cards: state.cards, current: state.current }, patches, kept(), { view, places: Object.fromEntries(chosen) });
    if (done) places.clear(); // a reply that is still being written needs its places
    const changed = [];
    const cards = [];
    for (const card of next.cards) {
      const old = before.get(card.id);
      const json = JSON.stringify(card);
      if (old && json === JSON.stringify(old)) { cards.push(old); continue; }
      if (json.length > MAX_CARD_BYTES || (!old && cards.length >= MAX_CARDS)) { if (old) cards.push(old); continue; }
      const own = { ...card, ...(!old && fresh), by: old?.by || by, created_at: old?.created_at || now(), updated_at: now() };
      cards.push(own);
      changed.push(own);
    }
    const removed = state.cards.filter((c) => !next.cards.some((n) => n.id === c.id));
    keepRemoved(removed);
    const moved = state.current !== next.current;
    state = { ...state, cards, current: next.current };
    if (changed.length || removed.length || moved) save();
    const towed = changed.filter((c) => { const old = before.get(c.id); return old && (old.x !== c.x || old.y !== c.y); }).map((c) => c.id);
    const look = next.look && (!next.look.card || find(next.look.card)) ? next.look : null;
    if (changed.length || removed.length || look) {
      emit({ type: "canvas", changed: changed.map(titled), removed: removed.map((c) => c.id), look, towed, queue: state.queue }, removed);
      settle(() => {}); // something may stand in the way of the queue now
    }
    return { changed: changed.map((c) => c.id), removed: removed.map((c) => c.id) };
  }

  /** The copilot draws while it still works: every call shows at once, so a card can grow piece by piece. */
  function draw({ patches } = {}) {
    const lines = Array.isArray(patches) ? patches.filter((p) => typeof p?.path === "string" && typeof p.op === "string") : [];
    if (!lines.length || lines.length !== patches.length || lines.length > 200) return fail(400, "bad_patches", "patches is a list of 1 to 200 patch lines, each with op, path and value.");
    if (lines.some((p) => p.op === "remove" && p.path.startsWith("/cards/"))) return fail(400, "bad_patches", "Take a card away with canvas_remove.");
    const { changed } = put(lines, author(), false);
    if (!changed.length) return fail(400, "nothing_drawn", "Nothing changed. Start with /root for a new card, or /card for one that is there.");
    return { ok: true, cards: changed.map((id) => { const c = find(id); return { id, x: c.x, y: c.y, w: c.w, h: c.h, missing: missing(c.spec) }; }) };
  }
  /** The parts a card names but does not have (yet). They are not shown. */
  const missing = (spec) => [...new Set([spec.root, ...Object.values(spec.elements).flatMap((e) => e?.children || [])])].filter((k) => !spec.elements[k]);

  /** `towed`: a copilot did it, so its ship is seen carrying the card. */
  function change(id, patch, towed = false) {
    const card = find(id);
    if (!card) return fail(404, "not_found", "There is no such card on the canvas.");
    settle(() => Object.assign(card, patch), { also: [id], towed: towed ? [id] : [] });
    return { ok: true, card: titled(card) };
  }

  const PAD = 28, NEXT = 40;
  const SIDES = ["left", "right", "top", "bottom"];
  const covers = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

  /** Where "on the right", or "right of that card", is. Never on top of something else. */
  function sidePlace(card, side, beside) {
    const { w, h } = card;
    const v = view || { x: -640, y: -450, w: 1280, h: 900 };
    const mid = (from, size, own) => from + (size - own) / 2;
    const within = (n, from, size, own) => (n >= from && n + own <= from + size ? n : mid(from, size, own));
    const at = beside
      ? { left: { x: beside.x - w - NEXT, y: beside.y }, right: { x: beside.x + beside.w + NEXT, y: beside.y }, top: { x: beside.x, y: beside.y - h - NEXT }, bottom: { x: beside.x, y: beside.y + beside.h + NEXT } }[side]
      : {
        left: { x: v.x + PAD, y: within(card.y, v.y, v.h, h) }, right: { x: v.x + v.w - w - PAD, y: within(card.y, v.y, v.h, h) },
        top: { x: within(card.x, v.x, v.w, w), y: v.y + PAD }, bottom: { x: within(card.x, v.x, v.w, w), y: v.y + v.h - h - PAD },
      }[side];
    const place = { x: Math.round(at.x), y: Math.round(at.y) };
    const others = [...kept(), ...state.cards.filter((c) => c !== card)];
    return others.some((b) => covers({ ...place, w, h }, b)) ? freeSpot(others, w, h, { ...place, w, h }) : place;
  }
  /** The copilot's move: to x, y, to a side of what the person sees, or beside another card. A short answer. */
  function carry({ id, x, y, w, side, beside } = {}) {
    const card = find(id), next = beside === undefined ? null : find(beside);
    if (!card || next === undefined) return fail(404, "not_found", "There is no such card on the canvas.");
    if (side !== undefined || next) {
      side ??= "right";
      if (!SIDES.includes(side) || next === card) return fail(400, "bad_side", "side is left, right, top or bottom, and beside is another card.");
      ({ x, y } = sidePlace(card, side, next));
    }
    const from = { x: card.x, y: card.y };
    const out = move({ id, x, y, w }, true);
    return out.ok ? { ok: true, id, from, to: { x: card.x, y: card.y }, w: card.w, h: card.h } : out;
  }

  /** A page drew a card that is still being written: Void keeps it there, so that it does not jump when it is done. */
  function choose({ id, x, y } = {}) {
    if (typeof id !== "string" || id.length > 64 || ![x, y].every(isPlace) || (!places.has(id) && places.size >= 50)) return fail(400, "bad_position", "That is not a place on the canvas.");
    places.set(id, { x: Math.round(x), y: Math.round(y), at: Date.now() });
    return { ok: true };
  }

  /** A page says which part of the canvas the person sees. It is not kept on disk. */
  function look({ x, y, w, h } = {}) {
    if (![x, y].every(isPlace) || ![w, h].every((n) => Number.isFinite(n) && n > 0 && n < 1e6)) return fail(400, "bad_view", "That is not a view of the canvas.");
    view = { x, y, w, h };
    return { ok: true };
  }

  function move({ id, x, y, w, back } = {}, towed = false) {
    const card = find(id);
    if (back === true && card?.loose) {
      const out = change(id, { loose: undefined, queue: MAX_CARDS });
      onBack(); // whoever keeps the order says where in it
      return out;
    }
    if (![x, y].every(isPlace)) return fail(400, "bad_position", "That is not a place on the canvas.");
    const width = Number.isFinite(w) ? { w: Math.round(Math.min(CARD_WIDTH.max, Math.max(CARD_WIDTH.min, w))) } : {};
    if (card && (card.loose || card.queue !== undefined)) {
      if (!towed && amongThem({ ...card, x, y })) return card.loose ? move({ id, back: true }) : change(id, {});
      return change(id, { x: Math.round(x), y: Math.round(y), ...width, loose: true, queue: undefined }, towed);
    }
    return change(id, { x: Math.round(x), y: Math.round(y), ...width }, towed);
  }

  /** A page tells how tall a card came out, so that the next one is not put on top of it. */
  function measure({ id, h } = {}) {
    const card = find(id);
    if (!card || !Number.isFinite(h) || h < 20 || h > 20_000) return fail(400, "bad_size", "That is not the size of a card.");
    if (Math.abs(card.h - h) < 8) return { ok: true, card: titled(card) };
    return change(id, { h: Math.round(h) });
  }

  function remove({ id } = {}, why) {
    const card = find(id);
    if (!card) return fail(404, "not_found", "There is no such card on the canvas.");
    keepRemoved([card], why);
    settle(() => { state = { ...state, cards: state.cards.filter((c) => c !== card), current: state.current === id ? null : state.current }; }, { removed: [card] });
    return { ok: true, removed: id };
  }

  /** Flies every open page to a card or to a place. */
  function show({ id, x, y } = {}) {
    const look = id ? { card: String(id) } : { x: Math.round(x), y: Math.round(y) };
    if (id ? !find(id) : ![x, y].every(isPlace)) return fail(404, "not_found", "Give the id of a card on the canvas, or x and y.");
    emit({ type: "canvas", changed: [], removed: [], look });
    return { ok: true, look };
  }

  // ---- Things of the world (things.mjs): each stands on a card of its own, drawn by its face ----
  const cardOf = (thing) => state.cards.find((c) => c.spec.elements[c.spec.root]?.type === "Thing" && c.spec.elements[c.spec.root].props?.id === thing);
  const placed = (c) => (c ? { id: c.id, x: c.x, y: c.y, w: c.w, ...(c.loose && { loose: true }), ...(c.queue !== undefined && { queue: c.queue }) } : null);
  /** Its card, named and moved as asked. With `make` it gets one when it has none, with `queue` at the end of the queue of that project, with `project` in the free room of its place. */
  function stand(thing, { title, place, make, queue, project, by = author() } = {}) {
    const card = cardOf(thing);
    if (!card && !make) return null;
    const id = card?.id ?? (find(thing) ? `thing:${thing}`.slice(0, 64) : thing);
    const patches = card ? [{ op: "add", path: "/card", value: id }]
      : [{ op: "add", path: "/root", value: id }, { op: "add", path: `/elements/${id}`, value: { type: "Thing", props: { id: thing }, children: [] } }];
    if (title) patches.push({ op: "add", path: "/title", value: title });
    const last = { ...(queue && { queue: MAX_CARDS }), ...((queue || project) && { project: queue || project }) };
    if (last.project && !card && !place) {
      const at = placesNow([last.project]), own = at.projects.find((p) => same(p.name, last.project));
      const { x, y } = queue ? stack([...inLine(), { id: "", h: 60, project: queue }], at, around()).spots.get("")
        : freeSpot([...state.cards, ...at.projects.filter((p) => p !== own).map(areaOf), headOf(own)], QUEUE.w, 400, roomIn(own));
      place = { x, y, w: QUEUE.w };
    }
    if (place && card?.queue === undefined) patches.push({ op: "add", path: "/place", value: place });
    const was = state.current;
    put(patches, by, false, last);
    if (card && project && card.queue === undefined && card.project !== project) settle(() => { cardOf(thing).project = project; });
    state.current = was; // a reply that goes on drawing stays with its own card
    save();
    return placed(cardOf(thing));
  }
  function unstand(thing, why) {
    for (let card; (card = cardOf(thing));) remove({ id: card.id }, why);
  }

  const summary = (c) => ({ id: c.id, title: titled(c).title, x: c.x, y: c.y, w: c.w, h: c.h, by: c.by, updated_at: c.updated_at, words: wordsOf(c.spec), ...(view ? { in_view: covers(c, view) } : {}) });
  const NONE = () => fail(404, "not_found", "There is no such card on the canvas.");
  /** Whether what somebody else asks for reaches a card that is not theirs. */
  function reaches(op, p) {
    const taken = (id) => secret(find(id));
    if (op !== "canvas_draw") return taken(p.id) || taken(p.beside);
    if (!Array.isArray(p.patches)) return false;
    let at = state.current;
    return p.patches.some((line) => {
      if (line?.path === "/card") at = line.value;
      return taken(at) || (typeof line?.path === "string" && line.path.startsWith("/cards/") && taken(line.path.slice(7)));
    });
  }
  const OPS = {
    canvas: (p, trusted) => {
      if (!p.id) return { ok: true, view, cards: state.cards.filter((c) => trusted || !secret(c)).map(summary) };
      const card = find(p.id);
      return card ? { ok: true, card: titled(card) } : NONE();
    },
    canvas_draw: draw,
    canvas_show: show,
    canvas_move: carry,
    canvas_remove: (p) => remove(p),
  };

  return {
    list: () => state.cards.map(titled),
    apply,
    stand,
    unstand,
    showing: (thing) => placed(cardOf(thing)),
    since: (thing) => cardOf(thing)?.created_at ?? null,
    removedBy: (thing) => removedThings().get(thing) ?? null,
    move: (card, { x, y, loose }) => change(card, { x, y, ...(loose && { loose }) }),
    line,
    hasSecret: () => state.cards.some(secret),
    /** A free spot for something of this size, near a card when one is named or in the middle of a box, else where the person looks. The answer is its top left corner. */
    spot(w, h, near = null) {
      const taken = [...kept(), ...state.cards];
      const by = near && (typeof near === "object" ? near : find(near));
      return freeSpot(taken, w, h, by || view);
    },
    /** The canvas_* operations of void_view. `trusted` is the owner's copilot. Null when it is not one of them. */
    tool: (op, params, trusted = true) => (!Object.hasOwn(OPS, op) ? null : !trusted && reaches(op, params || {}) ? NONE() : OPS[op](params || {}, trusted)),
    /** The /api/canvas routes. The caller has already checked the login. */
    async handleHttp(req, url, { corsHeaders = {}, human = null } = {}) {
      const owner = manages(human);
      const action = /^\/api\/canvas(?:\/(move|measure|remove|view|place))?$/.exec(url.pathname);
      if (!action) return null;
      let out;
      if (!action[1]) {
        if (req.method !== "GET") return null;
        out = { ok: true, cards: state.cards.filter((c) => owner || !secret(c)).map(titled), queue: owner ? state.queue : open(state.queue) };
      } else {
        if (req.method !== "POST") return null;
        const body = (await req.json().catch(() => null)) || {};
        out = !owner && secret(find(body.id)) ? NONE() : { move: (b) => (b.project === undefined ? move(b) : owner ? moveProject(b) : NONE()), measure, remove: (b) => remove(b), view: isOwner(human) || !human ? look : () => ({ ok: true }), place: choose }[action[1]](body);
      }
      const { status = 200, ...rest } = out;
      return Response.json(rest, { status, headers: corsHeaders });
    },
  };
}

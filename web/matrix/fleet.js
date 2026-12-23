/**
 * The fleet: every subagent of the copilot is a small Claude in a colour of its own (`color`, from the bridge). Its berth
 * is at the left, over the copilot's dock; the home of one that leads a project is beside that project's name (web/app/src/lead.tsx). An agent that is given a card flies there once and holds it, in a ray of light,
 * for the whole job; when the job ended, or the card goes into the void, it lets go and flies home. At a card that waits in
 * the queue it stands at the left. It goes along wherever its card goes. So whoever looks at a place sees who works there.
 * A held card floats a little, by the compositor alone. Everything else that moves was caused by something the agent really
 * did (GET /api/crew).
 * web/app/src/main.tsx says who is there and on which card. purposes.js owns the canvas they fly over.
 */
(() => {
  // ---- Pure: who shows, what they did, where they stand, and the way from here to there. ----
  const STAYS = 5 * 60_000; // an ended agent keeps its berth for a while

  const FELL = new Set(["failed", "stopped"]);
  const THINKS = 15_000; // ms without a sign of an act: it thinks
  /** Whether something it began is still going on. */
  const isAt = (a) => { const last = a.recent?.at(-1); return Boolean(last) && last.kind !== "say" && !(a.last_at > last.at); };
  /**
   * How it stands, in five kinds that need no explaining: works, thinks, asks, stopped, done. `idle` is how many ms ago it
   * last did anything.
   */
  function moodOf(a, idle = 0) {
    if (a.mood) return a.asks && a.mood !== "gone" ? "asks" : a.mood; // an overseer: the bridge knows its terminal
    if (FELL.has(a.state)) return "stopped";
    if (a.ended_at || a.state === "done") return "done";
    if (a.asks) return "asks";
    return a.state === "working" && (idle < THINKS || isAt(a)) ? "works" : "thinks";
  }
  /** The card it stands at, or null: at its berth. One that failed stays where it failed. */
  const placeOf = (a) => (moodOf(a) === "done" ? null : a.card || null);
  /** How long it still belongs to the fleet, in ms. */
  function staysFor(a, now) {
    const mood = moodOf(a);
    return (mood !== "done" && mood !== "stopped") || (mood === "stopped" && a.card) ? Infinity : (Date.parse(a.ended_at || a.last_at) || 0) + STAYS - now;
  }

  /** What it did since `seen`. At the first look (null) nothing is new: what is over is not played again. */
  function actsSince(seen, a) {
    const recent = a.recent?.length ? a.recent : null;
    const last = recent ? recent.at(-1).n : a.tool_calls || 0;
    if (seen === null || last <= seen) return { seen: last, acts: [] };
    return { seen: last, acts: recent ? recent.filter((r) => r.n > seen) : [{ n: last, kind: "other", what: a.doing || "" }] };
  }

  // Plain work needs no word: its card says so already.
  const WORDS = { works: "", thinks: "Thinking", asks: "Needs you", stopped: "Stopped", done: "Finished", rests: "", gone: "Gone" };
  const DOES = { read: "It is reading.", write: "It is building.", run: "It is trying something out.", check: "It is checking its work." };
  const IS = { works: "It is at work.", thinks: "It is thinking.", asks: "It waits for your answer.", stopped: "It stopped before it was done.", done: "It is finished." };
  /** The same in one sentence, for who points at it: never a command, a file or a tool. */
  const saysOf = (a, mood = moodOf(a)) => (a.mood && mood !== "asks" ? a.now : mood === "works" && DOES[a.recent?.at(-1)?.kind]) || IS[mood];
  const wordOf = (a, mood) => (a.word && mood !== "asks" ? a.word : WORDS[mood]);

  const SIDE = 54; // px of a ship at a card of full size
  const FEET = 15, STAR = 24; // px from its middle to its feet, and to the top of its star
  const LIFT = 7, SWAY = 5; // px of the card: how far off the ground it is held, and how much farther it floats
  const FAR = 0.4; // of full size: farther away than this a ship has no room between two cards, and only its light is shown
  /** As large as the card is shown, but however far the view is, never too small to be recognised and pressed. */
  const sizeAt = (z) => Math.max(0.74, Math.min(1.2, z));
  /** How long the ray is on the screen, from the ship's feet to the card. `room`: px of the canvas up to a card above it. */
  const rayAt = (z, room = Infinity) => Math.min(Math.max(28, 58 * z), Math.max(8, room * z - (FEET + STAR) * sizeAt(z)));
  /**
   * Where it stands on the screen: over the middle of its card, as high as its ray is long, or on the card's edge when it
   * holds it no more. Several stand side by side, clear of each other's word. `head`: how far below the card's top its paper
   * is. From far away it is a light on the card's edge. `others`: the cards around it, by their middles (VoidField.cards). Where one is close above, the ray is short, so that the ship covers nothing of it.
   */
  function standsAt(card, cam, { head = 0, holds = true, i = 0, of = 1, others = [] } = {}) {
    const k = sizeAt(cam.z), far = cam.z < FAR, apart = Math.max((card.w * cam.z) / (of + 1), far ? 48 : SIDE * k + 58);
    const top = card.y + head, room = Math.min(...others.filter((o) => Math.abs(o.x - card.x - card.w / 2) < (o.w + card.w) / 2 && o.y + o.h / 2 <= top).map((o) => top - o.y - o.h / 2));
    const x = (card.x + card.w / 2) * cam.z + cam.x + (i - (of - 1) / 2) * apart;
    if (far) return { x, y: (top - (holds ? LIFT : 0)) * cam.z + cam.y, k, ray: 0, tight: true };
    const ray = holds ? rayAt(cam.z, room) : 0;
    return { x, y: top * cam.z + cam.y - FEET * k - ray, k, ray, tight: rayAt(cam.z, room) < rayAt(cam.z) };
  }
  const ASIDE = 62; // px of the canvas free at the left of the cards that wait in the queue: QUEUE.aside in web/app/src/queue.ts
  const UPPER = 100, LIGHT = 22; // px: of such a card it stands level with; and across a far light with its rim
  /** At a card that waits in the queue there is room only at its left: there it stands, as large as fits, on nobody's words and off the next one's ship. */
  function standsBeside(card, cam, { i = 0, of = 1 } = {}) {
    const { z } = cam, each = (Math.min(card.h, UPPER) + 10) / of, k = Math.min(sizeAt(z), (Math.min(ASIDE, each) * z) / (z < FAR ? LIGHT : SIDE));
    return { x: (card.x - ASIDE / 2) * z + cam.x, y: (card.y - 5 + each * (i + 0.5)) * z + cam.y, k, ray: 0, side: true, tall: each * z };
  }
  /** Whether a held card floats now. It rests under the pointer and while something in it has the focus: there it is used. */
  const floats = ({ moods, seen, used, still }) => moods.some((m) => m === "works" || m === "thinks") && seen && !used && !still;

  const ease = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  const secondsFor = (from, to) => Math.max(0.7, Math.min(1.5, 0.6 + Math.hypot(to.x - from.x, to.y - from.y) / 1600));
  /** Where it is on its way, t from 0 to 1: up and over, leaning into the turn. `to` may move meanwhile. */
  function onTheWay(from, to, t) {
    const e = ease(t), dx = to.x - from.x, dy = to.y - from.y, far = Math.hypot(dx, dy) || 1, swing = Math.sin(Math.PI * e);
    return {
      x: from.x + dx * e, y: from.y + dy * e - swing * Math.min(110, far * 0.18),
      k: from.k + (to.k - from.k) * e,
      lean: (swing * dx) / far, // -1 to 1: how much it turns to a side
      burns: t > 0 && t < 0.94,
    };
  }
  window.VoidShipsCore = { STAYS, THINKS, WORDS, moodOf, placeOf, staysFor, actsSince, saysOf, wordOf, SIDE, FEET, STAR, FAR, LIFT, SWAY, sizeAt, rayAt, standsAt, ASIDE, LIGHT, standsBeside, floats, secondsFor, onTheWay };
  if (typeof document === "undefined") return;

  // ---- The page ----
  const F = window.VoidField;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const HOME = 0.72; // its size at the berth
  const TURNS = [-0.95, -0.62, -0.3, 0, 0.3, 0.62, 0.95], AHEAD = 3, ASIDE_TURN = 6, CELL = 144; // the Void chat opens at the right
  const el = (tag, cls, parent) => { const n = document.createElement(tag); if (cls) n.className = cls; if (tag === "button") n.type = "button"; parent?.append(n); return n; };
  const EASE = "cubic-bezier(.3,0,.2,1)";

  const berths = el("nav");
  berths.id = "ship-fleet";
  berths.setAttribute("aria-label", "Fleet");
  const layer = el("div", "fl-layer", F.deck);
  const tip = el("div", "fl-tip");
  tip.id = "fl-tip";
  tip.setAttribute("role", "tooltip");
  tip.hidden = true;
  tip.append(el("b"), el("span"));
  document.body.append(berths, tip);

  const ships = new Map(); // id -> ship
  let frame = 0, last = 0, opened = 0, later = null;

  // ---- What a ship looks like: small pictures of the one model, made once each by the renderer of portrait.js ----
  const studio = import("/matrix/portrait.js").catch(() => null); // no 3D here: a patch of its colour stands in
  function pane(parent) {
    const c = el("canvas", "fl-pic", parent);
    c.width = c.height = CELL;
    return c;
  }
  const sheets = new Map(); // color -> its pictures, drawn once for whoever shows them
  async function sheetOf(color) {
    const made = await studio;
    if (!sheets.has(color)) sheets.set(color, made.poses(color, TURNS, CELL));
    return sheets.get(color);
  }
  async function dress(s) {
    const { color } = s;
    try { const sheet = await sheetOf(color); if (s.color !== color) return; s.sheet = sheet; } catch { berths.classList.add("flat"); layer.classList.add("flat"); return; }
    s.shown = "";
    faces(s);
    rests(s.rest, s.sheet);
  }
  function rests(c, sheet, turn = AHEAD) {
    const pen = c.getContext("2d");
    pen.clearRect(0, 0, CELL, CELL);
    pen.drawImage(sheet, turn * CELL, 0, CELL, CELL, 0, 0, CELL, CELL);
  }
  /** Draws a ship in this colour, for a part of the page that has one standing somewhere else. `aside`: turned to the chat. False: no 3D here. */
  async function portrait(c, color, aside) {
    c.width = c.height = CELL;
    try { rests(c, await sheetOf(color), aside ? ASIDE_TURN : AHEAD); return true; } catch { return false; }
  }
  const pictures = new Map(); // color -> the address of the one picture, for a log of many lines
  /** The same as an address for images. Null: no 3D here. */
  function picture(color) {
    if (!pictures.has(color)) { const c = document.createElement("canvas"); pictures.set(color, portrait(c, color).then((ok) => (ok ? c.toDataURL() : null))); }
    return pictures.get(color);
  }
  const faces = (s) => show(s, s.a.called ? ASIDE_TURN : AHEAD, 0);
  function show(s, turn, row) {
    if (!s.sheet || s.shown === `${turn},${row}`) return;
    s.shown = `${turn},${row}`;
    const pen = s.pic.getContext("2d");
    pen.clearRect(0, 0, CELL, CELL);
    pen.drawImage(s.sheet, turn * CELL, row * CELL, CELL, CELL, 0, 0, CELL, CELL);
  }

  function build(a) {
    const berth = el("button", "fl-berth", berths), rig = el("div", "fl-rig", layer), ray = drawing(rig), node = el("button", "fl-ship", rig);
    const s = { id: a.id, a, color: "", berth, rig, ray, node, rest: pane(berth), pic: pane(node), seen: null, mood: "", heard: "", alive: 0, spot: null, stood: null, trip: null, leaves: null, at: null, sheet: null, shown: "" };
    for (const n of [berth, node]) el("i", "fl-mark", n);
    s.word = el("span", "fl-word", node);
    // Its tab on the chat, as a press on its card does. Where no chat takes it, its panel.
    const look = () => {
      const detail = { agent: s.id, card: s.a.card };
      if (dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail }))) dispatchEvent(new CustomEvent("void-look", { detail }));
    };
    node.onclick = look;
    berth.onclick = () => (s.spot ? F.visit(s.spot) : look());
    for (const n of [berth, node]) {
      n.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") point(s, n); touched(); });
      n.addEventListener("pointerleave", () => { hush(); touched(); });
      n.addEventListener("focus", () => { if (n.matches(":focus-visible")) point(s, n); });
      n.addEventListener("blur", hush);
    }
    ships.set(a.id, s);
    return s;
  }
  /** Takes the colour the bridge gives its agent, also when that comes late or is another one after a restart. */
  function wear(s, color) {
    const next = /^#[0-9a-f]{6}$/i.test(color ?? "") ? color : s.color || "#8a8f9e";
    if (next === s.color) return;
    s.color = next;
    for (const n of [s.berth, s.rig]) n.style.setProperty("--light", next);
    s.ray.size = ""; // to be drawn anew
    dress(s);
  }
  function scrap(s) {
    if (told?.s === s) hush();
    letGo(s, true);
    s.berth.remove();
    s.rig.remove();
    ships.delete(s.id);
  }

  // ---- Its name, and what it does now ----
  let told = null;
  function point(s, n) {
    told = { s, n };
    tip.firstChild.textContent = s.a.title;
    tip.lastChild.textContent = saysOf(s.a, s.mood);
    tip.hidden = false;
    const r = n.getBoundingClientRect(), home = n === s.berth; // beside the berth; over the card's upper edge, not on its words
    tip.style.left = `${Math.max(8, Math.min(home ? r.right + 8 : r.left, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, home ? r.top + (r.height - tip.offsetHeight) / 2 : r.top - tip.offsetHeight - 30)}px`;
  }
  function hush() { told = null; tip.hidden = true; }

  // ---- Where they are ----
  /** The picture beside its project's name, for one that leads a project which has a place. */
  const ownHome = (s) => (s.a.home ? document.querySelector(`.ld-ship[data-id="${CSS.escape(s.id)}"] canvas`) : null);
  function homeOf(s) {
    const own = ownHome(s), r = (own ?? s.berth).getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, k: own ? r.width / SIDE : HOME };
  }
  /** It is never in two places: at home its picture shows only while it is there. */
  function leaves(s) {
    s.berth.hidden = Boolean(s.a.home);
    s.berth.classList.toggle("empty", Boolean(s.spot || s.trip));
    ownHome(s)?.parentElement.toggleAttribute("data-out", Boolean(s.spot || s.trip));
  }
  const isShort = (c) => ["short", "line"].includes(c.el?.dataset.form); // web/app gives the queue its forms
  const waits = (c) => isShort(c) || c.el?.dataset.form === "opened";
  // The title line of a bare card shows nothing until it is pointed at: the ray may cross it. On a short one it lies over all of it.
  const headOf = (c) => (!isShort(c) && c.el?.classList.contains("bare") && c.el.querySelector(".va-head")?.offsetHeight) || 0;
  function spotOf(s, cam, side) {
    const c = s.spot && F.card(s.spot);
    if (!c) return s.spot && s.at ? s.at : homeOf(s);
    const all = [...ships.values()].filter((o) => o.spot === s.spot), head = headOf(c), among = { i: all.indexOf(s), of: all.length };
    return side ?? waits(c) ? standsBeside({ ...c, y: c.y + head, h: c.h - head }, cam, among) : standsAt(c, cam, { ...among, head, holds: s.mood !== "stopped", others: F.cards() });
  }
  function put(s, p) {
    s.at = p;
    s.node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.k.toFixed(3)}) rotate(${((p.lean || 0) * 0.3).toFixed(3)}rad)`;
  }
  /** Arrived, or there from the start. */
  function settle(s, quick) {
    s.trip = null;
    faces(s);
    s.node.classList.remove("flies");
    s.node.classList.toggle("out", Boolean(s.spot));
    leaves(s);
    if (s.spot) stand(s, F.camera(), quick);
  }
  function stand(s, cam, quick) {
    const c = F.card(s.spot), now = c && { side: waits(c), at: [c.x, c.y, c.h].join() };
    if (now && s.stood && now.side !== s.stood.side) { // its card goes to the front, or back: it goes over with it, and not before it
      if (!s.stood.due) { requestAnimationFrame(() => { if (s.stood) s.stood.due = true; paint(); }); return; } // this may be told before the card begins to glide
      if (F.sliding(s.spot) && now.at === s.stood.at) { put(s, spotOf(s, cam, s.stood.side)); return; } // it waits for a hole to shut
      if (watched() && !opening()) { letGo(s); s.node.classList.add("flies"); fliesFrom(s, s.at); return; }
    }
    s.stood = now;
    put(s, spotOf(s, cam));
    s.node.classList.toggle("tight", Boolean(s.at.tight));
    s.node.classList.toggle("side", Boolean(s.at.side));
    if (s.at.side) { letGo(s, quick); beam(s, cam); } else if (s.mood !== "stopped") hold(s, quick);
    if (s.ray.on && cam.z >= FAR) aim(s, cam);
  }
  /** Beside a card its light is short and lies on its side (fleet.css). The mark stays large enough to be read. */
  function beam(s, cam) {
    const { k, tall } = s.at;
    for (const [name, v] of [["--reach", `${(ASIDE / 2 * cam.z) / k}px`], ["--tall", `${(tall * 0.75) / k}px`], ["--mark", Math.max(1, 0.8 / k)]]) s.node.style.setProperty(name, v);
  }
  let grown = "";
  function paint() {
    const cam = F.camera(), up = String(Math.max(1, 1 / sizeAt(cam.z)));
    if (up !== grown) layer.style.setProperty("--up", (grown = up)); // mark and word stay as large on the screen as they are near
    layer.classList.toggle("far", cam.z < FAR);
    for (const s of ships.values()) if (s.spot && !s.trip && !s.leaves) stand(s, cam, true);
    for (const lift of lifts.values()) follow(lift, cam);
    tint();
    if (told && !told.s.trip) point(told.s, told.n);
  }
  function fly(now) {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60, cam = F.camera();
    last = now;
    frame = 0;
    for (const s of ships.values()) {
      if (!s.trip) continue;
      const { trip } = s;
      trip.t += dt / trip.seconds;
      if (trip.t >= 1) { settle(s); continue; }
      const p = onTheWay(trip.from, spotOf(s, cam), trip.t);
      put(s, p);
      show(s, Math.round(AHEAD + Math.max(-1, Math.min(1, p.lean * 1.3)) * AHEAD), p.burns ? 1 : 0);
    }
    if ([...ships.values()].some((s) => s.trip)) frame = requestAnimationFrame(fly); else last = 0;
  }
  const opening = () => performance.now() - opened < 2500; // the page is still finding out where everybody is: nobody flies there
  const watched = () => !document.hidden && !still.matches && F.field.classList.contains("open");
  /** Sends it to a card, or home. What it holds is set down first. */
  function send(s, spot, quick) {
    if (s.leaves) { s.leaves.spot = spot; return; }
    if (s.spot === spot) return;
    if (!letGo(s, quick) || quick) { go(s, spot, quick); return; }
    s.leaves = { spot };
    setTimeout(() => { const to = s.leaves.spot; s.leaves = null; if (ships.get(s.id) === s) go(s, to, !watched()); }, SETS_DOWN);
  }
  function go(s, spot, quick) {
    const from = s.trip || s.spot ? s.at : homeOf(s);
    s.spot = spot;
    s.stood = null;
    if (quick || !from) { settle(s, true); return; }
    s.node.classList.add("out", "flies");
    fliesFrom(s, from);
    leaves(s);
  }
  function fliesFrom(s, from) {
    s.stood = null;
    s.trip = { from: { ...from }, t: 0, seconds: secondsFor(from, spotOf(s, F.camera())) };
    frame ||= requestAnimationFrame(fly);
  }

  // ---- What they hold: a ray opens from the ship to the card, and the card floats in it. ----
  const SETS_DOWN = 520, RISES = 700, SWAYS = 3600; // ms; a sway goes one way
  const lifts = new Map(); // card id -> { by: the ships that hold it, el, shade, moves, ... }
  function hold(s, quick) {
    if (s.ray.on || !F.card(s.spot)?.el) return;
    quick ||= !watched();
    s.ray.on = true;
    s.ray.light.animate([{ opacity: 0, scale: "0.12 0" }, { opacity: 1, scale: "1 1" }], { duration: quick ? 0 : 480, fill: "forwards", easing: "cubic-bezier(.2,.8,.2,1)" });
    const lift = lifts.get(s.spot) ?? { id: s.spot, by: new Set(), el: null, shade: el("i", "fl-shade"), moves: [], goes: false, used: false, risen: quick };
    lift.by.add(s);
    if (lifts.has(s.spot)) return;
    lifts.set(s.spot, lift);
    F.world.prepend(lift.shade); // on the ground, under every card
    lift.shade.animate([{ opacity: 0 }, { opacity: 1 }], { duration: quick ? 0 : RISES });
    follow(lift, F.camera());
    if (quick) return;
    lift.el.animate([{ translate: "0px 0px" }, { translate: `0px ${-LIFT}px` }], { duration: RISES, easing: EASE }).onfinish = () => { lift.risen = true; sway(lift); };
  }
  /** Its ray goes out, and once nobody holds the card, that stands on the ground again. Says whether it held one. */
  function letGo(s, quick) {
    if (!s.ray.on) return false;
    quick ||= !watched();
    s.ray.on = false;
    s.ray.light.animate([{ opacity: 0, scale: "0.12 0" }], { duration: quick ? 0 : 340, delay: quick ? 0 : 160, fill: "forwards", easing: "ease-in" });
    const lift = [...lifts.values()].find((l) => l.by.delete(s));
    const { el: card, shade } = lift, [from, swayed] = [card, s.rig].map((n) => getComputedStyle(n).translate);
    halt(lift);
    if (!quick) s.rig.animate([{ translate: swayed }, { translate: "0px 0px" }], { duration: SETS_DOWN - 60, easing: EASE });
    if (lift.by.size) { sway(lift); return true; }
    lifts.delete(lift.id);
    card.style.translate = "";
    for (const type of ["pointerenter", "pointerleave"]) card.removeEventListener(type, touched);
    if (!quick) card.animate([{ translate: from }, { translate: "0px 0px" }], { duration: SETS_DOWN - 60, easing: EASE });
    shade.animate([{ opacity: 0 }], { duration: quick ? 0 : SETS_DOWN, fill: "forwards" }).onfinish = () => shade.remove();
    return true;
  }
  /** Keeps to its card: where that is, how large, whether it was drawn anew, and whether anybody sees it. */
  function follow(lift, cam) {
    const c = F.card(lift.id);
    if (!c?.el) return;
    if (c.el !== lift.el) {
      halt(lift);
      lift.el = c.el;
      c.el.style.translate = `0px ${-LIFT}px`;
      for (const type of ["pointerenter", "pointerleave"]) c.el.addEventListener(type, touched);
    }
    const head = headOf(c), at = [c.x, c.y, c.w, c.h, head].join();
    if (at !== lift.at) {
      lift.at = at;
      Object.assign(lift.shade.style, { transform: `translate(${c.x + 14}px, ${c.y + head}px)`, width: `${c.w - 28}px`, height: `${Math.max(0, c.h - head - 24)}px` });
    }
    const x = c.x * cam.z + cam.x, y = c.y * cam.z + cam.y;
    lift.seen = x < cam.w && y < cam.h && x + c.w * cam.z > 0 && y + c.h * cam.z > 0;
    lift.z ??= cam.z;
    if (lift.z !== cam.z) { // the ship has to float as far as the card does, on the screen: set right when the view stands still
      clearTimeout(lift.zooms);
      lift.zooms = setTimeout(() => { lift.z = F.camera().z; if (lifts.get(lift.id) === lift) { halt(lift, true); sway(lift); } }, 200);
    }
    sway(lift);
  }
  function halt(lift, goesOn) {
    lift.from = goesOn ? lift.moves[0]?.currentTime : 0;
    lift.moves.forEach((m) => m.cancel());
    lift.moves = [];
    lift.goes = false;
  }
  /** Lets it float, or rest where it is. Card and ships move as one: the same movement, begun at the same moment. */
  function sway(lift) {
    const goes = Boolean(lift.risen) && floats({ moods: [...lift.by].map((s) => s.mood), seen: lift.seen && !document.hidden, used: lift.used, still: still.matches });
    if (goes && lift.moves.length !== lift.by.size + 1) {
      halt(lift, true);
      const how = { duration: SWAYS, iterations: Infinity, direction: "alternate", easing: "ease-in-out" };
      const go_ = (n, from, by) => n.animate([{ translate: `0px ${from}px` }, { translate: `0px ${from - by}px` }], how);
      lift.moves = [go_(lift.el, -LIFT, SWAY), ...[...lift.by].map((s) => go_(s.rig, 0, SWAY * lift.z))];
      for (const m of lift.moves) m.currentTime = lift.from ?? 0;
    } else if (goes !== lift.goes) {
      const at = lift.moves[0]?.currentTime;
      for (const m of lift.moves) { if (goes) m.play(); else m.pause(); m.currentTime = at; }
    }
    lift.goes = goes;
    for (const s of lift.by) s.rig.classList.toggle("sways", goes);
  }
  /** Somebody points at a held card or its ship, or left it, or the focus moved. */
  function touched() {
    if (!lifts.size) return;
    requestAnimationFrame(() => {
      for (const lift of lifts.values()) {
        lift.used = lift.el.matches(":hover") || lift.el.querySelector(".va-body")?.contains(document.activeElement) || [...lift.by].some((s) => s.node.matches(":hover, :focus-visible"));
        sway(lift);
      }
    });
  }
  for (const type of ["focusin", "focusout", "blur", "focus"]) addEventListener(type, touched); // into a face's frame, only the window's blur says so

  // ---- The ray itself, drawn once for its size: a cone of slices and fine lines, as light in the air is seen. ----
  const AROUND = 24; // px drawn beside the card
  const wideAt = (w, long) => Math.min(0.74, (long * 8) / w); // of the card, where the ray meets it: from there the light runs on along the edge
  const RIM = 2; // px between a card and its paper
  function drawing(rig) {
    const box = el("div", "fl-ray", rig), light = el("div", "fl-light", box), cone = el("canvas", "fl-cone", light), lines = el("canvas", "fl-lines", light), way = el("div", "fl-way", light);
    return { box, light, cone, lines, way, pulse: el("i", "fl-pulse", way), on: false, size: "", z: 0 };
  }
  /** Puts the ray between its ship and its card. It is drawn anew only for another size, and not while the view still zooms. */
  function aim(s, cam) {
    const c = F.card(s.spot), { ray, at } = s;
    if (!c) return;
    const zooms = ray.z && ray.z !== cam.z, day = document.documentElement.dataset.theme === "day";
    ray.box.style.transform = `translate(${at.x.toFixed(1)}px, ${(at.y + FEET * at.k - 3).toFixed(1)}px) scale(${zooms ? (cam.z / ray.z).toFixed(4) : 1})`;
    clearTimeout(ray.later);
    if (zooms) { ray.later = setTimeout(() => { ray.z = 0; if (ray.on) aim(s, F.camera()); }, 160); return; }
    const w = (c.w - RIM * 2) * cam.z, down = Math.min(90, Math.max(0, c.h - headOf(c)) * cam.z * 0.5), left = at.x - ((c.x + RIM) * cam.z + cam.x);
    const size = [w, down, left].map((n) => n.toFixed(1)).join() + [cam.z, at.ray, day];
    ray.z = cam.z;
    if (size === ray.size) return;
    ray.size = size;
    drawRay(ray, { w, down, left, mouth: 11 * at.k, long: at.ray - LIFT * cam.z + 3, round: 18 * cam.z, color: s.color, day });
  }
  function drawRay(ray, { w, down, left, mouth, long, round, color, day }) {
    const dpr = Math.min(2, devicePixelRatio || 1), W = w + AROUND * 2, H = long + down + 4, ox = left + AROUND;
    const [cone, lines] = [ray.cone, ray.lines].map((c) => {
      Object.assign(c, { width: Math.round(W * dpr), height: Math.round(H * dpr) });
      Object.assign(c.style, { left: `${-ox}px`, width: `${W}px`, height: `${H}px` });
      const pen = c.getContext("2d");
      pen.scale(dpr, dpr);
      return pen;
    });
    const WIDE = wideAt(w, long);
    ray.long = long;
    const rgb = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)).map((v) => Math.round(day ? v * 0.86 : v + (255 - v) * 0.25)).join();
    const ink = (a) => `rgba(${rgb},${a})`, foot = (t) => ox + (AROUND + w / 2 - ox) * 0.6 + (t - 0.5) * w * WIDE, top = (t) => ox + (t - 0.5) * 2 * mouth;
    const fades = (pen, from, to, ...stops) => { const g = pen.createLinearGradient(0, from, 0, to); stops.forEach((a, i) => g.addColorStop(i / (stops.length - 1), ink(a))); return g; };
    // The body of the light: three cones, one in the other, the inner ones denser.
    for (const [wide, a] of [[1, 0.2], [0.72, 0.13], [0.4, 0.12]]) {
      const l = 0.5 - wide / 2, r = 0.5 + wide / 2;
      cone.fillStyle = fades(cone, 0, long, a * 2, a, a * 0.55);
      cone.beginPath(); cone.moveTo(top(l), 0); cone.lineTo(top(r), 0); cone.lineTo(foot(r), long); cone.lineTo(foot(l), long); cone.fill();
    }
    // Slices through it, curved like the edge of a disc: they give it its depth.
    for (let y = 5, i = 0; y < long - 2; y += 4 + i++ * 0.35) {
      const t = y / long, a = top(0) + (foot(0) - top(0)) * t, b = top(1) + (foot(1) - top(1)) * t;
      cone.strokeStyle = ink(0.24 * (1 - t) + 0.06);
      cone.lineWidth = 0.8;
      cone.beginPath(); cone.ellipse((a + b) / 2, y, (b - a) / 2, Math.min(4, (b - a) * 0.03), 0, 0, Math.PI); cone.stroke();
    }
    // Where it takes hold: along the paper's upper edge, round its corners and down its sides, out of the words' way.
    const l = AROUND, r = AROUND + w, grip = cone.createRadialGradient(foot(0.5), long, 0, foot(0.5), long, w * 0.62);
    grip.addColorStop(0, ink(1)); grip.addColorStop(0.55, ink(0.8)); grip.addColorStop(1, ink(0));
    cone.strokeStyle = grip;
    for (const [wide, a] of [[7, 0.16], [3.5, 0.3], [1.6, 1]]) {
      cone.globalAlpha = a;
      cone.lineWidth = wide;
      cone.beginPath();
      cone.moveTo(l, long + down); cone.lineTo(l, long + round); cone.quadraticCurveTo(l, long, l + round, long);
      cone.lineTo(r - round, long); cone.quadraticCurveTo(r, long, r, long + round); cone.lineTo(r, long + down);
      cone.stroke();
    }
    cone.globalAlpha = 1;
    cone.globalCompositeOperation = "destination-out"; // down the sides it fades
    cone.fillStyle = fades(cone, long + 3, long + down, 0, 1);
    cone.fillRect(0, long + 3, W, down + 4);
    cone.globalCompositeOperation = "source-over";
    // A little of it goes on into the paper, over its margin.
    const into = Math.min(16 * (round / 18), down), soft = cone.createRadialGradient(foot(0.5), 0, 0, foot(0.5), 0, w * WIDE * 0.5);
    soft.addColorStop(0, ink(0.3)); soft.addColorStop(1, ink(0));
    cone.save(); cone.translate(0, long); cone.scale(1, into / (w * WIDE * 0.5)); cone.fillStyle = soft; cone.fillRect(foot(0), 0, w * WIDE, w * WIDE * 0.5); cone.restore();
    // Fine lines from the ship to the edge, nearer and farther ones. They breathe (fleet.css).
    const many = Math.max(9, Math.min(34, Math.round(w / 13)));
    for (let i = 0; i <= many; i++) {
      const far = (i * 7) % 5;
      lines.strokeStyle = fades(lines, 0, long, 0.75 - far * 0.1, 0.36 - far * 0.05, 0.1);
      lines.lineWidth = 1.1 - far * 0.13;
      lines.beginPath(); lines.moveTo(top(i / many), 0); lines.lineTo(foot(i / many), long); lines.stroke();
    }
    Object.assign(ray.way.style, { left: `${-ox}px`, width: `${W}px`, height: `${long}px`, clipPath: `polygon(${top(0)}px 0, ${top(1)}px 0, ${foot(1)}px 100%, ${foot(0)}px 100%)` });
  }
  /** One pulse of light down the ray, for what it just did: the same one for many acts at once. */
  function pulse(s) {
    const { pulse: n } = s.ray;
    if (n.getAnimations().length) return;
    n.animate([{ opacity: 0, transform: "translateY(-100%)" }, { opacity: 1, offset: 0.2 }, { opacity: 1, offset: 0.75 }, { opacity: 0, transform: `translateY(${s.ray.long}px)` }], { duration: 760, easing: "cubic-bezier(.4,.1,.5,1)" });
  }

  // ---- The colour of who works there, a breath of it on the card (fleet.css), and its place in the radar. ----
  let tinted = new Set();
  function tint() {
    const now = new Set();
    for (const s of ships.values()) {
      const card = s.a.card && F.card(s.a.card)?.el;
      if (!card || now.has(card)) continue;
      now.add(card);
      card.dataset.agent = s.id;
      card.style.setProperty("--agent", s.color);
    }
    for (const card of tinted) if (!now.has(card)) { delete card.dataset.agent; card.style.removeProperty("--agent"); }
    tinted = now;
  }

  let list = [];
  function tell(agents) {
    list = agents;
    if (agents.length) opened ||= performance.now();
    const now = Date.now(), here = new Set();
    let next = Infinity;
    for (const a of agents) {
      const left = staysFor(a, now);
      if (left <= 0) continue;
      next = Math.min(next, left);
      here.add(a.id);
      const s = ships.get(a.id) || build(a), quick = opening() || !watched();
      s.a = a;
      wear(s, a.color);
      if (s.heard !== a.last_at) { s.alive = s.heard ? now : Math.min(now, Date.parse(a.last_at) || 0); s.heard = a.last_at; }
      const was = s.mood, mood = (s.mood = moodOf(a, now - s.alive));
      if (mood === "works") next = Math.min(next, Math.max(200, s.alive + THINKS - now)); // unless it does something first
      const { seen, acts } = actsSince(s.seen, a);
      s.seen = seen;
      s.berth.dataset.mood = s.rig.dataset.mood = mood;
      s.rig.toggleAttribute("data-called", Boolean(a.called));
      if (!s.trip) faces(s);
      send(s, placeOf(a), quick);
      // It stopped: the ray goes out, the card stands on the ground and the ship on the card. Or it took its work up again.
      if (s.spot && !s.trip && !s.leaves && !s.at.side && (mood === "stopped") !== (was === "stopped")) {
        if (mood === "stopped") letGo(s, quick);
        if (quick) settle(s, true); else fliesFrom(s, s.at);
      }
      leaves(s);
      if (acts.length && s.ray.on && !quick) pulse(s);
      s.word.textContent = wordOf(a, mood);
      s.node.setAttribute("aria-label", `${a.title}: ${saysOf(a, mood)} Open it`);
      s.berth.setAttribute("aria-label", `${a.title}: ${saysOf(a, mood)} ${s.spot ? "Go to its card" : "Open it"}`);
      if (told?.s === s) point(s, told.n);
    }
    for (const s of [...ships.values()]) if (!here.has(s.id)) scrap(s);
    paint();
    clearTimeout(later);
    if (next < Infinity) later = setTimeout(() => tell(list), next + 50);
  }

  // Its card is drawn into the void: whoever stands there lets go and flies home.
  addEventListener("void-poof", ({ detail: { card } }) => {
    for (const s of ships.values()) {
      if (s.leaves) { if (s.leaves.spot === card) s.leaves.spot = null; } else if (s.spot === card) { letGo(s); go(s, null, !watched()); }
    }
  });
  F.onChange(paint);
  paint();
  addEventListener("resize", paint);
  still.addEventListener("change", paint);
  new MutationObserver(paint).observe(document.documentElement, { attributeFilter: ["data-theme"] });
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) for (const s of ships.values()) if (s.trip) settle(s, true);
    for (const lift of lifts.values()) sway(lift);
  });
  window.VoidShips = { tell, portrait, picture };
})();

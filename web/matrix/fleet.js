/**
 * The fleet: every subagent of the copilot is a small ship. Its berth is at the left, over the copilot's dock. An agent
 * that is given a card flies there once, stands at the card's left edge for the whole job, and flies home once, when it
 * ended: so whoever looks at a place sees who works there. Everything that moves here was caused by something the agent
 * really did (GET /api/crew); between two acts nothing is drawn.
 * web/app/src/main.tsx says who is there and on which card. purposes.js owns the canvas they fly over.
 */
(() => {
  // ---- Pure: who shows, what they did, and the way from here to there. ----
  // Told apart from each other by day and by night. Amber and red are kept for what they mean.
  const LIGHTS = ["#3e7bfa", "#12a594", "#8e5cf7", "#e0479e", "#3da35d", "#0ea5c6", "#b846d9", "#7a9a12", "#5b5bd6", "#c2577a", "#4b86a8", "#6d8c6f"];
  const STAYS = 5 * 60_000; // an ended agent keeps its berth for a while

  /** The same light for the same agent, also after a reload, unless another one has it already. */
  function lightOf(id, taken = []) {
    let n = 0;
    for (const c of String(id)) n = (n * 31 + c.charCodeAt(0)) >>> 0;
    const from = n % LIGHTS.length;
    for (let i = 0; i < LIGHTS.length; i++) { const light = LIGHTS[(from + i) % LIGHTS.length]; if (!taken.includes(light)) return light; }
    return LIGHTS[from];
  }

  const FELL = new Set(["failed", "stopped"]);
  const moodOf = (a) => (FELL.has(a.state) ? "dark" : a.ended_at || a.state === "done" ? "done" : a.asks ? "asks" : a.state === "working" ? "works" : "rests");
  /** The card it stands at, or null: at its berth. One that failed stays where it failed. */
  const placeOf = (a) => (moodOf(a) === "done" ? null : a.card || null);
  /** How long it still belongs to the fleet, in ms. */
  function staysFor(a, now) {
    const mood = moodOf(a);
    return (mood !== "done" && mood !== "dark") || (mood === "dark" && a.card) ? Infinity : (Date.parse(a.ended_at || a.last_at) || 0) + STAYS - now;
  }

  /** What it did since `seen`. At the first look (null) nothing is new: what is over is not played again. */
  function actsSince(seen, a) {
    const recent = a.recent?.length ? a.recent : null;
    const last = recent ? recent.at(-1).n : a.tool_calls || 0;
    if (seen === null || last <= seen) return { seen: last, acts: [] };
    return { seen: last, acts: recent ? recent.filter((r) => r.n > seen) : [{ n: last, kind: "other", what: a.doing || "" }] };
  }

  const DOES = { read: "It is reading.", write: "It is building.", run: "It is trying something out.", check: "It is checking its work." };
  const IS = { works: "It is at work.", rests: "It is thinking, or waiting for something.", asks: "It waits for your answer.", done: "It is done.", dark: "It stopped before it was done." };
  /** What it does now, for anybody: never a command, a file or a tool. */
  const saysOf = (a) => (moodOf(a) === "works" && DOES[a.recent?.at(-1)?.kind]) || IS[moodOf(a)];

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
  window.VoidShipsCore = { LIGHTS, STAYS, lightOf, moodOf, placeOf, staysFor, actsSince, saysOf, secondsFor, onTheWay };
  if (typeof document === "undefined") return;

  // ---- The page ----
  const F = window.VoidField;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const SIDE = 54; // px of a ship on a card of full size
  const HOME = 0.72; // its size at the berth
  const DOWN = 46; // how far below the card's top edge it stands: at the name of who works there
  const ROW = 46; // between two ships at one card
  const TURNS = [-0.95, -0.62, -0.3, 0, 0.3, 0.62, 0.95], AHEAD = 3, CELL = 144;
  const el = (tag, cls, parent) => { const n = document.createElement(tag); if (cls) n.className = cls; if (tag === "button") n.type = "button"; parent?.append(n); return n; };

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
  function picture(parent) {
    const c = el("canvas", "fl-pic", parent);
    c.width = c.height = CELL;
    return c;
  }
  async function dress(s) {
    const made = await studio;
    try { s.sheet = made.poses("claude", s.light, TURNS, CELL); } catch { berths.classList.add("flat"); layer.classList.add("flat"); return; }
    s.shown = "";
    show(s, AHEAD, 0);
    s.rest.getContext("2d").drawImage(s.sheet, AHEAD * CELL, 0, CELL, CELL, 0, 0, CELL, CELL);
  }
  function show(s, turn, row) {
    if (!s.sheet || s.shown === `${turn},${row}`) return;
    s.shown = `${turn},${row}`;
    const pen = s.pic.getContext("2d");
    pen.clearRect(0, 0, CELL, CELL);
    pen.drawImage(s.sheet, turn * CELL, row * CELL, CELL, CELL, 0, 0, CELL, CELL);
  }

  function build(a) {
    const light = lightOf(a.id, [...ships.values()].map((s) => s.light));
    const berth = el("button", "fl-berth", berths), node = el("button", "fl-ship", layer);
    for (const n of [berth, node]) n.style.setProperty("--light", light);
    const s = { id: a.id, a, light, berth, node, rest: picture(berth), beam: el("i", "fl-beam", node), pic: picture(node), seen: null, spot: null, trip: null, at: null, sheet: null, shown: "" };
    el("i", "fl-star", berth);
    el("i", "fl-star", node);
    const look = () => dispatchEvent(new CustomEvent("void-look", { detail: { agent: s.id } }));
    node.onclick = look;
    berth.onclick = () => (s.spot ? F.visit(s.spot, SIDE + 12) : look());
    for (const n of [berth, node]) {
      n.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") point(s, n); });
      n.addEventListener("pointerleave", hush);
      n.addEventListener("focus", () => { if (n.matches(":focus-visible")) point(s, n); });
      n.addEventListener("blur", hush);
    }
    ships.set(a.id, s);
    dress(s);
    return s;
  }
  function scrap(s) {
    if (told?.s === s) hush();
    s.berth.remove();
    s.node.remove();
    ships.delete(s.id);
  }

  // ---- Its name, and what it does now ----
  let told = null;
  function point(s, n) {
    told = { s, n };
    tip.firstChild.textContent = s.a.title;
    tip.lastChild.textContent = saysOf(s.a);
    tip.hidden = false;
    const r = n.getBoundingClientRect(), home = n === s.berth; // beside the berth; over the card's upper edge, not on its words
    tip.style.left = `${Math.max(8, Math.min(home ? r.right + 8 : r.left, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${Math.max(8, home ? r.top + (r.height - tip.offsetHeight) / 2 : r.top - tip.offsetHeight - 30)}px`;
  }
  function hush() { told = null; tip.hidden = true; }

  // ---- Where they are ----
  const homeOf = (s) => { const r = s.berth.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, k: HOME }; };
  /** Left of its card, outside of it, at the same size as the card but never too small to be read and pressed. */
  function spotOf(s, cam) {
    const c = s.spot && F.card(s.spot);
    if (!c) return s.spot && s.at ? s.at : homeOf(s);
    const k = Math.max(0.56, Math.min(1.2, cam.z));
    let row = 0;
    for (const o of ships.values()) { if (o === s) break; if (o.spot === s.spot) row++; }
    return { x: c.x * cam.z + cam.x - (SIDE / 2 + 2) * k, y: c.y * cam.z + cam.y + Math.max(SIDE * 0.4 * k, DOWN * cam.z) + row * ROW * k, k };
  }
  function put(s, p) {
    s.at = p;
    s.node.style.transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${p.k.toFixed(3)}) rotate(${((p.lean || 0) * 0.3).toFixed(3)}rad)`;
  }
  function settle(s) { // arrived, or there from the start
    s.trip = null;
    show(s, AHEAD, 0);
    s.node.classList.remove("flies");
    s.node.classList.toggle("out", Boolean(s.spot));
    s.berth.classList.toggle("empty", Boolean(s.spot));
  }
  function paint() {
    const cam = F.camera();
    for (const s of ships.values()) if (!s.trip && s.spot) put(s, spotOf(s, cam));
    if (told && !told.s.trip) point(told.s, told.n);
  }
  function fly(now) {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60, cam = F.camera();
    last = now;
    frame = 0;
    for (const s of ships.values()) {
      if (!s.trip) continue;
      const { trip } = s, to = spotOf(s, cam);
      trip.t += dt / trip.seconds;
      if (trip.t >= 1) { settle(s); if (s.spot) put(s, spotOf(s, cam)); trip.done?.(); continue; }
      const p = onTheWay(trip.from, to, trip.t);
      put(s, p);
      show(s, Math.round(AHEAD + Math.max(-1, Math.min(1, p.lean * 1.3)) * AHEAD), p.burns ? 1 : 0);
    }
    if ([...ships.values()].some((s) => s.trip)) frame = requestAnimationFrame(fly); else last = 0;
  }
  const watched = () => !document.hidden && !still.matches && F.field.classList.contains("open");
  /** Sends it to a card, or home. */
  function send(s, spot, jump) {
    if (s.spot === spot) return;
    const from = s.trip || s.spot ? s.at : homeOf(s);
    s.spot = spot;
    if (jump || !watched() || !from) { settle(s); if (spot) put(s, spotOf(s, F.camera())); return; }
    s.berth.classList.add("empty");
    s.node.classList.add("out", "flies");
    s.trip = { from: { ...from }, t: 0, seconds: secondsFor(from, spotOf(s, F.camera())) };
    frame ||= requestAnimationFrame(fly);
  }

  // ---- What they do ----
  /** Light goes from the ship to its card, once. Several acts at once are one stronger light. */
  function shine(s, acts) {
    if (!watched() || s.trip) return;
    s.beam.getAnimations().forEach((a) => a.cancel());
    const strong = Math.min(1, 0.6 + acts.length * 0.12);
    s.beam.animate([{ opacity: 0, transform: "scaleX(.1)" }, { opacity: strong, transform: "none", offset: 0.22 }, { opacity: strong, transform: "none", offset: 0.6 }, { opacity: 0, transform: "none" }], { duration: 1100, easing: "cubic-bezier(.2,.7,.3,1)" });
  }

  let list = [];
  function tell(agents) {
    list = agents;
    if (agents.length) opened ||= performance.now();
    const opening = performance.now() - opened < 2500; // the page is still finding out where everybody is: nobody flies there
    const now = Date.now(), here = new Set();
    let next = Infinity;
    for (const a of agents) {
      const left = staysFor(a, now);
      if (left <= 0) continue;
      next = Math.min(next, left);
      here.add(a.id);
      const s = ships.get(a.id) || build(a), mood = moodOf(a);
      s.a = a;
      const { seen, acts } = actsSince(s.seen, a);
      s.seen = seen;
      s.berth.dataset.mood = s.node.dataset.mood = mood;
      send(s, placeOf(a), opening);
      if (acts.length) shine(s, acts);
      s.node.setAttribute("aria-label", `${a.title}: ${saysOf(s.a)} Open it`);
      s.berth.setAttribute("aria-label", s.spot ? `${a.title}: ${saysOf(s.a)} Go to its card` : `${a.title}: ${saysOf(s.a)} Open it`);
      if (told?.s === s) point(s, told.n);
    }
    for (const s of [...ships.values()]) if (!here.has(s.id)) scrap(s);
    clearTimeout(later);
    if (next < Infinity) later = setTimeout(() => tell(list), next + 50);
  }

  F.onChange(paint);
  addEventListener("resize", paint);
  document.addEventListener("visibilitychange", () => { if (document.hidden) for (const s of ships.values()) if (s.trip) { settle(s); if (s.spot) put(s, spotOf(s, F.camera())); } });
  window.VoidShips = { tell };
})();

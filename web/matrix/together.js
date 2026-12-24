/**
 * Who else is in this Void: a portrait with a name and a ship, where they point or look, in a color of their own. Out of
 * sight it stands at the edge, on the way to them. A press goes there; one more follows them until you move yourself.
 * This page says where its own person is, only while somebody else is here and only when it changed.
 */
(() => {
  // ---- Pure ----
  /** Where a sign for `p` stands: there, or at the edge of `box` on the way. `turn` is that way. All in px of the screen. */
  function signAt(p, box) {
    const cx = box.x + box.w / 2, cy = box.y + box.h / 2, dx = p.x - cx, dy = p.y - cy;
    const far = Math.max(Math.abs(dx) / (box.w / 2), Math.abs(dy) / (box.h / 2));
    return far <= 1 ? { x: p.x, y: p.y, edge: false, turn: 0 } : { x: cx + dx / far, y: cy + dy / far, edge: true, turn: Math.atan2(dy, dx) };
  }
  /** Signs at the edge do not stand on each other. */
  function apart(signs, box, gap = 46) {
    const placed = [];
    for (const s of signs) {
      if (!s.edge) continue;
      const side = Math.abs(s.x - box.x) < 1 || Math.abs(s.x - box.x - box.w) < 1, axis = side ? "y" : "x";
      const way = s[axis] > box[axis] + (side ? box.h : box.w) / 2 ? -1 : 1;
      while (placed.some((o) => Math.hypot(o.x - s.x, o.y - s.y) < gap)) s[axis] += way * 4;
      placed.push(s);
    }
    return signs;
  }
  const PACE = 100; // how often a page says where it is, in ms
  /**
   * Somebody's way: spots with the time they were there, by the clock of Void. The news of them comes ten times a second at most
   * and never evenly, so they are drawn as they were a moment ago, by that clock. The moment is as short as the line allows.
   */
  function way() {
    const spots = [], late = []; // late: how long the news of the last ones took, on top of the two clocks' difference
    let back = 0;
    const early = () => (late.length ? Math.min(...late) : 0), last = () => spots.at(-1);
    /** Between two of them; numbers only. */
    const between = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
    /** One step apart, and what the line adds. */
    const needs = () => Math.min(2 * PACE, Math.max(PACE, ...spots.slice(1).map((s, i) => s.t - spots[i].t))) + (late.length && Math.max(...late) - early()) + 8;
    return {
      /** News at `now`: at `t` they were at `spot`. Without `t`: now. */
      take(now, t, spot) {
        if (t == null) { if (last()?.spot.every((v, i) => v === spot[i])) return; t = now - early(); }
        else {
          if (!late.length || Math.abs(now - t - early()) > 2000) { late.length = 0; spots.splice(0, spots.length - 1); if (last()) last().t = t - 3 * PACE; } // the first by that clock, or one that stood still
          late.push(now - t);
          if (late.length > 30) late.shift();
        }
        const before = last();
        if (!before || t - before.t > 2 * PACE) { back = 0; if (before) { spots.length = 0; spots.push({ t: t - PACE, spot: before.spot }); } } // they rested
        else if (t <= before.t) t = before.t + 1;
        spots.push({ t, spot });
        if (spots.length > 60) spots.splice(0, 50); // nobody looks at this page
        back ||= needs();
      },
      /** Where they are drawn now, `dt` s after the last time, and whether they rest there. */
      at(now, dt) {
        const wanted = needs();
        back += Math.max(-60 * dt, Math.min(250 * dt, wanted - back)); // a little slower or faster for a while, never a jump
        const t = now - early() - back, k = spots.findIndex((s) => s.t > t);
        if (k < 0) return { spot: last().spot, rests: true };
        if (!k) return { spot: spots[0].spot, rests: false };
        if (k > 1) spots.splice(0, k - 1);
        const [a, b] = spots;
        return { spot: between(a.spot, b.spot, (t - a.t) / (b.t - a.t)), rests: false };
      },
      last: () => last().spot,
    };
  }
  /** Of `now` only what is not as it `was`, for who knows the rest, and when that was. */
  function changed(was, now) {
    if (!was || was.away || now.away) return now;
    const view = Object.fromEntries(Object.entries(now.view).filter(([k, v]) => was.view[k] !== v));
    return { ...Object.fromEntries(["x", "y", "pose"].filter((k) => was[k] !== now[k]).map((k) => [k, now[k]])), ...(Object.keys(view).length && { view }), ...("t" in now && { t: now.t }) };
  }
  window.VoidTogetherCore = { signAt, apart, way, changed };
  if (typeof document === "undefined") return;

  const F = window.VoidField, BEAT = 20_000, CELL = 96;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const el = (tag, cls, into) => { const n = document.createElement(tag); n.className = cls; into?.append(n); return n; };
  const layer = el("div", "tg-layer", F.viewport), news = el("p", "tg-news", document.body);
  news.setAttribute("role", "status");
  const people = new Map(); // everybody signed in, by id, as Void says it; `at` is where they are drawn now, and `eye` what they are seen to look at
  let mine = null; // who sits here, as Void says with its first news
  const me = () => mine;
  const colorOf = (p) => (/^#[0-9a-f]{6}$/i.test(p?.color || "") ? p.color : "#9CC5A1");
  const others = () => [...people.values()].filter((p) => p.here && p.id !== me());

  // ---- What this page says ----
  const mouse = { x: 0, y: 0, inside: false };
  let said = "", saidAt = 0, busy = false, again = false;
  // The line it goes on: only what changed, and nobody waits for an answer. While there is none, each step goes by itself.
  let line = null, there = null, triedAt = -Infinity; // there: what the other end has
  function connect() {
    const id = sessionStorage.getItem("matrix_ui_client_id"), now = performance.now();
    if (line || !id || now - triedAt < 5000) return;
    triedAt = now;
    const ws = line = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/walk?client_id=${encodeURIComponent(id)}`);
    there = null;
    ws.onmessage = () => { there = null; said = ""; }; // it does not know this page yet: the next step is all of it
    ws.onclose = () => { if (line === ws) line = null; };
  }
  function where() {
    const cam = F.camera();
    if (!cam.w || !cam.h || !F.field.classList.contains("open")) return null;
    const on = (x, y) => ({ x: Math.round((x - cam.x) / cam.z), y: Math.round((y - cam.y) / cam.z) });
    const view = { ...on(cam.w / 2, cam.h / 2), w: Math.max(1, Math.round(cam.w / cam.z)) };
    // Asked now, not when it moved: a chat may have opened under it.
    if (!mouse.inside || !F.viewport.contains(document.elementFromPoint(mouse.x, mouse.y))) return { x: view.x, y: view.y, pose: "look", view };
    const v = F.viewport.getBoundingClientRect();
    return { ...on(mouse.x - v.left, mouse.y - v.top), pose: "point", view };
  }
  function tell() {
    if (busy) { again = true; return; }
    if (!others().length) { line?.close(); return; }
    connect();
    const now = document.hidden ? { away: true } : where();
    if (!now) return;
    const words = JSON.stringify(now), at = performance.now();
    now.t = Math.round(at);
    if (words === said && at - saidAt < BEAT) return;
    Object.assign(window.VoidTogether, { sent: window.VoidTogether.sent + 1 });
    said = words; saidAt = at; busy = true; again = false;
    const done = () => setTimeout(() => { busy = false; if (again) tell(); }, Math.max(0, PACE - (performance.now() - at)));
    if (line?.readyState === 1) {
      line.send(JSON.stringify(changed(there, now)));
      there = now;
      return void done();
    }
    fetch("/api/matrix/walk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: sessionStorage.getItem("matrix_ui_client_id"), ...now }), keepalive: true })
      .then((r) => { if (!r.ok) said = ""; }, () => { said = ""; }).finally(done);
  }
  addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch") return;
    Object.assign(mouse, { x: e.clientX, y: e.clientY, inside: true });
    tell();
  }, { passive: true });
  document.documentElement.addEventListener("pointerleave", () => { mouse.inside = false; tell(); });
  document.addEventListener("visibilitychange", tell);
  setInterval(tell, BEAT / 4);

  // ---- What this page shows ----
  const ships = new Map(); // color -> the picture of a ship in it
  const making = import("/matrix/portrait.js").catch(() => null); // no 3D here: the portrait stands alone
  /** Draws the ship in this color into a canvas, `CELL` px large. */
  async function ship(canvas, color) {
    const made = await making;
    if (!made) return;
    if (!ships.has(color)) try { ships.set(color, made.poses(color, [0], CELL)); } catch { return; }
    canvas.width = canvas.height = CELL;
    canvas.getContext("2d").drawImage(ships.get(color), 0, 0, CELL, CELL, 0, 0, CELL, CELL);
  }
  const pilots = (p) => { const s = window.VoidCopilot?.get?.(); return s && (s.owner_id || "owner") === p.id ? s : null; };

  function figure(p) {
    const node = el("button", "tg", layer);
    node.type = "button";
    node.innerHTML = '<svg class="tg-tip" viewBox="0 0 16 18" aria-hidden="true"><path d="M2 1.5v13.2l3.7-3.2 5.6-.6z"/></svg><span class="tg-body"><svg class="tg-way" viewBox="0 0 60 60" aria-hidden="true"><path d="M53 24l6 6-6 6z"/></svg><span class="tg-ship"></span><span class="tg-face"></span><span class="tg-name"></span></span>';
    node.onclick = (e) => {
      if (e.detail) F.viewport.focus({ preventScroll: true }); // the arrow keys fly from there
      if (node.classList.contains("edge")) F.flyTo(p.to.x, p.to.y);
      else if (following === p.id) F.alone();
      else follow(p);
    };
    return node;
  }
  function dress(p) {
    const s = pilots(p), look = JSON.stringify([p.name, p.color, s?.profile || s?.id]);
    if (look === p.look) return;
    p.look = look;
    p.node.style.setProperty("--who", colorOf(p));
    p.node.querySelector(".tg-name").textContent = p.name;
    window.VoidFace(p.node.querySelector(".tg-face"), p);
    const berth = p.node.querySelector(".tg-ship");
    // Who has the copilot of this Void has its ship. Everybody else has one of their own.
    p.node.toggleAttribute("data-copilot", Boolean(s));
    if (s) berth.replaceChildren(Object.assign(new Image(), { alt: "", src: `/matrix/ships/${s.profile || s.id}.png` }));
    else { const c = document.createElement("canvas"); berth.replaceChildren(c); void ship(c, colorOf(p)); }
  }

  let following = null;
  function follow(p) {
    F.lead(() => ({ x: p.eye.x, y: p.eye.y, z: F.camera().w / p.eye.w }), () => { following = null; paint(); });
    following = p.id;
    paint();
  }
  F.field.addEventListener("keydown", (e) => { if (e.key === "Escape") F.alone(); }, true);

  function paint() {
    const cam = F.camera(), v = F.view();
    const led = people.get(following);
    layer.classList.toggle("follows", Boolean(led));
    if (led) layer.style.setProperty("--who", colorOf(led));
    const shown = others().filter((p) => p.node);
    if (!v || !shown.length) return;
    const room = 34, top = v.y * cam.z + cam.y, box = { x: room, y: top + room, w: Math.max(1, cam.w - room * 2), h: Math.max(1, v.h * cam.z - room * 1.5) };
    const signs = apart(shown.map((p) => ({ p, ...signAt({ x: p.at.x * cam.z + cam.x, y: p.at.y * cam.z + cam.y }, box) })), box);
    for (const { p, x, y, edge, turn } of signs) {
      const c = p.node.classList;
      p.sign = { x, y, points: p.pose === "point" && !edge };
      p.node.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`;
      c.toggle("edge", edge);
      c.toggle("points", p.sign.points);
      c.toggle("left", x > cam.w - 170);
      if (edge) p.node.style.setProperty("--turn", `${turn.toFixed(3)}rad`);
      const does = edge ? `Go to ${p.name}` : following === p.id ? `Stop following ${p.name}` : `Follow ${p.name}`;
      if (p.node.title !== does) { p.node.title = does; p.node.setAttribute("aria-label", does); }
      p.node.setAttribute("aria-pressed", String(following === p.id));
    }
  }
  let frame = 0, last = 0;
  function move(now) {
    frame = 0;
    const dt = last ? Math.min(0.25, (now - last) / 1000) : 1 / 60;
    last = now;
    let all = true;
    for (const p of others()) if (p.node) {
      const { spot: [x, y, vx, vy, vw], rests } = still.matches ? { spot: p.way.last(), rests: true } : p.way.at(performance.now(), dt);
      p.at = { x, y };
      p.eye = { x: vx, y: vy, w: vw };
      if (following === p.id) F.led();
      all = rests && all;
    }
    paint();
    if (all) last = 0; else frame = requestAnimationFrame(move);
  }
  const run = () => { frame ||= requestAnimationFrame(move); };

  function goes(p) {
    p.node?.remove();
    p.node = p.look = null;
    if (following === p.id) F.alone();
  }
  /** Void says where they are: all of it, or what changed since. */
  function stands(p, d) {
    if (!p.here || p.id === me()) return;
    const x = d.x ?? p.to?.x, y = d.y ?? p.to?.y, pose = d.pose ?? p.pose, view = (d.view || d.type === "walk") && p.view ? { ...p.view, ...d.view } : d.view;
    if (!view || x == null || y == null) return;
    Object.assign(p, { to: { x, y }, pose, view });
    if (!p.node) { p.at = { x, y }; p.eye = view; p.way = way(); p.node = figure(p); }
    p.way.take(performance.now(), d.t, [x, y, view.x, view.y, view.w]);
    dress(p);
    run();
  }
  function hear(list) {
    const here = new Set(others().map((p) => p.id));
    for (const p of [...people.values()]) if (!list.some((a) => a.id === p.id)) { goes(p); people.delete(p.id); }
    for (const a of list) {
      if (a.kind !== "human") continue;
      const p = people.get(a.id) || {};
      Object.assign(p, { id: a.id, name: a.name, color: a.color, here: a.here });
      people.set(a.id, p);
      if (p.here) stands(p, a); else goes(p);
    }
    const now = others();
    const came = now.filter((p) => !here.has(p.id)), left = [...here].filter((id) => !now.some((p) => p.id === id)).map((id) => people.get(id)).filter(Boolean);
    if (came.length || left.length) news.textContent = [...came.map((p) => `${p.name} is here.`), ...left.map((p) => `${p.name} left.`)].join(" ");
    if (came.length) said = ""; // they do not know yet where this page is
    tell();
    paint();
  }
  addEventListener("void-sse-event", ({ detail: d }) => {
    if (d.type === "init") { said = ""; mine = d.viewer?.id ?? null; }
    if (d.type === "init" || d.type === "presence") hear(d.actors || []);
    else if (d.type === "walk" && people.has(d.id)) stands(people.get(d.id), d);
  });
  addEventListener("void-chat", () => { for (const p of others()) if (p.node) dress(p); });
  F.onChange(() => { tell(); paint(); });

  window.VoidTogether = {
    sent: 0, // how often this page said where it is
    ship,
    color: () => colorOf(people.get(me())),
    /** Where the ship of somebody else is docked on this screen: { x, y, k }, or null when they are not here. */
    berth(id) {
      const p = people.get(id);
      if (!p?.node || !p.sign) return null;
      const v = F.viewport.getBoundingClientRect(), away = p.sign.points ? 26 : 0;
      return { x: v.left + p.sign.x + away, y: v.top + p.sign.y + away - 24, k: 0.42 };
    },
  };
})();

/**
 * The copilot's ship, docked on the person's portrait at the bottom left. Around it are the numbers of the session.
 * It stays docked while the copilot thinks or works elsewhere. Only when there is something to do on the canvas does
 * it open its clamps and fly out, smaller, with a magnetic hand on a cable: the hand takes corners, carries cards and
 * taps what is being talked about. purposes.js says where it goes; this file flies it and draws it.
 */
(() => {
  // ---- Pure: words for numbers. ----
  const short = (n) => (n >= 999_500 ? `${(n / 1e6).toFixed(n < 9_950_000 ? 1 : 0)}M` : n >= 1000 ? `${Math.round(n / 1000)}k` : String(Math.round(n)));
  function until(ms) {
    const min = Math.max(0, Math.round(ms / 60_000));
    if (min < 60) return `${Math.max(1, min)} min`;
    if (min < 48 * 60) return `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ""}`.trim();
    return `${Math.floor(min / 1440)} days ${Math.floor((min % 1440) / 60)} h`;
  }
  const level = (percent) => (percent >= 90 ? "high" : percent >= 70 ? "warm" : "calm");
  /** An open ring: from lower left over the top to lower right. */
  const RING = { from: 142, sweep: 256 };
  function arc(cx, cy, r, from = RING.from, sweep = RING.sweep) {
    const at = (deg) => [cx + r * Math.cos((deg * Math.PI) / 180), cy + r * Math.sin((deg * Math.PI) / 180)].map((n) => n.toFixed(2)).join(" ");
    return `M${at(from)}A${r} ${r} 0 ${sweep > 180 ? 1 : 0} 1 ${at(from + sweep)}`;
  }
  window.VoidDockCore = { short, until, level, arc };
  if (typeof document === "undefined") return;

  const F = window.VoidField;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const C = { x: 80, y: 80 }; // the middle of the rings, inside the dock
  const SCALE = 21; // px of one unit of the ship when docked
  const VIEW = 190; // px of the ship's own drawing
  const SMALL = 0.62; // its size on the canvas
  const RINGS = [["week", 63], ["hours", 56], ["context", 49]];
  const ICONS = {
    account: '<circle cx="12" cy="9" r="3.4"/><path d="M5.5 19a6.6 6.6 0 0 1 13 0"/>',
    quota: '<path d="M5 17a8 8 0 1 1 14 0"/><path d="m12 13 3.4-4"/>',
    context: '<path d="m12 5 7 3.5-7 3.5-7-3.5zM5 12l7 3.5 7-3.5M5 15.5 12 19l7-3.5"/>',
    tokens: '<path d="M12 4v16M4 12h16M6.4 6.4l11.2 11.2M17.6 6.4 6.4 17.6"/>',
    session: '<circle cx="12" cy="12" r="7.5"/><path d="M12 7.8V12l2.8 2"/>',
  };
  const NAMES = { account: "Account", quota: "Quota", context: "Context", tokens: "Tokens", session: "Session" };
  const el = (tag, cls, html) => { const n = document.createElement(tag); if (cls) n.className = cls; if (html) n.innerHTML = html; return n; };

  const dock = el("section");
  dock.id = "ship-dock";
  dock.hidden = true;
  dock.innerHTML = `
    <div class="dk-zone"></div>
    <svg class="dk-rings" viewBox="0 0 170 190" aria-hidden="true">
      ${RINGS.map(([id, r]) => `<g data-ring="${id}"><path class="dk-track" d="${arc(C.x, C.y, r)}"/><path class="dk-fill" pathLength="100" d="${arc(C.x, C.y, r)}"/><path class="dk-hit" data-tell="${id === "context" ? "context" : "quota"}" d="${arc(C.x, C.y, r)}"/></g>`).join("")}
      <g class="dk-clamp">
        <path class="dk-tube" d="M80 108V136"/>
        <path class="dk-claw left" d="M70 112L64 128Q50 133 47 150"/><path class="dk-claw right" d="M90 112L96 128Q110 133 113 150"/>
        <path class="dk-collar" d="M62 107h36M67 112h26"/>
      </g>
      <text class="dk-num" x="37" y="136" text-anchor="end" data-num="week"></text>
      <text class="dk-num" x="123" y="136" text-anchor="start" data-num="context"></text>
    </svg>
    <button type="button" class="dk-ship" data-tell="all" aria-expanded="false"></button>
    ${Object.keys(ICONS).map((id, i) => {
      const a = ((-112 + i * 32) * Math.PI) / 180;
      return `<button type="button" class="dk-sat" data-tell="${id}" aria-expanded="false" aria-label="${NAMES[id]}" style="left:${(C.x + 80 * Math.cos(a)).toFixed(1)}px;top:${(C.y + 80 * Math.sin(a)).toFixed(1)}px"><svg viewBox="0 0 24 24">${ICONS[id]}</svg></button>`;
    }).join("")}`;
  const own = el("canvas", "dk-own");
  own.hidden = true;
  dock.querySelector(".dk-ship").before(own);
  const pop = el("div");
  pop.id = "ship-stats";
  pop.hidden = true;
  pop.setAttribute("role", "status");
  const flyer = el("canvas");
  flyer.id = "ship-body";
  flyer.setAttribute("aria-hidden", "true");
  const line = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  line.id = "ship-lifeline";
  line.setAttribute("aria-hidden", "true");
  line.innerHTML = `<path class="sl-line"/><circle class="sl-ring" r="0"/><path class="sl-cable"/>
    <g class="sl-hand"><path class="sl-finger" d="M-1-13C-9-13-10-4-3.4-1.6"/><path class="sl-finger" d="M1-13C9-13 10-4 3.4-1.6"/><path class="sl-tip" d="M-5.6-3.4-3.2-1.5"/><path class="sl-tip" d="M5.6-3.4 3.2-1.5"/><circle class="sl-palm" cy="-13" r="3.1"/></g>`;
  document.body.append(line, dock, flyer, pop);
  const shipButton = dock.querySelector(".dk-ship");
  const session = () => window.VoidCopilot?.get?.() || null;
  /** Whether the copilot is of who sits here. Else its ship is docked at that person's portrait on the canvas, and here is a ship of one's own. */
  const mine = () => { const by = session()?.owner_id, me = window.VoidViewer?.()?.id; return !by || !me || by === me; };
  const unseen = () => document.documentElement.dataset.phone === "world"; // there the ship is another one (web/app/src/world.tsx), and nothing is drawn for nobody
  const working = () => window.VoidCopilot?.getActivity?.()?.state === "working";

  // ---- The numbers ----
  let stats = null, asked = 0;
  async function refresh(force = false) {
    if (dock.hidden || document.hidden || !mine() || session()?.asks || (!force && Date.now() - asked < 4000)) return;
    asked = Date.now();
    try {
      const d = await (await fetch("/api/copilot/stats", { cache: "no-store" })).json();
      if (d.ok) { stats = d.stats; paintNumbers(); }
    } catch {} // the last ones stay
  }
  const week = () => stats?.limits.find((l) => /^7-day/.test(l.label)) || stats?.limits.find((l) => l.id !== "five_hour") || null;
  const hours = () => stats?.limits.find((l) => /hour/.test(l.label)) || null;
  function paintNumbers() {
    const values = { week: week()?.percent, hours: hours()?.percent, context: stats?.context?.percent };
    for (const [id] of RINGS) {
      const g = dock.querySelector(`[data-ring="${id}"]`), v = values[id];
      g.dataset.level = v == null ? "none" : level(v);
      g.querySelector(".dk-fill").style.strokeDasharray = `${v == null ? 0 : Math.max(1, v)} 200`;
    }
    const say = (id, name) => { dock.querySelector(`[data-num="${id}"]`).innerHTML = values[id] == null ? "" : `${Math.round(values[id])}%<tspan class="dk-unit" x="${id === "week" ? 37 : 123}" dy="11">${name}</tspan>`; };
    say("week", "7 days");
    say("context", "memory"); // the two that matter most, always in sight
    if (open) fill(open);
  }

  const row = (name, value) => { const n = el("div", "dk-row"); n.append(el("span"), el("b")); n.firstChild.textContent = name; n.lastChild.textContent = value; return n; };
  const note = (text) => { const n = el("p", "dk-note"); n.textContent = text; return n; };
  function meter(name, percent, detail) {
    const n = el("div", "dk-meter");
    n.dataset.level = level(percent);
    const bar = el("div", "dk-bar", "<i></i>");
    bar.firstChild.style.width = `${Math.max(1, percent)}%`;
    n.append(row(name, `${Math.round(percent)}%`), bar);
    if (detail) n.append(note(detail));
    return n;
  }
  /** A session before this one: what it left, and what the one after it said. It stays open while the numbers change. */
  const opened = new Set();
  function earlier({ since, until, handover, words }) {
    const n = el("details", "dk-past"), [head, said, left] = [el("summary"), note(words), note(handover)];
    head.textContent = `Session of ${when(Date.parse(since))} to ${when(Date.parse(until))}`;
    left.className = "dk-left";
    n.append(head, said, left);
    n.open = opened.has(since);
    n.ontoggle = () => { if (n.isConnected) opened[n.open ? "add" : "delete"](since); };
    return n;
  }
  const when = (ms) => new Date(ms).toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  const PARTS = {
    account: (s) => (s.account
      ? [["Name", s.account.name], ["Email", s.account.email], ["Organization", s.account.organization], ["Plan", s.account.plan]].filter(([, v]) => v).map(([k, v]) => row(k, v))
      : [note("Its account is not known here.")]),
    quota: (s) => (s.limits.length
      ? s.limits.map((l) => meter(l.label, l.percent, l.resets_at ? `Starts over in ${until(l.resets_at - Date.now())} (${when(l.resets_at)})` : "It has just started over."))
      : [note("No quota reported yet. It arrives with the next reply.")]),
    context: (s) => [
      ...(s.context ? [meter("Memory in use", s.context.percent, `${short(s.context.used)} of ${short(s.context.size)} tokens`)] : [note("Not known yet.")]),
      ...(s.model ? [row("Model", s.model)] : []), ...(s.effort ? [row("Effort", s.effort)] : []),
    ],
    tokens: (s) => (s.tokens
      ? [row("Written", short(s.tokens.written)), row("Read", short(s.tokens.read)), row("Read again from cache", short(s.tokens.reused)),
        ...(s.tokens.replies ? [row("Model calls", String(s.tokens.replies))] : []), ...(s.cost_usd != null ? [row("At list price", `about $${s.cost_usd.toFixed(2)}`)] : [])]
      : [note("Nothing counted yet.")]),
    session: (s) => [
      ...(s.session.since ? [row("On board for", until(Date.now() - Date.parse(s.session.since)))] : []),
      ...(s.session.id ? [row("Session", s.session.id.slice(0, 8))] : []), ...(s.session.terminal ? [row("Terminal", s.session.terminal)] : []),
      ...(s.session.day ? [note(s.session.day)] : []), ...(s.session.before ?? []).map(earlier),
    ],
  };
  let open = null, pinned = false, closing = null;
  function fill(topic) {
    const topics = topic === "all" ? Object.keys(PARTS) : [topic];
    pop.replaceChildren(...topics.map((t) => {
      const part = el("section", "dk-part");
      const h = el("h3");
      h.textContent = NAMES[t];
      part.append(h, ...(stats ? PARTS[t](stats) : [note("Reading…")]));
      return part;
    }));
    pop.classList.toggle("wide", topic === "all");
  }
  function tell(topic) {
    if (!mine()) return; // the numbers are of the owner's copilot
    clearTimeout(closing);
    if (open !== topic) { open = topic; fill(topic); }
    pop.hidden = false;
    const d = dock.getBoundingClientRect();
    pop.style.left = `${Math.min(d.right + 6, innerWidth - pop.offsetWidth - 12)}px`;
    pop.style.bottom = `${Math.max(12, Math.min(innerHeight - d.bottom + 92, innerHeight - pop.offsetHeight - 12))}px`;
    for (const b of dock.querySelectorAll("button[data-tell]")) b.setAttribute("aria-expanded", String(b.dataset.tell === topic));
    dock.dataset.open = topic;
    refresh();
  }
  function hush() {
    clearTimeout(closing);
    open = null;
    pinned = false;
    pop.hidden = true;
    delete dock.dataset.open;
    for (const b of dock.querySelectorAll("button[data-tell]")) b.setAttribute("aria-expanded", "false");
  }
  const leave = () => { if (!pinned) { clearTimeout(closing); closing = setTimeout(hush, 180); } };
  dock.addEventListener("pointerover", (e) => { const t = e.target.closest("[data-tell]"); if (t && e.pointerType !== "touch" && !pinned) tell(t.dataset.tell); });
  dock.addEventListener("pointerleave", leave);
  pop.addEventListener("pointerenter", () => clearTimeout(closing));
  pop.addEventListener("pointerleave", leave);
  dock.addEventListener("click", (e) => {
    const t = e.target.closest("[data-tell]");
    if (!t) return;
    if (!mine()) return document.getElementById("inspect-author").click(); // a ship of one's own: it opens what is one's own
    if (pinned && open === t.dataset.tell) return hush();
    tell(t.dataset.tell);
    pinned = true;
  });
  dock.addEventListener("focusin", (e) => { if (e.target.matches(":focus-visible")) tell(e.target.dataset.tell); });
  dock.addEventListener("focusout", leave);
  addEventListener("pointerdown", (e) => { if (pinned && !dock.contains(e.target) && !pop.contains(e.target)) hush(); });
  addEventListener("keydown", (e) => { if (e.key === "Escape" && open) hush(); });

  // ---- The ship ----
  let art = null; // { renderer, scene, camera, ship, key }
  const pose = { x: 0, y: 0, scale: 1, roll: 0, turn: 0, thrust: 0, show: 1 }; // x, y from its place in the dock, in px
  let state = "docked"; // docked, leaving, out, landing
  const mouse = { x: 0, y: 0 };
  addEventListener("pointermove", (e) => { mouse.x = e.clientX; mouse.y = e.clientY; }, { passive: true });

  const loading = Promise.all([import("three"), import("/matrix/ships.js")]).then(([T, ships]) => {
    const renderer = new T.WebGLRenderer({ canvas: flyer, alpha: true, antialias: true });
    renderer.outputColorSpace = T.SRGBColorSpace;
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
    renderer.setSize(VIEW, VIEW, false);
    const scene = new T.Scene();
    ships.lightFleet(scene);
    const camera = new T.OrthographicCamera(-VIEW / 2, VIEW / 2, VIEW / 2, -VIEW / 2, 0.1, 1000);
    camera.position.z = 400;
    art = { renderer, scene, camera, build: ships.buildShip, ship: null, key: "" };
    dress();
  }).catch(() => { document.body.classList.add("ship-flat"); }); // no 3D here: a patch of its colour stands in

  function dress() {
    const s = session();
    if (!s) return;
    dock.setAttribute("aria-label", `${s.name}'s ship`);
    shipButton.setAttribute("aria-label", `${s.name}: everything about this session`);
    document.documentElement.style.setProperty("--ship", s.id === "claude" ? "#D97757" : /^#[0-9a-f]{3,8}$/i.test(s.color || "") ? s.color : "#8a8f9e");
    own.hidden = mine();
    dock.classList.toggle("guest", !own.hidden);
    for (const n of [dock, document.getElementById("authorship")]) if (own.hidden) n.style.removeProperty("--ship"); else n.style.setProperty("--ship", window.VoidTogether.color());
    if (!own.hidden) { dock.setAttribute("aria-label", "Your ship"); shipButton.setAttribute("aria-label", "You: your profile and your devices"); void window.VoidTogether.ship(own, window.VoidTogether.color()); }
    const key = s.profile || s.id;
    if (!art || art.key === key) return;
    if (art.ship) art.scene.remove(art.ship.model);
    art.ship = art.build(s.profile || s.id);
    art.ship.model.scale.setScalar(SCALE);
    art.scene.add(art.ship.model);
    art.key = key;
  }

  const place = () => {
    if (!mine()) return window.VoidTogether.berth(session().owner_id) || { x: -80, y: innerHeight * 0.6, k: 0.42 }; // nobody here has it: it comes from outside
    const d = dock.getBoundingClientRect(), k = d.width / 170 || 1; return { x: d.left + C.x * k, y: d.top + (C.y - 2) * k, k };
  };
  let tracked = 0; // when purposes.js last drove a frame
  let frame = 0, last = 0, blink = 3, lids = 1, star = 0, eager = 0;
  const flights = new Set();
  function draw(now) {
    frame = 0;
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    for (const step of flights) step(dt);
    const home = place();
    const t = now / 1000, busy = working();
    const live = still.matches ? 0 : 1;
    if (state === "out") follow(home, dt);
    eager += ((busy ? 1 : 0) - eager) * Math.min(1, dt * 4);
    flyer.style.opacity = state === "docked" && !mine() ? 0 : pose.show;
    if (art?.ship && pose.show > 0) {
      const { model, thrust, look, turnStar } = art.ship;
      const bob = state === "docked" ? Math.sin(t * 1.7) * 1.4 * live : 0;
      flyer.style.transform = `translate(${(home.x + pose.x - VIEW / 2).toFixed(1)}px, ${(home.y + pose.y + bob - VIEW / 2).toFixed(1)}px) scale(${(pose.scale * home.k).toFixed(3)})`;
      const dx = Math.max(-1, Math.min(1, (mouse.x - home.x - pose.x) / 420)), dy = Math.max(-1, Math.min(1, (home.y + pose.y - mouse.y) / 320));
      const watch = state === "docked" ? live : 0; // it looks at you, and at what you point at
      const down = state === "out" ? F.hand().side : null; // out there it looks at its hand
      model.rotation.set(1.3 + dy * 0.16 * watch, Math.PI + dx * 0.42 * watch + pose.turn, pose.roll + Math.sin(t * 0.9) * 0.02 * live, "ZXY");
      blink -= dt;
      if (blink < 0) blink = 2.4 + Math.random() * 4.5;
      lids += ((blink < 0.12 ? 0 : 1) - lids) * Math.min(1, dt * 34);
      look(live ? lids : 1, down ? -down.x / 45 : dx * watch, down ? down.y / 60 : dy * watch);
      star += dt * (0.35 + eager * 4) * live;
      turnStar(star);
      thrust(pose.thrust * (0.85 + 0.15 * Math.sin(t * 41)), null);
      art.renderer.render(art.scene, art.camera);
    }
    drawHand(home, dt);
    if (state === "out" && now - tracked < 300) return; // the canvas draws the next one
    if (!dock.hidden && !document.hidden && !unseen() && (live || flights.size)) frame = requestAnimationFrame(draw);
  }
  function track(now) { tracked = now; cancelAnimationFrame(frame); draw(now); }
  const wake = () => { if (!frame && !dock.hidden && !unseen()) { last = 0; frame = requestAnimationFrame(draw); } };

  // ---- Out on the canvas: the ship floats beside its hand, and the hand is where purposes.js says ----
  const body = { x: 0, y: 0, vx: 0, reach: 0, grip: 0, ring: 1, at: { x: 0, y: 0 } };
  const anchor = () => {
    const a = F.arrows().find((o) => o.ship);
    if (!a) return null;
    const v = F.viewport.getBoundingClientRect();
    return { x: a.sx + v.left, y: a.sy + v.top, moving: a.moving };
  };
  function follow(home, dt) {
    const at = anchor();
    if (!at) return;
    const { side } = F.hand(), k = still.matches ? 1 : Math.min(1, dt * 18), was = body.x;
    body.x += (at.x + side.x - body.x) * k;
    body.y += (at.y + side.y - body.y) * k;
    body.vx += ((dt ? (body.x - was) / dt : 0) - body.vx) * Math.min(1, dt * 8);
    pose.x = body.x - home.x;
    pose.y = body.y - home.y;
    pose.scale = SMALL / home.k;
    pose.roll = Math.max(-0.45, Math.min(0.45, -body.vx / 1100)); // it banks into the way it goes
    pose.thrust = 0.35 + Math.min(0.9, Math.abs(body.vx) / 500);
  }

  /** The lifeline to the portrait, the cable, and the hand at its end. */
  function drawHand(home, dt) {
    const [tie, ring, cable, hand] = line.children;
    const away = state !== "docked" && pose.show > 0;
    line.classList.toggle("on", away);
    if (!away) { body.reach = 0; return; }
    const ship = { x: home.x + pose.x, y: home.y + pose.y };
    const from = { x: home.x, y: home.y + 34 * home.k };
    const up = Math.max(30, Math.abs(ship.y - from.y) * 0.55), n = (v) => v.toFixed(1);
    tie.setAttribute("d", `M${n(from.x)} ${n(from.y)}C${n(from.x)} ${n(from.y - up)} ${n(from.x + (ship.x - from.x) * 0.3)} ${n(ship.y + 40)} ${n(ship.x)} ${n(ship.y)}`);

    const at = state === "out" ? anchor() : null, want = F.hand();
    const swift = still.matches ? 1 : Math.min(1, dt * 16);
    body.reach += ((at && want.reach ? 1 : 0) - body.reach) * swift;
    body.grip += ((want.grip ? 1 : 0) - body.grip) * Math.min(1, swift * 1.8);
    const to = at || { x: ship.x, y: ship.y + 40 };
    const far = Math.hypot(to.x - ship.x, to.y - ship.y) || 1, ux = (to.x - ship.x) / far, uy = (to.y - ship.y) / far;
    const size = pose.scale * home.k / SMALL;
    const belly = { x: ship.x + ux * 13 * size, y: ship.y + uy * 13 * size };
    const tucked = 31 * size, end = tucked + (Math.max(tucked, far) - tucked) * body.reach; // tucked under the ship, or down
    const tip = { x: ship.x + ux * end, y: ship.y + uy * end };
    const palm = { x: tip.x - ux * 13, y: tip.y - uy * 13 };
    const sag = 5 * (1 - body.grip) * body.reach; // taut when it holds
    cable.setAttribute("d", `M${n(belly.x)} ${n(belly.y)}Q${n((belly.x + palm.x) / 2 - uy * sag)} ${n((belly.y + palm.y) / 2 + ux * sag)} ${n(palm.x)} ${n(palm.y)}`);
    hand.setAttribute("transform", `translate(${n(tip.x)} ${n(tip.y)}) rotate(${n((Math.atan2(uy, ux) * 180) / Math.PI - 90)}) scale(${Math.min(1, size).toFixed(2)})`);
    const open = (1 - body.grip) * (10 + 20 * body.reach);
    [[0, 1], [1, -1], [2, 1], [3, -1]].forEach(([i, way]) => hand.children[i].setAttribute("transform", `rotate(${n(open * way)} 0 -13)`));
    if (body.ring < 1) {
      body.ring = Math.min(1, body.ring + dt / 0.42);
      ring.setAttribute("cx", n(body.at.x));
      ring.setAttribute("cy", n(body.at.y));
      ring.setAttribute("r", n(4 + 20 * (1 - (1 - body.ring) ** 3)));
    }
    ring.style.opacity = body.ring < 1 ? 0.75 * (1 - body.ring) : 0;
  }
  /** The magnet snaps: on or off, it shows. */
  function click() {
    const at = anchor();
    if (at) Object.assign(body, { ring: 0, at });
    wake();
  }

  const smooth = (t) => (t < 0.5 ? 4 * t ** 3 : 1 - (-2 * t + 2) ** 3 / 2);
  /** Calls each(0..1) every frame for so many seconds. A page nobody looks at arrives at once. */
  let hurry = false; // called out while it lands: the landing is cut short
  const over = (seconds, each) => new Promise((resolve) => {
    if (still.matches || document.hidden || !art?.ship) { each(1); return resolve(); }
    let t = 0;
    const end = () => { flights.delete(step); clearTimeout(guard); each(1); resolve(); };
    const step = (dt) => { t += (dt * (hurry ? 4 : 1)) / seconds; if (t >= 1) end(); else each(t); };
    const guard = setTimeout(end, seconds * 1000 + 1500);
    flights.add(step);
    wake();
  });
  /** Where the flight out becomes a flight on the canvas: just above the dock. */
  function gate() {
    const home = place();
    return { x: home.x + 46, y: home.y - 150 * home.k };
  }
  const travel = (from, to) => (t) => {
    const e = smooth(t), bend = Math.sin(t * Math.PI);
    pose.x = from.x + (to.x - from.x) * e + bend * 26;
    pose.y = from.y + (to.y - from.y) * e;
    pose.scale = from.scale + (to.scale - from.scale) * e;
    pose.roll = -bend * 0.34;
  };

  let task = Promise.resolve();
  let leaving = null;
  function launch() {
    if (state === "out") return Promise.resolve();
    hurry = state === "landing";
    leaving ||= (task = task.then(async () => {
      hurry = false;
      if (state === "docked") {
        state = "leaving";
        document.body.classList.add("ship-away");
        await over(0.1, (t) => { pose.thrust = t * 1.1; pose.x = Math.sin(t * 60) * 1.1 * (1 - t); pose.y = -t * 5; });
        const g = gate(), home = place();
        const path = travel({ x: 0, y: -5, scale: 1 }, { x: g.x - home.x, y: g.y - home.y, scale: SMALL / home.k });
        await over(0.26, (t) => { path(t); pose.thrust = 1.3; });
        Object.assign(body, { x: g.x, y: g.y, vx: 0, reach: 0, grip: 0, ring: 1 });
        F.out({ x: g.x, y: g.y + 54 }); // the hand hangs under it
        state = "out";
        wake();
      }
    }).finally(() => { leaving = null; }));
    return leaving;
  }
  let returning = false;
  async function comeHome() {
    if (returning || state !== "out") return;
    returning = true;
    try {
      const g = gate();
      if (!(await F.home({ x: g.x, y: g.y + 54 }))) return;
      state = "landing";
      const home = place();
      await (task = task.then(() => land({ x: pose.x, y: pose.y, scale: SMALL / home.k }, 0.5)));
    } finally { returning = false; rest(); }
  }
  async function land(from, seconds) {
    const path = travel(from, { x: 0, y: -6, scale: 1 });
    pose.show = 1;
    document.body.classList.add("ship-away");
    await over(seconds, (t) => { path(t); pose.thrust = 0.9 - t * 0.5; });
    document.body.classList.remove("ship-away"); // the clamps close
    await over(0.28, (t) => { pose.y = -6 * (1 - t) + Math.sin(t * Math.PI) * 2; pose.thrust = 0.4 * (1 - t); });
    Object.assign(pose, { x: 0, y: 0, scale: 1, roll: 0, turn: 0, thrust: 0, show: 1 });
    state = "docked";
    wake();
  }

  /** Home a moment after the last thing it did on the canvas. */
  let resting = null;
  function rest() {
    clearTimeout(resting);
    if (dock.hidden || state !== "out") return;
    resting = setTimeout(() => { if (!F.busy()) comeHome(); }, 400);
  }

  function sync() {
    const chatting = Boolean(window.VoidChatState && session());
    if (chatting === !dock.hidden) { if (chatting) dress(); return; }
    dock.hidden = !chatting;
    document.body.classList.toggle("ship-docked", chatting);
    if (!chatting) {
      hush();
      stats = null;
      Object.assign(pose, { x: 0, y: 0, scale: 1, roll: 0, thrust: 0, show: 1 });
      flyer.style.opacity = 0;
      line.classList.remove("on");
      if (state === "out") F.out(null), F.home(gate());
      state = "docked";
      document.body.classList.remove("ship-away");
      return;
    }
    F.useDock({ launch, click, rest, track });
    dress();
    refresh(true);
    // Just picked: it flies from where it was hanging to its place beside you.
    const chosen = window.__voidBoarded === session().id && window.VoidHangarScreen?.[session().id];
    window.__voidBoarded = null;
    if (chosen?.visible) {
      state = "landing";
      const home = place();
      task = task.then(() => loading).then(() => land({ x: chosen.sx - home.x, y: chosen.sy - home.y, scale: chosen.scale / SCALE }, 1.35)).then(rest);
    }
    wake();
  }

  addEventListener("void-chat", sync);
  addEventListener("void-sse-event", (e) => {
    const type = e.detail?.type;
    if (type === "init" || type === "presence") dress(); // whose it is, and in which color
    if (type === "copilot_activity") refresh(); else if (type === "init") refresh(true);
  });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { wake(); refresh(true); rest(); } });
  still.addEventListener("change", wake);
  addEventListener("resize", () => { wake(); if (open) tell(open); });
  setInterval(() => refresh(), 30_000);
  sync();
})();

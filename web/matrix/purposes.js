/**
 * Purposes on an endless canvas: each one is a card, each agent an arrow like a desktop cursor.
 * The field takes the drawn canvas's place (#void-canvas, which sits on top of it); the chat keeps the rest.
 * Words from agents only ever go in as text, never as HTML.
 */
(() => {
  // ---- Pure: camera, time words, arrow motion. Screen = world * z + {x, y}. ----
  const CARD = { w: 360, h: 300 };
  const ZOOM = { min: 0.2, max: 2 };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clampZoom = (z) => (Number.isFinite(z) ? clamp(z, ZOOM.min, ZOOM.max) : 1);
  const num = (v) => (Number.isFinite(v) ? v : 0);

  function zoomAt(cam, sx, sy, factor) {
    const z = clampZoom(cam.z * factor);
    return { z, x: sx - ((sx - cam.x) / cam.z) * z, y: sy - ((sy - cam.y) / cam.z) * z };
  }

  /** The camera that shows every card (by centre), never larger than life. */
  function fit(cards, view, pad = 24) {
    if (!cards.length) return { x: view.w / 2, y: view.h / 2, z: 1 };
    const xs = cards.map((c) => num(c.x));
    const ys = cards.map((c) => num(c.y));
    const left = Math.min(...xs) - CARD.w / 2, right = Math.max(...xs) + CARD.w / 2;
    const top = Math.min(...ys) - CARD.h / 2, bottom = Math.max(...ys) + CARD.h / 2;
    const z = clampZoom(Math.min(1, (view.w - pad * 2) / (right - left), (view.h - pad * 2) / (bottom - top)));
    return { z, x: view.w / 2 - ((left + right) / 2) * z, y: view.h / 2 - ((top + bottom) / 2) * z };
  }

  function duration(ms) {
    const min = Math.max(0, Math.round(ms / 60000));
    if (min < 1) return "less than a minute";
    const h = Math.floor(min / 60);
    return !h ? `${min} min` : min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
  }

  function timeLeft(ms) {
    if (!(ms > 0)) return "time is up";
    if (ms < 60000) return "ends in less than a minute";
    return ms <= 5 * 60000 ? `ends in ${duration(ms)}` : `${duration(ms)} left`;
  }

  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

  /** One movement of a hand: a slightly curved way from here to there, taking longer the farther it is. */
  function hop(from, to, rand = Math.random) {
    const dx = to.x - from.x, dy = to.y - from.y;
    const far = Math.hypot(dx, dy);
    const bend = (rand() - 0.5) * 0.45;
    return {
      from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y },
      ctrl: { x: from.x + dx / 2 - dy * bend, y: from.y + dy / 2 + dx * bend },
      t: 0, dur: clamp(0.5 + far / 110, 0.5, 6) * (0.85 + rand() * 0.3),
    };
  }

  /** Moves an arrow by dt seconds. `next()` gives where to go after a pause: {x, y, wait}. */
  function step(a, dt, next, rand = Math.random) {
    dt = clamp(num(dt), 0, 0.1); // A stalled tab must not throw the arrow across the canvas.
    if (a.hop) {
      a.hop.t = Math.min(1, a.hop.t + dt / a.hop.dur);
      const e = ease(a.hop.t), f = 1 - e, { from, ctrl, to } = a.hop;
      a.x = f * f * from.x + 2 * f * e * ctrl.x + e * e * to.x;
      a.y = f * f * from.y + 2 * f * e * ctrl.y + e * e * to.y;
      if (a.hop.t >= 1) a.hop = null;
    } else if ((a.wait -= dt) <= 0) {
      const to = next(a);
      a.wait = num(to.wait);
      a.hop = hop(a, { x: num(to.x), y: num(to.y) }, rand);
    }
    return a;
  }

  window.VoidPurposesCore = { CARD, ZOOM, clampZoom, zoomAt, fit, duration, timeLeft, ease, hop, step };
  if (typeof document === "undefined") return;

  // ---- The page ----
  const LIVE = new Set(["starting", "working", "waiting"]);
  const WORDS = { starting: "Starting", working: "Working", waiting: "Needs your answer", done: "Done", expired: "Time ran out", stopped: "Stopped", failed: "Failed" };
  const COPILOT = "copilot";
  const FAR = 0.55;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const items = new Map(); // id -> { p, card, parts, lane, moved }
  const arrows = new Map(); // id -> arrow
  const drafts = new Map(); // purpose id -> the answer being typed
  let cam = { x: 0, y: 0, z: 1 };
  let touched = false; // Once the person moves the view, it is theirs.
  let fitted = false;
  let size = { w: 0, h: 0 };
  let formOpen = false;
  let readingId = null;
  let activity = null;
  let frame = 0, last = 0, clock = null, moving = null;

  const el = (tag, cls, text) => {
    const node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  };
  const button = (text, act, cls = "") => {
    const b = el("button", `pf-btn ${cls}`.trim(), text);
    b.type = "button";
    b.onclick = act;
    return b;
  };
  const color = (c) => (/^#[0-9a-f]{3,8}$/i.test(c || "") ? c : "#8a8f9e");
  const setText = (node, text) => { if (node.textContent !== text) node.textContent = text; };

  const field = el("section");
  field.id = "void-field";
  field.setAttribute("aria-label", "Purposes");
  const viewport = el("div", "pf-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "group");
  viewport.setAttribute("aria-label", "Canvas. Arrow keys pan, plus and minus zoom, 0 shows everything.");
  const world = el("div", "pf-world");
  const layer = el("div", "pf-arrows");
  layer.setAttribute("aria-hidden", "true");
  const fitButton = button("Fit", () => { touched = true; showAll(); }, "pf-fit");
  fitButton.setAttribute("aria-label", "Fit: show every purpose");
  const announce = el("div", "pf-sr");
  announce.setAttribute("aria-live", "polite");
  viewport.append(world);
  field.append(viewport, layer, fitButton, announce);
  document.body.append(field);

  // ---- The new-purpose form and the reading sheet, both resting on the field ----
  const form = el("form", "pf-panel pf-new");
  form.hidden = true;
  form.setAttribute("aria-label", "New purpose");
  const goal = el("textarea");
  goal.id = "pf-goal";
  goal.rows = 3;
  goal.maxLength = 500;
  goal.required = true;
  const goalLabel = el("label", "pf-label", "Goal");
  goalLabel.htmlFor = goal.id;
  const times = el("fieldset", "pf-times");
  times.append(el("legend", "pf-label", "Time limit"));
  for (const [min, words] of [[15, "15 min"], [60, "1 h"], [240, "4 h"], [1440, "24 h"]]) {
    const label = el("label");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "ttl";
    radio.value = min;
    radio.defaultChecked = min === 60;
    label.append(radio, el("span", "", words));
    times.append(label);
  }
  const formError = el("p", "pf-error");
  formError.setAttribute("role", "alert");
  const startButton = el("button", "pf-btn primary", "Start");
  const formButtons = el("div", "pf-row");
  formButtons.append(startButton, button("Cancel", () => openForm(false)));
  form.append(el("h2", "", "New purpose"), goalLabel, goal, times,
    el("p", "pf-hint", "The goal and the time can't be changed after it starts."), formError, formButtons);

  const reader = el("article", "pf-panel pf-reader");
  reader.hidden = true;
  reader.tabIndex = -1;
  reader.setAttribute("aria-label", "Full result");
  const readGoal = el("h2");
  const readBody = el("div", "vc");
  const readClose = button("×", () => read(null), "pf-close");
  readClose.setAttribute("aria-label", "Close");
  reader.append(readClose, readGoal, readBody);
  field.append(form, reader);

  const newButton = el("button", "quiet-pill", "New purpose");
  newButton.id = "btn-purpose";
  newButton.type = "button";
  newButton.onclick = () => openForm(true);

  async function post(path, body) {
    try {
      const r = await fetch(`/api/purposes${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const d = await r.json();
      return d.ok ? d : { ok: false, error: d.error, message: d.message || "That did not work." };
    } catch {
      return { ok: false, message: "Void did not answer. Try again." };
    }
  }

  function openForm(on) {
    formOpen = on;
    form.hidden = !on;
    if (on) read(null);
    if (!on) { form.reset(); formError.textContent = ""; }
    sync();
    if (on) goal.focus({ preventScroll: true });
    else if (document.body.classList.contains("chat-open")) newButton.focus({ preventScroll: true });
  }

  goal.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); form.requestSubmit(); }
  });
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (startButton.disabled) return;
    const text = goal.value.trim();
    if (!text) { formError.textContent = "Write the goal first."; return; }
    startButton.disabled = true;
    const d = await post("", { goal: text, ttl_min: Number(new FormData(form).get("ttl")) });
    startButton.disabled = false;
    if (!d.ok) { formError.textContent = d.message; return; }
    openForm(false);
    if (d.purpose) { upsert(d.purpose); sync(); reveal(d.purpose.id); }
  };

  function read(id) {
    const from = readingId;
    readingId = id;
    reader.hidden = !id;
    if (id) {
      openFormQuietly();
      fillReader();
      reader.focus({ preventScroll: true });
    } else if (from) items.get(from)?.parts.more.focus({ preventScroll: true });
  }
  const openFormQuietly = () => { if (formOpen) { formOpen = false; form.hidden = true; sync(); } };
  function fillReader() {
    const p = items.get(readingId)?.p;
    if (!p) return read(null);
    setText(readGoal, p.goal);
    markdown(readBody, p.result || p.question || "");
  }

  function markdown(node, text) {
    if (node.dataset.text === text && node.dataset.drawn) return;
    node.dataset.text = text;
    if (window.VoidMarkdown) { node.dataset.drawn = "1"; window.VoidMarkdown(node, text); }
    else node.textContent = text; // Plain until the renderer arrives.
  }
  addEventListener("void-markdown", () => {
    for (const it of items.values()) if (it.p.result) markdown(it.parts.result, it.p.result);
    if (readingId) fillReader();
  });

  // ---- Cards ----
  function build(p) {
    const card = el("article", "pu");
    card.dataset.id = p.id;
    const parts = {
      head: el("header", "pu-head"), name: el("span", "pu-name"), status: el("span", "pu-status"), word: el("span"),
      goal: el("p", "pu-goal"), time: el("div", "pu-time"), bar: el("i"), left: el("span"), doing: el("p", "pu-doing"),
      question: el("p", "pu-question"), answer: el("form", "pu-answer"), input: el("input"), lane: el("div", "pu-lane"),
      how: el("p", "pu-how"), result: el("div", "pu-result vc"), more: button("Read all", () => read(p.id), "pu-more"),
      note: el("p", "pf-error"), buttons: el("div", "pf-row"),
    };
    parts.head.tabIndex = 0;
    parts.head.title = "Drag to move. With the keyboard: arrow keys.";
    parts.status.append(el("i"), parts.word);
    parts.head.append(parts.name, parts.status);
    const track = el("div", "pu-bar");
    track.setAttribute("aria-hidden", "true");
    track.append(parts.bar);
    parts.time.append(track, parts.left);
    parts.input.type = "text";
    parts.input.placeholder = "Your answer";
    parts.input.setAttribute("aria-label", "Your answer");
    parts.input.value = drafts.get(p.id) || "";
    parts.input.oninput = () => drafts.set(p.id, parts.input.value);
    const send = el("button", "pf-btn primary", "Send");
    parts.answer.append(parts.input, send);
    parts.note.setAttribute("role", "alert");
    parts.result.inert = true; // A preview: links are followed in "Read all".
    parts.answer.onsubmit = async (e) => {
      e.preventDefault();
      const text = parts.input.value.trim();
      if (!text || send.disabled) return;
      send.disabled = true;
      const d = await post("/answer", { id: p.id, text });
      send.disabled = false;
      if (!d.ok) { parts.note.textContent = d.message; return; }
      drafts.delete(p.id);
      parts.input.value = "";
      if (d.purpose) { upsert(d.purpose); sync(); }
    };
    card.append(parts.head, parts.goal, parts.time, parts.doing, parts.question, parts.answer, parts.lane,
      parts.how, parts.result, parts.note, parts.buttons);
    drag(card, parts.head, p.id);
    world.append(card);
    return { p, card, parts, confirm: "", lane: null, moved: null };
  }

  function upsert(p) {
    let it = items.get(p.id);
    const was = it?.p.status;
    if (!it) items.set(p.id, (it = build(p)));
    if (was && was !== p.status) {
      it.confirm = "";
      it.parts.note.textContent = "";
      announce.textContent = `${WORDS[p.status] || p.status}: ${p.goal}`;
    }
    it.p = p;
    draw(it);
  }

  function draw(it) {
    const { p, card, parts } = it;
    const live = LIVE.has(p.status);
    card.dataset.status = p.status;
    card.setAttribute("aria-label", `${WORDS[p.status] || p.status}: ${p.goal}`);
    card.style.setProperty("--agent", color(p.agent?.color));
    const at = it.moved || p;
    card.style.transform = `translate(${num(at.x)}px, ${num(at.y)}px) translate(-50%, -50%)`;
    setText(parts.name, p.agent?.name || "Agent");
    setText(parts.word, WORDS[p.status] || p.status);
    setText(parts.goal, p.goal);
    parts.goal.title = p.goal;
    parts.time.hidden = !live;
    setText(parts.doing, p.doing || (p.status === "starting" ? "Getting ready" : ""));
    parts.doing.hidden = !(live && p.status !== "waiting" && parts.doing.textContent);
    parts.question.hidden = parts.answer.hidden = p.status !== "waiting";
    setText(parts.question, p.question || "");
    parts.lane.hidden = !live;
    const lost = [p.commits > 0 ? `${p.commits} ${p.commits === 1 ? "change" : "changes"} not landed` : "", p.unsaved ? "unsaved files" : ""].filter(Boolean).join(", ");
    parts.how.hidden = live;
    if (!live) {
      const ran = duration(Date.parse(p.ended_at) - Date.parse(p.created_at));
      setText(parts.how, `${WORDS[p.status] || p.status} after ${ran}${lost ? ` · ${lost}` : ""}`);
    }
    parts.result.hidden = live || !p.result || it.confirm === "dismiss";
    if (!live && p.result) markdown(parts.result, p.result);
    drawButtons(it, lost);
    tick(it);
    if (readingId === p.id) fillReader();
  }

  function drawButtons(it, lost) {
    const { p, parts } = it;
    const live = LIVE.has(p.status);
    // A long question or any result can be read whole.
    const more = live ? p.status === "waiting" && (p.question || "").length > 110 : Boolean(p.result) && it.confirm !== "dismiss";
    setText(parts.more, live ? "Read it all" : "Read all");
    const look = [live, p.hc_id || "", it.confirm, lost, more].join("|");
    if (parts.buttons.dataset.look === look) return;
    parts.buttons.dataset.look = look;
    const had = parts.buttons.contains(document.activeElement);
    const ask = (confirm) => () => { it.confirm = confirm; draw(it); sync(); };
    const list = [];
    const act = async (path, body, b) => {
      b.disabled = true;
      const d = await post(path, body);
      b.disabled = false;
      if (d.ok) {
        it.confirm = "";
        if (path === "/dismiss") remove(p.id);
        else if (d.purpose) upsert(d.purpose);
        sync();
      } else if (d.error === "has_unlanded_work") {
        it.confirm = "dismiss";
        draw(it);
        sync();
      } else parts.note.textContent = d.message;
    };
    if (p.hc_id) list.push(button("Terminal", () => {
      document.getElementById("term-sheet").classList.remove("maximized"); // Full size would cover the chat.
      openHcTerminal(it.p.hc_id, it.p.agent?.name);
    }));
    if (live && it.confirm === "stop") {
      list.push(el("span", "pu-ask", "Stop it now?"),
        button("Yes, stop", (e) => act("/stop", { id: p.id }, e.currentTarget), "danger"), button("Keep going", ask("")));
      if (list.length > 3) list.shift(); // The question needs the room.
    } else if (live) list.push(button("Stop", ask("stop")));
    else if (it.confirm === "dismiss") {
      list.push(el("span", "pu-ask", `You would lose ${lost || "work that is not landed"}.`),
        button("Dismiss anyway", (e) => act("/dismiss", { id: p.id, force: true }, e.currentTarget), "danger"), button("Keep", ask("")));
    } else list.push(button("Dismiss", (e) => act("/dismiss", { id: p.id }, e.currentTarget)));
    if (more && !it.confirm) list.push(parts.more);
    parts.buttons.replaceChildren(...list);
    if (had) parts.buttons.querySelector("button")?.focus({ preventScroll: true });
  }

  function tick(it) {
    const { p, parts } = it;
    if (!LIVE.has(p.status)) return;
    const left = Date.parse(p.ends_at) - Date.now();
    const total = Date.parse(p.ends_at) - Date.parse(p.created_at);
    parts.bar.style.transform = `scaleX(${clamp(num(left / total), 0, 1)})`;
    parts.time.classList.toggle("soon", left <= 5 * 60000);
    setText(parts.left, timeLeft(left));
  }

  function remove(id) {
    const it = items.get(id);
    if (!it) return;
    const focused = it.card.contains(document.activeElement);
    window.VoidMarkdown?.(it.parts.result, null);
    it.card.remove();
    items.delete(id);
    drafts.delete(id);
    if (readingId === id) read(null);
    if (focused) viewport.focus({ preventScroll: true });
  }

  function receive(list) {
    if (!Array.isArray(list)) return;
    const seen = new Set();
    for (const p of list) {
      if (!p?.id) continue;
      seen.add(p.id);
      upsert(p);
    }
    for (const id of [...items.keys()]) if (!seen.has(id)) remove(id);
    sync();
  }

  async function load() {
    try {
      const d = await (await fetch("/api/purposes", { cache: "no-store" })).json();
      if (d.ok) receive(d.purposes);
    } catch {} // The next event brings them.
  }

  // ---- Camera ----
  const cards = () => [...items.values()].map((it) => it.moved || it.p);
  function applyCamera() {
    world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    let grid = 24 * cam.z;
    while (grid < 14) grid *= 2;
    viewport.style.backgroundSize = `${grid}px ${grid}px`;
    viewport.style.backgroundPosition = `${cam.x}px ${cam.y}px`;
    const far = cam.z < FAR;
    if (far !== field.classList.contains("far")) { field.classList.toggle("far", far); measure(); }
    if (far) world.style.setProperty("--far-text", `${Math.min(46, 11.5 / cam.z)}px`);
    paint();
  }
  function showAll() {
    cam = fit(cards(), size);
    applyCamera();
  }
  function fitOnce() {
    if (touched || !size.w || !size.h || !items.size) return;
    fitted = true;
    showAll();
  }
  function reveal(id) {
    const it = items.get(id);
    if (!it) return;
    if (!touched) return showAll();
    const at = it.moved || it.p;
    const x = num(at.x) * cam.z + cam.x, y = num(at.y) * cam.z + cam.y;
    if (x > 40 && x < size.w - 40 && y > 40 && y < size.h - 40) return;
    cam = { z: cam.z, x: size.w / 2 - num(at.x) * cam.z, y: size.h / 2 - num(at.y) * cam.z };
    applyCamera();
  }
  const pan = (dx, dy) => { touched = true; cam = { z: cam.z, x: cam.x + dx, y: cam.y + dy }; applyCamera(); };
  const zoom = (factor, x = size.w / 2, y = size.h / 2) => { touched = true; cam = zoomAt(cam, x, y, factor); applyCamera(); };
  const local = (e) => { const r = viewport.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  viewport.addEventListener("wheel", (e) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : 1;
    if (!e.ctrlKey && e.deltaX) return pan(-e.deltaX * unit, -e.deltaY * unit); // A trackpad going sideways.
    const at = local(e);
    zoom(Math.exp(-e.deltaY * unit * (e.ctrlKey ? 0.01 : 0.0015)), at.x, at.y);
  }, { passive: false });

  // One finger or the mouse pans, two pinch.
  const fingers = new Map();
  viewport.addEventListener("pointerdown", (e) => {
    if (e.button > 0 || (e.target.closest("button, input, .pu-head") && !fingers.size)) return;
    moving?.end();
    fingers.set(e.pointerId, local(e));
    viewport.setPointerCapture(e.pointerId);
    viewport.classList.add("panning");
  });
  viewport.addEventListener("pointermove", (e) => {
    const old = fingers.get(e.pointerId);
    if (!old) return hover(local(e));
    const now = local(e);
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    fingers.set(e.pointerId, now);
    if (!other) return pan(now.x - old.x, now.y - old.y);
    const spread = Math.hypot(old.x - other.x, old.y - other.y) || 1;
    zoom(Math.hypot(now.x - other.x, now.y - other.y) / spread, (old.x + other.x) / 2, (old.y + other.y) / 2);
    pan((now.x - old.x) / 2, (now.y - old.y) / 2);
  });
  const lift = (e) => { fingers.delete(e.pointerId); if (!fingers.size) viewport.classList.remove("panning"); };
  viewport.addEventListener("pointerup", lift);
  viewport.addEventListener("pointercancel", lift);

  async function saveMove(id) {
    const it = items.get(id);
    if (!it?.moved) return;
    const at = it.moved;
    const d = await post("/move", { id, x: Math.round(at.x), y: Math.round(at.y) });
    if (it.moved !== at) return; // Moved again meanwhile.
    it.moved = null;
    if (d.ok && d.purpose) upsert(d.purpose);
    else { draw(it); it.parts.note.textContent = d.message || ""; }
    sync();
  }
  function moveCard(id, x, y) {
    const it = items.get(id);
    it.moved = { x, y };
    it.card.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`;
    paint();
  }
  function drag(card, head, id) {
    head.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || fingers.size) return;
      e.stopPropagation();
      const from = items.get(id).moved || items.get(id).p;
      const start = { x: e.clientX, y: e.clientY, cx: num(from.x), cy: num(from.y) };
      let went = false;
      head.setPointerCapture(e.pointerId);
      card.classList.add("dragging");
      const move = (m) => {
        if (!went && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 4) return;
        went = true;
        moveCard(id, start.cx + (m.clientX - start.x) / cam.z, start.cy + (m.clientY - start.y) / cam.z);
      };
      const end = () => {
        head.removeEventListener("pointermove", move);
        head.removeEventListener("lostpointercapture", end);
        card.classList.remove("dragging");
        moving = null;
        if (went) { touched = true; saveMove(id); }
      };
      moving = { end };
      head.addEventListener("pointermove", move);
      head.addEventListener("lostpointercapture", end);
    });
    let later;
    head.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d) return;
      e.preventDefault();
      e.stopPropagation();
      const at = items.get(id).moved || items.get(id).p;
      moveCard(id, num(at.x) + d[0] * 40, num(at.y) + d[1] * 40);
      clearTimeout(later);
      later = setTimeout(() => saveMove(id), 500);
    });
  }

  // The page's ship flies on these keys: what is typed on the field stays on it.
  field.addEventListener("keydown", (e) => {
    if (e.key === "Tab" || e.ctrlKey || e.metaKey || e.altKey) return;
    e.stopPropagation();
    if (e.key === "Escape") {
      if (readingId) read(null);
      else if (formOpen) openForm(false);
      return;
    }
    if (e.target !== viewport) return;
    const d = { ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] }[e.key];
    if (d) pan(...d);
    else if (e.key === "+" || e.key === "=") zoom(1.2);
    else if (e.key === "-") zoom(1 / 1.2);
    else if (e.key === "0") showAll();
    else return;
    e.preventDefault();
  });
  // Tabbing to a card out of sight brings it in.
  viewport.addEventListener("focusin", (e) => {
    const card = e.target.closest(".pu");
    if (!card || !e.target.matches(":focus-visible")) return;
    const r = e.target.getBoundingClientRect(), v = viewport.getBoundingClientRect();
    if (r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom) return;
    pan(v.left + v.width / 2 - (r.left + r.width / 2), v.top + v.height / 2 - (r.top + r.height / 2));
  });

  // ---- Arrows ----
  /** Where each card's arrow stays, read after the cards change and never inside the animation. */
  function measure() {
    for (const it of items.values()) {
      const { lane } = it.parts;
      const c = it.card;
      it.lane = lane.offsetParent && lane.offsetHeight
        ? { x: lane.offsetLeft - c.offsetWidth / 2 + 6, y: lane.offsetTop - c.offsetHeight / 2 + 3 }
        : { x: 24 - c.offsetWidth / 2, y: c.offsetHeight / 2 - 6 };
    }
  }

  const copilot = () => window.VoidCopilot?.get?.() || null;
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  function wanted() {
    const out = new Map();
    for (const it of items.values()) {
      const { p } = it;
      if (!LIVE.has(p.status)) continue;
      const mode = p.status === "waiting" ? "rest" : p.doing ? "work" : "drift";
      out.set(p.id, { mode, it, name: p.agent?.name || "Agent", color: color(p.agent?.color), doing: mode === "work" ? p.doing : "" });
    }
    const s = copilot();
    if (s && items.size) {
      const working = activity?.state === "working";
      out.set(COPILOT, { mode: working ? "busy" : "drift", name: s.name || "Copilot", color: color(s.color), doing: working ? activity.label || "Thinking" : "" });
    }
    return out;
  }

  /** A spot in sight, away from the cards when there is one. */
  function roam() {
    let spot;
    for (let i = 0; i < 6; i++) {
      spot = { x: (20 + Math.random() * Math.max(1, size.w - 90) - cam.x) / cam.z, y: (20 + Math.random() * Math.max(1, size.h - 60) - cam.y) / cam.z };
      if (!cards().some((c) => Math.abs(spot.x - num(c.x)) < CARD.w / 2 && Math.abs(spot.y - num(c.y)) < 140)) break;
    }
    return spot;
  }
  const baseOf = (a) => {
    if (!a.it || (a.mode !== "work" && a.mode !== "rest")) return { x: 0, y: 0 };
    const at = a.it.moved || a.it.p;
    return { x: num(at.x) + num(a.it.lane?.x), y: num(at.y) + num(a.it.lane?.y) };
  };
  function nextSpot(a) {
    if (a.mode === "work") return { x: Math.random() * 44, y: (Math.random() - 0.5) * 6, wait: 0.4 + Math.random() * 2.2 };
    if (a.mode === "rest") return { x: 0, y: 0, wait: 60 };
    if (a.mode === "busy") return { x: a.home.x + (Math.random() - 0.5) * 50 / cam.z, y: a.home.y + (Math.random() - 0.5) * 30 / cam.z, wait: 0.3 + Math.random() * 1.6 };
    return { ...roam(), wait: 0.8 + Math.random() * 3.5 };
  }

  function makeArrow(id, w) {
    const node = el("div", "pf-arrow in");
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 16 20");
    const path = document.createElementNS(svg.namespaceURI, "path");
    path.setAttribute("d", "M1.5 1.5v15l4-3.6 2.7 5.8 3-1.4-2.7-5.6h5.6z");
    svg.append(path);
    const label = el("span");
    const name = el("b"), doing = el("em");
    label.append(name, doing);
    node.append(svg, label);
    layer.append(node);
    const spot = w.it ? { x: 0, y: 0 } : roam();
    const a = { id, node, name, doing, mode: w.mode, it: w.it, x: spot.x, y: spot.y, hop: null, wait: 0, home: spot };
    // A new agent comes into sight beside its own card.
    if (a.mode === "drift" && a.it) Object.assign(a, { x: num(w.it.p.x) - CARD.w / 2 - 34, y: num(w.it.p.y) + 20 });
    return a;
  }

  function syncArrows() {
    const want = wanted();
    for (const [id, w] of want) {
      let a = arrows.get(id);
      if (!a) arrows.set(id, (a = makeArrow(id, w)));
      if (a.mode !== w.mode || a.gone) {
        const old = baseOf(a);
        a.mode = w.mode;
        a.it = w.it;
        const base = baseOf(a);
        a.x += old.x - base.x;
        a.y += old.y - base.y;
        a.home = { x: a.x, y: a.y };
        a.hop = null;
        a.wait = 0;
        clearTimeout(a.gone);
        a.gone = null;
        a.node.classList.remove("out");
        if (still.matches && (a.mode === "work" || a.mode === "rest")) a.x = a.y = 0;
      }
      a.it = w.it;
      a.node.style.setProperty("--agent", w.color);
      a.node.dataset.mode = a.mode;
      setText(a.name, w.name);
      setText(a.doing, clip(w.doing, 60));
    }
    for (const [id, a] of arrows) {
      if (want.has(id) || a.gone) continue;
      // Off it goes: a last move up and away while it fades.
      const old = baseOf(a);
      a.mode = "leaving";
      a.it = null;
      a.x += old.x;
      a.y += old.y;
      a.hop = hop(a, { x: a.x + 120 / cam.z, y: a.y - 90 / cam.z });
      a.hop.dur = 1.1;
      a.wait = 99;
      a.node.dataset.mode = "leaving";
      a.node.classList.add("out");
      a.gone = setTimeout(() => { a.node.remove(); arrows.delete(id); }, still.matches ? 0 : 1100);
    }
  }

  function place(a) {
    const base = baseOf(a);
    a.sx = (base.x + a.x) * cam.z + cam.x;
    a.sy = (base.y + a.y) * cam.z + cam.y;
    a.node.style.transform = `translate3d(${a.sx.toFixed(1)}px, ${a.sy.toFixed(1)}px, 0)`;
    // Near the right edge the name goes to the arrow's left, so it is not cut off.
    const flip = a.sx > size.w - 170;
    if (flip !== a.flip) a.node.classList.toggle("flip", (a.flip = flip));
  }
  function paint() { for (const a of arrows.values()) place(a); }
  function hover(at) {
    for (const a of arrows.values()) a.node.classList.toggle("near", Math.hypot(at.x - a.sx - 8, at.y - a.sy - 10) < 18);
  }

  function animate(now) {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    for (const a of arrows.values()) { step(a, dt, nextSpot); place(a); }
    frame = requestAnimationFrame(animate);
  }
  const sheet = document.getElementById("term-sheet");
  const seen = () => !document.hidden && field.classList.contains("open") && !document.body.classList.contains("canvas-open") && sheet?.hidden !== false;
  function run() {
    const go = seen() && !still.matches && arrows.size > 0;
    if (go && !frame) { last = 0; frame = requestAnimationFrame(animate); }
    else if (!go && frame) { cancelAnimationFrame(frame); frame = 0; }
    const ticking = seen() && items.size > 0;
    if (ticking && !clock) { items.forEach(tick); clock = setInterval(() => items.forEach(tick), 1000); }
    else if (!ticking && clock) { clearInterval(clock); clock = null; }
    paint();
  }

  // ---- Showing and hiding ----
  let settle = null;
  function sync() {
    const chatting = Boolean(window.VoidChatState);
    if (!chatting && formOpen) { formOpen = false; form.hidden = true; }
    const open = chatting && (items.size > 0 || formOpen);
    if (open !== field.classList.contains("open")) {
      // Only now do the field and the chat glide; a window resize moves them at once.
      document.body.classList.add("field-moving");
      clearTimeout(settle);
      settle = setTimeout(() => document.body.classList.remove("field-moving"), 400);
      void field.offsetWidth;
      field.classList.toggle("open", open);
      document.body.classList.toggle("field-open", open);
    }
    document.body.classList.toggle("field-form", formOpen);
    field.classList.toggle("empty", !items.size);
    if (!items.size) { touched = fitted = false; }
    measure();
    if (!fitted) fitOnce();
    syncArrows();
    run();
  }

  new ResizeObserver(([entry]) => {
    size = { w: entry.contentRect.width, h: entry.contentRect.height };
    if (!touched) fitOnce();
    else paint();
  }).observe(viewport);
  const covered = new MutationObserver(() => run());
  covered.observe(document.body, { attributeFilter: ["class"] });
  if (sheet) covered.observe(sheet, { attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", run);
  addEventListener("void-chat", sync);
  addEventListener("void-sse-event", (e) => {
    const d = e.detail;
    if (d?.type === "purposes") receive(d.purposes);
    else if (d?.type === "init") load();
    else if (d?.type === "copilot_activity") { activity = d.activity || null; syncArrows(); run(); }
    else if (d?.type === "copilot_state") { syncArrows(); run(); }
  });

  // The terminal opened from a card takes the field's place, and follows its size.
  const termMount = document.getElementById("term-mount");
  if (termMount) new ResizeObserver(() => { if (termMount.offsetHeight) state.termFit?.fit(); }).observe(termMount);

  function init() {
    document.querySelector(".top-actions")?.prepend(newButton);
    activity = window.VoidCopilot?.getActivity?.() || null;
    load();
    sync();
  }
  window.VoidPurposes = {
    // A reload would take away a goal or an answer half written.
    writing: () => Boolean((formOpen && goal.value.trim()) || [...drafts.values()].some((t) => t.trim())),
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

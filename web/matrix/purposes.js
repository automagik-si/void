/**
 * The canvas, seen through the front window of the ship: an endless grid with coordinates. On it stand the cards
 * copilots deployed (web/app draws those) and the purposes, each with its agent as an arrow, like a desktop cursor.
 * cockpit.js draws the grid, the rulers and the radar; dock.js is the copilot's ship, which becomes an arrow here.
 * Words from agents only ever go in as text, never as HTML.
 */
(() => {
  // ---- Pure: camera, time words, arrow motion. Screen = world * z + {x, y}. ----
  const CARD = { w: 360, h: 300 }; // unless Void says another size (bridge/purposes.mjs)
  const ZOOM = { min: 0.06, max: 2 };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const clampZoom = (z) => (Number.isFinite(z) ? clamp(z, ZOOM.min, ZOOM.max) : 1);
  const num = (v) => (Number.isFinite(v) ? v : 0);

  function zoomAt(cam, sx, sy, factor) {
    const z = clampZoom(cam.z * factor);
    return { z, x: sx - ((sx - cam.x) / cam.z) * z, y: sy - ((sy - cam.y) / cam.z) * z };
  }

  /** The camera that shows every card (by centre, a purpose's size unless it says its own), never larger than life. */
  function fit(cards, view, pad = 24) {
    if (!cards.length) return { x: view.w / 2, y: view.h / 2, z: 1 };
    const edge = (axis, size, side) => cards.map((c) => num(c[axis]) + (side * (c[size] || CARD[size])) / 2);
    const left = Math.min(...edge("x", "w", -1)), right = Math.max(...edge("x", "w", 1));
    const top = Math.min(...edge("y", "h", -1)), bottom = Math.max(...edge("y", "h", 1));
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

  /** Rounded to what a guess is worth, so that it does not tick like a clock. */
  function roughly(ms) {
    const min = ms / 60000, to = min < 10 ? 1 : min < 60 ? 5 : 15;
    return min < 1 ? "a minute" : duration(Math.round(min / to) * to * 60000);
  }

  /**
   * When it may be done, from how long its finished steps took: { words, late, why }. It says that it does not know
   * until two steps are done, and that it no longer knows when a step takes longer than the ones before it.
   */
  function eta(work, now, endsAt) {
    const steps = work?.steps || [], pace = work?.pace;
    if (!steps.length) return null;
    const open = steps.filter((s) => s.state !== "done").length;
    if (!open) return { words: "All steps done, finishing", late: false, why: "" };
    if (!pace || pace.done < 2) return { words: "Too early to say when", late: false, why: "Void says when after two steps are done." };
    const each = (pace.last - pace.from) / pace.done, current = Math.max(0, now - pace.last);
    const slow = current > each;
    const rest = slow ? ((open - 1) * (now - pace.from)) / (pace.done + 1) : open * each - current;
    const why = `${pace.done} steps took ${duration(pace.last - pace.from)}; ${open} to go.`;
    const late = now + rest > endsAt;
    if (slow && open === 1) return { words: "Last step, longer than the others", late: false, why };
    const about = `${slow ? "more than" : "about"} ${roughly(rest)}`;
    return { words: late ? `Needs ${about}: too long` : `Done in ${about}`, late, why };
  }

  /** The few steps there is room for: the one before, the one it is on, and what comes next. */
  function stepWindow(steps, room) {
    let on = steps.findIndex((s) => s.state === "active");
    if (on < 0) on = steps.findIndex((s) => s.state !== "done");
    if (on < 0) on = steps.length;
    const from = clamp(on - 1, 0, Math.max(0, steps.length - room));
    return steps.slice(from, from + room);
  }

  /** What stays listed keeps its place, so that a row moves only when another one came. */
  function keepOrder(before, next) {
    return [...before.filter((x) => next.includes(x)), ...next.filter((x) => !before.includes(x))];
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

  /**
   * A flight of the camera: it rises, crosses and comes down, so far places feel far and are never a blur.
   * (van Wijk and Nuij, "Smooth and efficient zooming and panning".) `at(t)` gives the camera for t in 0..1.
   */
  function flight(from, to, view) {
    const mid = (c) => ({ x: (view.w / 2 - c.x) / c.z, y: (view.h / 2 - c.y) / c.z, w: Math.max(1, view.w) / c.z });
    const a = mid(from), b = mid(to);
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy), rho = 1.3;
    let S, where;
    if (d < 1) {
      S = Math.abs(Math.log(b.w / a.w)) / rho;
      where = (s) => ({ k: S ? s / S : 1, w: a.w * Math.exp(Math.sign(b.w - a.w) * rho * s) });
    } else {
      const r = (w0, w1, end) => {
        const q = (w1 * w1 - w0 * w0 + (end ? -1 : 1) * rho ** 4 * d * d) / (2 * (end ? w1 : w0) * rho * rho * d);
        return -Math.asinh(q);
      };
      const r0 = r(a.w, b.w, false), r1 = r(a.w, b.w, true);
      S = (r1 - r0) / rho;
      where = (s) => ({
        k: (a.w * (Math.cosh(r0) * Math.tanh(rho * s + r0) - Math.sinh(r0))) / (rho * rho * d),
        w: (a.w * Math.cosh(r0)) / Math.cosh(rho * s + r0),
      });
    }
    return {
      seconds: clamp(0.2 + S * 0.26, 0.3, 1.1), // a way to get to work, not a ride
      at(t) {
        if (t >= 1) return { ...to };
        const { k, w } = where(ease(clamp(t, 0, 1)) * S);
        const z = Math.max(1, view.w) / w;
        return { z, x: view.w / 2 - (a.x + dx * k) * z, y: view.h / 2 - (a.y + dy * k) * z };
      },
    };
  }

  const AGENTS = [["claude", "Claude"], ["codex", "Codex"]]; // as in bridge/purpose-agents.mjs

  window.VoidPurposesCore = { AGENTS, CARD, ZOOM, clampZoom, zoomAt, fit, duration, timeLeft, eta, stepWindow, keepOrder, ease, hop, step, flight };
  if (typeof document === "undefined") return;

  // ---- The page ----
  const LIVE = new Set(["starting", "working", "waiting"]);
  const WORDS = { idea: "Idea", starting: "Starting", working: "Working", waiting: "Needs your answer", done: "Done", expired: "Time ran out", stopped: "Stopped", failed: "Failed" };
  const COPILOT = "copilot";
  const FAR = 0.55;
  const STEP_ROWS = 6, FILE_ROWS = 3;
  const CAMERA_KEY = "void.canvas.camera";
  let known = false; // this device was here before: its view stays
  try { known = localStorage.getItem(CAMERA_KEY) !== null; } catch {}
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const small = matchMedia("(max-width: 780px), (max-height: 500px) and (pointer: coarse)"); // a phone: as in small.css and web/app/src/small.ts
  const cardsDrawn = new Map(); // id -> { el, x, y, w, h }: what web/app drew, by top left corner
  const watchers = new Set(); // told whenever the camera or what stands on the canvas changes
  const items = new Map(); // id -> { p, card, parts, lane, moved }
  const arrows = new Map(); // id -> arrow
  const drafts = new Map(); // purpose id -> the answer being typed
  // A crew card (web/app/src/crew.tsx) lists every purpose itself: while one is on the canvas, their cards and arrows are not shown.
  const crews = new Set(); // what stands in the crew cards
  const crewWatchers = new Set();
  let crewList = []; // what they read; a new array only when the purposes changed
  let stale = false;
  const crewId = () => [...cardsDrawn].find(([, c]) => [...crews].some((host) => c.el.contains(host)))?.[0];
  function publish() {
    stale = false;
    crewList = [...items.values()].map((it) => it.p);
    for (const tell of crewWatchers) tell();
  }
  let cam = { x: 0, y: 0, z: 1 };
  let touched = false; // Once the person moves the view, it is theirs.
  addEventListener("void-chat-fold", (e) => { if (!e.detail.first) touched = true; }); // they made the chat smaller or larger: that must not move what they look at
  let fitted = false;
  let back = null; // where the view was when the page loaded itself again (update.js): it stays there, on a phone, too
  try { back = JSON.parse(sessionStorage.getItem("void.canvas.back")); sessionStorage.removeItem("void.canvas.back"); } catch {}
  let size = { w: 0, h: 0 };
  let formOpen = false;
  let readingId = null, readingPicture = false;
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
  field.setAttribute("aria-label", "Canvas");
  const viewport = el("div", "pf-viewport");
  viewport.tabIndex = 0;
  viewport.setAttribute("role", "group");
  viewport.setAttribute("aria-label", "Canvas. Arrow keys or W A S D fly, plus and minus zoom, 0 shows everything.");
  const deck = el("div", "pf-deck"); // leans while the ship flies
  const world = el("div", "pf-world");
  const layer = el("div", "pf-arrows");
  layer.setAttribute("aria-hidden", "true");
  const fitButton = button("Show all", () => { hands(); showAll(); }, "pf-fit");
  fitButton.setAttribute("aria-label", "Show everything on the canvas");
  // On a phone, in the bar at the top (small.css): what waits for the person, one after the other. When nothing does it leads back to the card in front.
  let needs = [];
  const frontButton = button("\u2191 Front", () => {
    hands();
    const top = (c) => (c.y - c.h / 2) * cam.z + cam.y, all = needs.flatMap((id) => (cardsDrawn.has(id) ? { ...cardsDrawn.get(id), id } : [])).sort((a, b) => a.y - b.y);
    const c = all.find((o) => top(o) > roof() + 100) ?? all[0]; // the next one below what one reads now
    if (!c) return toFront();
    const behind = c.el.querySelector(".vt-behind h2 button");
    if (behind) behind.click(); else if (c.el === frontCard().el) toFront(); else window.VoidField.read(c.id);
  }, "pf-front");
  const announce = el("div", "pf-sr");
  announce.setAttribute("aria-live", "polite");
  deck.append(world, layer);
  viewport.append(deck);
  field.append(viewport, fitButton, announce);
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
  const agents = el("fieldset", "pf-times");
  agents.append(el("legend", "pf-label", "Agent"));
  for (const [id, words] of AGENTS) {
    const label = el("label");
    const radio = el("input");
    radio.type = "radio";
    radio.name = "agent";
    radio.value = id;
    radio.defaultChecked = id === "claude";
    label.append(radio, el("span", "", words));
    agents.append(label);
  }
  const formError = el("p", "pf-error");
  formError.setAttribute("role", "alert");
  const startButton = el("button", "pf-btn primary", "Start");
  const formButtons = el("div", "pf-row");
  formButtons.append(startButton, button("Cancel", () => openForm(false)));
  form.append(el("h2", "", "New purpose"), goalLabel, goal, times, agents,
    el("p", "pf-hint", "The goal, the time and the agent can't be changed after it starts."), formError, formButtons);

  const reader = el("article", "pf-panel pf-reader");
  reader.hidden = true;
  reader.tabIndex = -1;
  reader.setAttribute("aria-label", "Full result");
  const readGoal = el("h2");
  const readBody = el("div", "vc"), readPicture = el("div", "pf-picture");
  const readClose = button("×", () => read(null), "pf-close");
  readClose.setAttribute("aria-label", "Close");
  reader.append(readClose, readGoal, readBody, readPicture);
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
    const d = await post("", { goal: text, ttl_min: Number(new FormData(form).get("ttl")), agent: new FormData(form).get("agent") });
    startButton.disabled = false;
    if (!d.ok) { formError.textContent = d.message; return; }
    openForm(false);
    if (d.purpose) { upsert(d.purpose); sync(); reveal(d.purpose.id); }
  };

  /** The whole result or question, or with `picture` the preview at its own size. */
  function read(id, picture = false) {
    const from = readingId, was = readingPicture;
    readingId = id;
    readingPicture = Boolean(id && picture);
    reader.hidden = !id;
    reader.classList.toggle("wide", readingPicture);
    reader.setAttribute("aria-label", readingPicture ? "What it makes" : "Full result");
    readBody.hidden = readingPicture;
    readPicture.hidden = !readingPicture;
    if (was && !readingPicture) window.VoidPreview?.(readPicture, null);
    if (id) {
      openFormQuietly();
      fillReader();
      reader.focus({ preventScroll: true });
    } else if (from) items.get(from)?.parts[was ? "look" : "more"].focus({ preventScroll: true });
  }
  const openFormQuietly = () => { if (formOpen) { formOpen = false; form.hidden = true; sync(); } };
  function fillReader() {
    const it = items.get(readingId), p = it?.p;
    if (!p) return read(null);
    setText(readGoal, p.goal);
    if (readingPicture) { window.VoidPreview?.(readPicture, it.picture, { whole: true }); return; }
    markdown(readBody, p.result || p.question || "");
  }

  function markdown(node, text) {
    if (node.dataset.text === text && node.dataset.drawn) return;
    node.dataset.text = text;
    if (window.VoidMarkdown) { node.dataset.drawn = "1"; window.VoidMarkdown(node, text); }
    else node.textContent = text; // Plain until the renderer arrives.
  }
  addEventListener("void-markdown", () => {
    for (const it of items.values()) { if (it.p.result) markdown(it.parts.result, it.p.result); drawPicture(it); }
    if (readingId) fillReader();
  });

  // ---- Cards ----
  function buildCard(p) {
    const card = el("article", "pu");
    card.dataset.id = p.id;
    const parts = {
      head: el("header", "pu-head"), name: el("span", "pu-name"), status: el("span", "pu-status"), word: el("span"),
      goal: el("p", "pu-goal"), time: el("div", "pu-time"), track: el("div", "pu-bar"), bar: el("i"), left: el("span"), doing: el("p", "pu-doing"),
      question: el("p", "pu-question"), answer: el("form", "pu-answer"), input: el("input"),
      eta: el("span", "pu-eta"), work: el("div", "pu-work"), plan: el("section", "pu-plan"), count: el("h3"), steps: el("ol"),
      shows: el("div", "pu-shows"), frame: el("div", "pu-frame"), preview: el("div", "pu-preview"), empty: el("p", "pu-empty", "What it makes shows here once it draws it."),
      look: button("See it whole", () => read(p.id, true), "pu-look"), made: el("section", "pu-made"), total: el("h3"), files: el("ol"),
      how: el("p", "pu-how"), result: el("div", "pu-result vc"), more: button("Read all", () => read(p.id), "pu-more"),
      note: el("p", "pf-error"), buttons: el("div", "pf-row"),
    };
    parts.head.tabIndex = 0;
    parts.head.title = "Drag to move. With the keyboard: arrow keys.";
    parts.status.append(el("i"), parts.word);
    parts.head.append(parts.name, parts.status);
    parts.track.setAttribute("aria-hidden", "true");
    parts.track.append(parts.bar);
    parts.time.append(parts.eta, parts.track, parts.left);
    parts.plan.append(parts.count, parts.steps);
    parts.made.append(parts.total, parts.files);
    parts.frame.append(parts.preview, parts.empty, parts.look);
    parts.work.append(parts.plan, parts.doing, parts.question, parts.answer, parts.how, parts.result);
    parts.shows.append(parts.frame, parts.made);
    const columns = el("div", "pu-columns");
    columns.append(parts.work, parts.shows);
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
    card.append(parts.head, parts.goal, parts.time, columns, parts.note, parts.buttons);
    drag(card, parts.head, p.id);
    world.append(card);
    // `fresh`: this page saw it before it had a picture, so the picture is drawn here from its first piece.
    return { p, card, parts, confirm: "", lane: null, moved: null, picture: "", version: 0, asked: 0, fresh: !p.work?.preview, piece: null, shown: [] };
  }

  function upsert(p) {
    let it = items.get(p.id);
    const was = it?.p.status;
    if (!it) items.set(p.id, (it = buildCard(p)));
    if (was && was !== p.status) {
      it.confirm = "";
      it.parts.note.textContent = "";
      announce.textContent = `${WORDS[p.status] || p.status}: ${p.goal}`;
    }
    it.p = p;
    stale = true;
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
    setText(parts.name, [p.agent?.name || "Agent", p.agent?.model_name].filter(Boolean).join(" · "));
    setText(parts.word, WORDS[p.status] || p.status);
    setText(parts.goal, p.title || p.goal);
    parts.goal.title = p.goal;
    parts.time.hidden = !live;
    setText(parts.doing, p.doing || (p.status === "starting" ? "Getting ready" : ""));
    parts.doing.hidden = !(live && p.status !== "waiting" && parts.doing.textContent);
    drawWork(it, live);
    parts.question.hidden = parts.answer.hidden = p.status !== "waiting";
    setText(parts.question, p.question || "");
    const lost = [p.commits > 0 ? `${p.commits} ${p.commits === 1 ? "change" : "changes"} not landed` : "", p.unsaved ? "unsaved files" : ""].filter(Boolean).join(", ");
    parts.how.hidden = live || p.status === "idea";
    if (!parts.how.hidden) {
      const ran = duration(Date.parse(p.ended_at) - Date.parse(p.started_at || p.created_at));
      setText(parts.how, `${WORDS[p.status] || p.status} after ${ran}${lost ? ` · ${lost}` : ""}`);
    }
    parts.result.hidden = live || !p.result || it.confirm === "dismiss";
    if (!live && p.result) markdown(parts.result, p.result);
    drawButtons(it, lost);
    tick(it);
    if (readingId === p.id) fillReader();
  }

  /** Makes `list` hold one row per item, and touches only what is different. */
  function rows(list, all, make, fill) {
    while (list.children.length > all.length) list.lastElementChild.remove();
    all.forEach((x, i) => {
      const row = list.children[i] || make();
      if (!row.parentElement) list.append(row);
      fill(row, x);
    });
  }
  const MARKS = { done: ["✓", "Done"], active: ["●", "In progress"], todo: ["○", "To do"] };

  /** Its steps, its files and its picture: all from what its tools did. */
  function drawWork(it, live) {
    const { p, card, parts } = it;
    const work = p.work || {};
    const steps = work.steps || [], files = work.files || [];
    const large = num(p.w) > CARD.w;
    card.dataset.size = large ? "large" : "small";
    card.style.width = large ? `${p.w}px` : "";
    card.style.height = large ? `${num(p.h)}px` : "";
    parts.plan.hidden = !live || p.status === "waiting" || !steps.length;
    setText(parts.count, `${steps.filter((s) => s.state === "done").length} of ${steps.length} steps done`);
    rows(parts.steps, stepWindow(steps, STEP_ROWS), () => {
      const li = el("li"), mark = el("span", "pu-mark");
      mark.setAttribute("role", "img");
      li.append(mark, el("span", "pu-step"));
      return li;
    }, (li, s) => {
      const [mark, say] = MARKS[s.state] || MARKS.todo;
      li.dataset.state = s.state;
      li.title = s.title;
      setText(li.firstChild, mark);
      li.firstChild.setAttribute("aria-label", say);
      setText(li.lastChild, s.title);
    });
    parts.shows.hidden = !large;
    parts.made.hidden = !files.length;
    const count = work.file_count || files.length;
    setText(parts.total, `${count} ${count === 1 ? "file" : "files"} changed`);
    const last = files.slice(-FILE_ROWS);
    it.shown = keepOrder(it.shown, last.map((f) => f.path));
    rows(parts.files, it.shown.map((path) => last.find((f) => f.path === path)), () => {
      const li = el("li"), name = el("span", "pu-file");
      name.append(el("b"), el("small"));
      li.append(name, el("span", "pu-lines"));
      return li;
    }, (li, f) => {
      const cut = f.path.lastIndexOf("/") + 1;
      li.dataset.path = li.title = f.path;
      li.dataset.on = String(live && work.at === "file" && work.file === f.path);
      setText(li.firstChild.firstChild, f.path.slice(cut));
      setText(li.firstChild.lastChild, f.path.slice(0, cut));
      setText(li.lastChild, [f.added && `+${f.added}`, f.removed && `−${f.removed}`].filter(Boolean).join(" "));
    });
    if (work.preview && it.asked !== work.preview) loadPicture(it, work.preview);
    parts.empty.hidden = Boolean(it.picture);
    parts.look.hidden = !it.picture;
  }

  /** The picture comes on its own, only when it changed: events stay small. */
  async function loadPicture(it, version) {
    it.asked = version;
    try {
      const d = await (await fetch(`/api/purposes/preview?id=${encodeURIComponent(it.p.id)}`, { cache: "no-store" })).json();
      if (!d.ok) throw new Error(d.message);
      if (d.version < it.version || items.get(it.p.id) !== it) return;
      it.version = d.version;
      it.picture = String(d.text || "");
      it.parts.empty.hidden = Boolean(it.picture);
      it.parts.look.hidden = !it.picture;
      drawPicture(it);
      if (readingId === it.p.id) fillReader();
    } catch { if (it.asked === version) it.asked = 0; } // the next event asks again
  }
  function drawPicture(it) {
    if (!it.picture || !window.VoidPreview) return;
    window.VoidPreview(it.parts.preview, it.picture, { fresh: it.fresh, onPiece: it.onPiece ||= (piece) => { it.piece = piece; measure(); } });
  }

  function drawButtons(it, lost) {
    const { p, parts } = it;
    const live = LIVE.has(p.status);
    // A long question or any result can be read whole.
    const more = live ? p.status === "waiting" && (p.question || "").length > 180 : Boolean(p.result) && it.confirm !== "dismiss";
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
    const total = Date.parse(p.ends_at) - Date.parse(p.started_at || p.created_at);
    // The time limit is no estimate of when it is done: it shows only when it is about to cut the work off.
    const soon = left <= 5 * 60000;
    parts.bar.style.transform = `scaleX(${clamp(num(left / total), 0, 1)})`;
    parts.track.hidden = parts.left.hidden = !soon;
    parts.time.classList.toggle("soon", soon);
    setText(parts.left, soon ? timeLeft(left) : "");
    const guess = p.status === "waiting" ? null : eta(p.work, Date.now(), Date.parse(p.ends_at));
    parts.eta.hidden = !guess;
    parts.time.hidden = !soon && !guess;
    setText(parts.eta, guess?.words || "");
    parts.eta.title = guess?.why || "";
    parts.eta.classList.toggle("late", Boolean(guess?.late));
  }

  function remove(id) {
    const it = items.get(id);
    if (!it) return;
    const focused = it.card.contains(document.activeElement);
    window.VoidMarkdown?.(it.parts.result, null);
    window.VoidPreview?.(it.parts.preview, null);
    it.card.remove();
    items.delete(id);
    drafts.delete(id);
    stale = true;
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
  const sizeOf = (p) => ({ w: num(p.w) || CARD.w, h: num(p.h) || CARD.h });
  /** Everything standing on the canvas, by its middle. */
  const cards = () => [
    ...[...(crews.size ? [] : items.values())].map((it) => { const at = it.moved || it.p; return { x: num(at.x), y: num(at.y), ...sizeOf(it.p), color: color(it.p.agent?.color), agent: true }; }),
    ...[...cardsDrawn.values()].map((c) => ({ x: c.x + c.w / 2, y: c.y + c.h / 2, w: c.w, h: c.h, color: c.el?.style?.getPropertyValue?.("--agent"), agent: Boolean(c.el?.dataset?.agent) })),
  ];
  const changed = () => { for (const tell of watchers) tell(); };
  let keep = null, zoomed = "";
  function applyCamera() {
    // A layer of its own only while the view moves: Chrome and others draw such a layer once, at its first scale.
    deck.style.willChange = "transform";
    world.style.transform = `translate(${cam.x}px, ${cam.y}px) scale(${cam.z})`;
    offFront();
    clearTimeout(keep); // The next visit starts where this one ended.
    keep = setTimeout(() => { deck.style.willChange = ""; try { localStorage.setItem(CAMERA_KEY, JSON.stringify(middle())); } catch {} tellView(); }, 400);
    const zoom = cam.z.toFixed(2); // names of projects stay readable from far away
    if (zoom !== zoomed) world.style.setProperty("--zoom", (zoomed = zoom));
    const far = cam.z < FAR;
    if (far !== field.classList.contains("far")) { field.classList.toggle("far", far); measure(false); }
    if (far) world.style.setProperty("--far-text", `${Math.min(46, 11.5 / cam.z)}px`);
    paint();
    changed();
  }
  /** The part of the canvas in the window, without what the title and the chat cover. */
  const inWindow = () => ({ x: Math.round(-cam.x / cam.z), y: Math.round((roof() - cam.y) / cam.z), w: Math.round(size.w / cam.z), h: Math.round(Math.max(160, size.h - roof() - lower()) / cam.z) });
  /** Void knows what the person sees, so that a copilot can say "to the right" instead of working out numbers. */
  let told = "";
  function tellView() {
    if (!size.w || !size.h || document.hidden || !field.classList.contains("open")) return;
    const view = JSON.stringify(inWindow());
    if (view === told) return;
    told = view;
    fetch("/api/canvas/view", { method: "POST", headers: { "Content-Type": "application/json" }, body: view }).catch(() => { told = ""; });
  }
  const middle = () => ({ x: Math.round((size.w / 2 - cam.x) / cam.z), y: Math.round((size.h / 2 - cam.y) / cam.z), z: cam.z });
  const centred = (x, y, z) => ({ z, x: size.w / 2 - x * z, y: size.h / 2 - y * z });

  // ---- Flying ----
  let trip = null; // { path, t }
  let lean = { x: 0, y: 0 };
  let engine = 0, engineAt = 0;
  const keys = new Set();
  const speed = { x: 0, y: 0 };
  let flung = false; // a finger let go of the canvas while it moved
  let handsOn = 0; // when the person last moved the view: nobody else takes the controls from them then

  let lead = null; // { to, ended }: the view goes where somebody else looks, until the person moves it themselves
  function letLeadGo() { const was = lead; lead = null; was?.ended(); }
  function fly(to) {
    if (!size.w || !size.h) return;
    letLeadGo();
    if (still.matches || document.hidden) { trip = null; cam = to; applyCamera(); return; }
    trip = { path: flight(cam, to, size), t: 0 };
    startEngine();
  }
  function startEngine() { if (!engine) { engineAt = 0; engine = requestAnimationFrame(burn); } }
  function burn(now) {
    const dt = engineAt ? Math.min(0.05, (now - engineAt) / 1000) : 1 / 60;
    engineAt = now;
    const was = middle();
    if (trip) {
      trip.t = Math.min(1, trip.t + dt / trip.path.seconds);
      cam = trip.path.at(trip.t);
      if (trip.t >= 1) trip = null;
    }
    const push = (a, b) => (b.some((k) => keys.has(k)) ? 1 : 0) - (a.some((k) => keys.has(k)) ? 1 : 0);
    const dx = push(["arrowleft", "a"], ["arrowright", "d"]), dy = push(["arrowup", "w"], ["arrowdown", "s"]);
    for (const [axis, d] of [["x", dx], ["y", dy]]) {
      if (d) flung = false;
      speed[axis] += (d * (keys.has("shift") ? 2600 : 1100) - speed[axis]) * Math.min(1, dt * (d ? 3.2 : flung ? 2.6 : 5));
      if (!d && Math.abs(speed[axis]) < 6) speed[axis] = 0;
    }
    let behind = false;
    if (lead) {
      const goal = lead.to(), k = still.matches ? 1 : 1 - Math.exp(-dt * 8), z = clampZoom(goal.z);
      const x = (size.w / 2 - cam.x) / cam.z, y = (size.h / 2 - cam.y) / cam.z;
      behind = Math.hypot(goal.x - x, goal.y - y) * cam.z > 0.5 || Math.abs(z / cam.z - 1) > 0.002;
      cam = behind ? centred(x + (goal.x - x) * k, y + (goal.y - y) * k, cam.z * (z / cam.z) ** k) : centred(goal.x, goal.y, z);
    }
    if (speed.x || speed.y) cam = { z: cam.z, x: cam.x - speed.x * dt, y: cam.y - speed.y * dt };
    if (flung && keepIn()) speed.x = speed.y = 0;
    applyCamera();
    // Flown by hand, the window leans into the movement, and is level again on arrival.
    const at = middle();
    const vx = ((at.x - was.x) * cam.z) / dt, vy = ((at.y - was.y) * cam.z) / dt;
    const ease2 = Math.min(1, dt * 6);
    const byHand = !flung && (speed.x || speed.y) ? 1 : 0;
    lean = { x: lean.x + (clamp(vy / 260, -7, 7) * byHand - lean.x) * ease2, y: lean.y + (clamp(vx / 260, -7, 7) * byHand - lean.y) * ease2 };
    velocity = { x: vx, y: vy };
    const level = Math.abs(lean.x) < 0.03 && Math.abs(lean.y) < 0.03;
    deck.style.transform = level || still.matches ? "" : `rotateX(${(-lean.x).toFixed(2)}deg) rotateY(${lean.y.toFixed(2)}deg)`;
    if (trip || behind || speed.x || speed.y || keys.size || !level) { engine = requestAnimationFrame(burn); return; }
    engine = 0;
    flung = false;
    velocity = { x: 0, y: 0 };
    changed();
  }
  let velocity = { x: 0, y: 0 };
  const cut = () => { trip = null; letLeadGo(); }; // the person took the controls

  // The canvas fills the screen: the title stands on its top edge, the chat and the docked ship on its lower one.
  const TOP = 64;
  const roof = () => (small.matches ? (document.querySelector(".topbar")?.offsetHeight || TOP) : TOP);
  let words = 0; // how much of the lower edge the chat covers now
  const lower = () => Math.min(size.h * 0.6, small.matches ? words + 12 : Math.max(words + 36, innerWidth > 780 ? 224 : 0));
  const framing = (boxes) => {
    if (small.matches && boxes.length === 1) { // as wide as the screen and from its top on: the rest is a movement of the thumb
      const [b] = boxes, z = clampZoom(Math.min(1, (size.w - 24) / b.w));
      return { z, x: size.w / 2 - b.x * z, y: roof() + 8 - (b.y - b.h / 2) * z };
    }
    const c = fit(boxes, { w: size.w, h: Math.max(160, size.h - TOP - lower()) }, 28);
    return { z: c.z, x: c.x, y: c.y + TOP };
  };
  let strip = null;
  function watchWords() { // the chat is made when there is one (copilot.js)
    const now = document.getElementById("copilot-strip");
    if (!now || now === strip) return;
    strip = now;
    new ResizeObserver(() => {
      const r = strip.getBoundingClientRect();
      if (small.matches && (!r.height || !strip.classList.contains("small"))) return; // a place over the whole page: what lies under it stays as it is
      words = r.height ? innerHeight - r.top : 0;
      document.documentElement.style.setProperty("--chat-covers", `${Math.round(words)}px`);
      if (!touched && !trip) fitOnce();
    }).observe(strip);
  }
  /** The view goes to a box only when it is not already in sight and readable: a view that stays is one less to find again. */
  function inSight(b) {
    const left = (b.x - b.w / 2) * cam.z + cam.x, top = (b.y - b.h / 2) * cam.z + cam.y;
    return cam.z >= 0.6 && left >= 0 && top >= roof() - 8 && left + b.w * cam.z <= size.w && top + b.h * cam.z <= size.h - lower() + 8;
  }
  const bring = (box) => { if (!inSight(box)) fly(framing([box])); };
  let places = [], column = { x: 0, y: 0, w: 1 }; // the places of the projects, and where the queue is in one (web/app/src/queue.ts)
  const framed = (b) => ({ x: b.x + b.w / 2, y: b.y + b.h / 2, w: b.w, h: b.h });
  const everything = () => framing([...cards(), ...places.map(framed)]);
  const showAll = () => fly(everything());
  /** A place fills the view. On a small screen its queue does. */
  function inside(place) {
    const all = framing([framed(place)]), z = Math.min(0.85, (size.w - 32) / column.w);
    return all.z >= 0.5 ? all : { z, x: size.w / 2 - (place.x + column.x + column.w / 2) * z, y: TOP - (place.y + column.y) * z };
  }

  // ---- A small screen: the card in front, and nothing lost past the edge ----
  const frontCard = () => { const all = [...cardsDrawn.values()]; return all.find((c) => c.el?.dataset?.form === "whole") ?? all.sort((a, b) => a.y - b.y)[0]; };
  /** The view on it: from the heading of its project on, with the ship of who leads that, when the card still fits under it. */
  function onFront(c) {
    const head = places.find((p) => p.x === c.x && Math.abs(p.y + p.h - c.y) < 1), all = head && { ...c, y: head.y, h: c.y + c.h - head.y };
    return framing([framed(all && all.h <= size.h - roof() - lower() - 8 ? all : c)]);
  }
  function toFront() { const c = frontCard(); if (c) fly(onFront(c)); else showAll(); }
  /** Whether the way back to the card in front is offered. */
  function offFront() {
    const c = small.matches && frontCard();
    const says = needs.length ? `${needs.length} ${needs.length === 1 ? "needs" : "need"} you` : "\u2191 Front";
    if (frontButton.textContent !== says) { frontButton.textContent = says; frontButton.toggleAttribute("data-needs", needs.length > 0); frontButton.setAttribute("aria-label", needs.length ? `${says}. Show the next one` : "To the card in front"); }
    document.body.classList.toggle("off-front", Boolean(c) && !(cam.z > 0.8 && Math.abs((c.x + c.w / 2) * cam.z + cam.x - size.w / 2) < 60 && (c.y + Math.min(c.h, 200)) * cam.z + cam.y > roof() && c.y * cam.z + cam.y < size.h / 2));
  }
  /** However far a finger throws it, something of what stands here stays in sight. True when it had to be held. */
  function keepIn() {
    const all = cards(), was = cam, left = 120;
    if (!all.length) return false;
    const hold = (axis, side, from, to) => {
      const first = Math.min(...all.map((c) => c[axis] - c[side] / 2)), last = Math.max(...all.map((c) => c[axis] + c[side] / 2));
      return clamp(cam[axis], from + left - last * cam.z, Math.max(from + left - last * cam.z, to - left - first * cam.z));
    };
    cam = { z: cam.z, x: hold("x", "w", 0, size.w), y: hold("y", "h", roof(), size.h - lower()) };
    return cam.x !== was.x || cam.y !== was.y;
  }
  /** The keyboard of a phone takes half of the screen: the field somebody writes in on a card stays over it. */
  function keepField() {
    const at = document.activeElement;
    if (!small.matches || !viewport.contains(at) || !at.matches("input:not(.lp-keys), textarea")) return;
    const r = (at.closest("form") ?? at).getBoundingClientRect(), lowest = size.h - lower() - 12, highest = roof() + 12; // with the button that sends it
    const by = r.bottom > lowest ? Math.max(lowest - r.bottom, highest - r.top) : r.top < highest ? highest - r.top : 0;
    if (by) pan(0, by);
  }
  addEventListener("void-poof", (e) => { if (small.matches) setTimeout(toFront, e.detail.after + 50); });

  function fitOnce() {
    if (touched || !size.w || !size.h) return;
    fitted = true;
    if (back) { touched = true; cam = centred(back.x, back.y, clampZoom(back.z)); applyCamera(); return; }
    const front = small.matches && frontCard();
    if (front) { cam = onFront(front); applyCamera(); return; }
    let saved = null;
    if (known) try { saved = JSON.parse(localStorage.getItem(CAMERA_KEY)); } catch {}
    cam = saved && [saved.x, saved.y, saved.z].every(Number.isFinite) ? centred(saved.x, saved.y, clampZoom(saved.z)) : everything();
    if (!saved && places.length && size.w < 780) cam = inside(places[0]);
    applyCamera();
  }
  function reveal(id) {
    const it = items.get(id);
    if (!it) return;
    if (crews.size) return show({ card: id });
    const at = it.moved || it.p;
    const x = num(at.x) * cam.z + cam.x, y = num(at.y) * cam.z + cam.y;
    if (x > 40 && x < size.w - 40 && y > 40 && y < size.h - 40) return;
    fly(centred(num(at.x), num(at.y), Math.max(0.6, cam.z)));
  }
  const hands = () => { touched = true; if (flung) speed.x = speed.y = 0; flung = false; handsOn = performance.now(); cut(); };
  const pan = (dx, dy) => { hands(); cam = { z: cam.z, x: cam.x + dx, y: cam.y + dy }; applyCamera(); };
  const zoom = (factor, x = size.w / 2, y = size.h / 2) => { hands(); cam = zoomAt(cam, x, y, factor); applyCamera(); };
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
  /**
   * On a small screen a finger pans from anywhere, also from a card. Until it moves it is a press, and belongs to what is
   * under it. Then it keeps to the way it began, up and down or sideways, and the canvas glides on when it lets go.
   */
  const thumb = { went: false, rail: null, trail: [], caught: false, down: 0, till: 0 };
  function thumbDown(e) {
    if (e.target.closest("input, textarea, .lp-screen:focus-within")) return;
    thumb.caught = !fingers.size && flung && Math.hypot(speed.x, speed.y) > 60; // it only stops what glides
    hands();
    fingers.set(e.pointerId, local(e));
    if (fingers.size === 1) Object.assign(thumb, { went: false, rail: null, trail: [], down: e.timeStamp });
    else for (const id of fingers.keys()) { thumb.went = true; thumb.rail = null; viewport.setPointerCapture(id); }
  }
  /** What to move by, or null while it may still be a press. */
  function thumbMove(e, old, now) {
    let dx = now.x - old.x, dy = now.y - old.y;
    if (!thumb.went) {
      if (Math.hypot(dx, dy) < 9) return null;
      thumb.went = true;
      thumb.rail = Math.abs(dy) > 1.7 * Math.abs(dx) ? "y" : Math.abs(dx) > 1.7 * Math.abs(dy) ? "x" : null;
      viewport.setPointerCapture(e.pointerId);
      dx = dy = 0; // no leap
    }
    thumb.trail = [...thumb.trail.filter((p) => e.timeStamp - p.t < 100), { t: e.timeStamp, ...now }];
    return { dx: thumb.rail === "y" ? 0 : dx, dy: thumb.rail === "x" ? 0 : dy };
  }
  function thumbUp(e) {
    if (thumb.went || thumb.caught || e.timeStamp - thumb.down > 500) thumb.till = performance.now() + 120;
    const [first] = thumb.trail, last = thumb.trail.at(-1);
    if (e.type !== "pointerup" || fingers.size || !thumb.went || !first || still.matches) return;
    const t = (last.t - first.t) / 1000;
    if (t < 0.01 || e.timeStamp - last.t > 80) return; // it stood still before it let go
    const vx = thumb.rail === "y" ? 0 : (last.x - first.x) / t, vy = thumb.rail === "x" ? 0 : (last.y - first.y) / t;
    if (Math.hypot(vx, vy) < 120) return;
    Object.assign(speed, { x: -clamp(vx, -4000, 4000), y: -clamp(vy, -4000, 4000) });
    flung = true;
    startEngine();
  }
  // What moves the canvas is no gesture of the browser's: else it would take the next press for the end of its own swing.
  viewport.addEventListener("touchmove", (e) => { if (small.matches && thumb.went && e.cancelable) e.preventDefault(); }, { passive: false });
  viewport.addEventListener("contextmenu", (e) => { if (small.matches && e.pointerType === "touch") e.preventDefault(); });
  viewport.addEventListener("click", (e) => { if (performance.now() < thumb.till) { e.preventDefault(); e.stopPropagation(); } }, true);
  viewport.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch" && small.matches) return thumbDown(e);
    // A live page without the focus does not hold the pointer: a drag over it moves the canvas like anywhere else.
    const page = e.target.closest(".lp-screen:not(:focus-within)");
    if (e.button > 0 || (!page && e.target.closest("button, input, .pu-head, .va-head, .va-body, .vq-name") && !fingers.size)) return;
    moving?.end();
    fingers.set(e.pointerId, local(e));
    viewport.setPointerCapture(e.pointerId);
    viewport.classList.add("panning");
  });
  viewport.addEventListener("pointermove", (e) => {
    const old = fingers.get(e.pointerId);
    if (!old) return;
    const now = local(e);
    const other = [...fingers].find(([id]) => id !== e.pointerId)?.[1];
    if (e.pointerType === "touch" && small.matches && !other) {
      const by = thumbMove(e, old, now);
      if (!by) return;
      fingers.set(e.pointerId, now);
      hands();
      cam = { z: cam.z, x: cam.x + by.dx, y: cam.y + by.dy };
      keepIn();
      return applyCamera();
    }
    fingers.set(e.pointerId, now);
    if (!other) return pan(now.x - old.x, now.y - old.y);
    const spread = Math.hypot(old.x - other.x, old.y - other.y) || 1;
    zoom(Math.hypot(now.x - other.x, now.y - other.y) / spread, (old.x + other.x) / 2, (old.y + other.y) / 2);
    pan((now.x - old.x) / 2, (now.y - old.y) / 2);
  });
  // From far away nobody can answer on a card: a press on one that asks something brings the person to it.
  let press = null;
  field.addEventListener("pointerdown", (e) => { press = { x: e.clientX, y: e.clientY, card: !e.target.closest("button, a") && e.target.closest(".far .va[data-asks]") }; press.behind = /^(short|line)$/.test(press.card?.dataset?.form); }, true);
  viewport.addEventListener("click", (e) => {
    if (!press?.card) return;
    if (!small.matches) { if (Math.hypot(e.clientX - press.x, e.clientY - press.y) < 4) window.VoidField.visit(press.card.dataset.id); return; }
    if (press.behind) return; // it opens, and that shows it
    e.stopImmediatePropagation(); // the chat would open over what it asks
    window.VoidField.read(press.card.dataset.id);
  });
  const lift = (e) => { if (fingers.delete(e.pointerId) && e.pointerType === "touch" && small.matches) thumbUp(e); if (!fingers.size) viewport.classList.remove("panning"); };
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
    dragBy(card, head, () => items.get(id).moved || items.get(id).p, (x, y) => moveCard(id, x, y), () => saveMove(id));
  }
  /** Makes `head` drag `card`: `at()` is where it stands, `moveTo` shows it elsewhere, `save` keeps that. */
  function dragBy(card, head, at, moveTo, save) {
    head.addEventListener("pointerdown", (e) => {
      if (e.button > 0 || fingers.size || e.target.closest("button")) return;
      if (small.matches) return; // there a finger moves the canvas, and where things stand in the column is of this page alone
      e.stopPropagation();
      for (const [id, s] of slides) if (s.node === card) land(id, s); // the hand has it now
      const from = at();
      const start = { x: e.clientX, y: e.clientY, cx: num(from.x), cy: num(from.y) };
      let went = false;
      head.setPointerCapture(e.pointerId);
      card.classList.add("dragging");
      const move = (m) => {
        if (!went && Math.hypot(m.clientX - start.x, m.clientY - start.y) < 4) return;
        went = true;
        moveTo(start.cx + (m.clientX - start.x) / cam.z, start.cy + (m.clientY - start.y) / cam.z);
      };
      const end = () => {
        head.removeEventListener("pointermove", move);
        head.removeEventListener("lostpointercapture", end);
        card.classList.remove("dragging");
        moving = null;
        if (went) { touched = true; save(); }
      };
      moving = { end };
      head.addEventListener("pointermove", move);
      head.addEventListener("lostpointercapture", end);
    });
    let later;
    head.addEventListener("keydown", (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!d || small.matches) return;
      e.preventDefault();
      e.stopPropagation();
      const from = at();
      moveTo(num(from.x) + d[0] * 40, num(from.y) + d[1] * 40);
      clearTimeout(later);
      later = setTimeout(save, 500);
    });
  }

  // The page's ship flies on these keys: what is typed on the field stays on it. "/" goes to the chat (matrix.js).
  field.addEventListener("keydown", (e) => {
    if (e.key === "Tab" || (e.key === "/" && e.target === viewport) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "Escape" && !readingId && !formOpen) return; // it puts Claude's words away (fold.tsx)
    e.stopPropagation();
    if (e.key === "Escape") {
      if (readingId) read(null);
      else if (formOpen) openForm(false);
      return;
    }
    if (e.target !== viewport) return;
    const key = e.key.toLowerCase();
    if (key === "shift" || /^(arrow(left|right|up|down)|[wasd])$/.test(key)) {
      if (key !== "shift") hands();
      keys.add(key);
      startEngine();
    } else if (e.key === "+" || e.key === "=") zoom(1.2);
    else if (e.key === "-") zoom(1 / 1.2);
    else if (e.key === "0") showAll();
    else return;
    e.preventDefault();
  });
  addEventListener("keyup", (e) => keys.delete(e.key.toLowerCase()));
  addEventListener("blur", () => keys.clear());
  viewport.addEventListener("blur", () => keys.clear());
  // Tabbing to a card out of sight brings it in.
  viewport.addEventListener("focusin", (e) => {
    const card = e.target.closest(".pu, .va");
    // A live page takes its keys through a field in its corner: bringing that into view would move the page under the click.
    if (!card || !e.target.matches(":focus-visible") || e.target.matches(".lp-keys")) return;
    if (small.matches && e.target.matches("input, textarea")) return keepField();
    const r = e.target.getBoundingClientRect(), v = viewport.getBoundingClientRect();
    if (r.left >= v.left && r.right <= v.right && r.top >= v.top && r.bottom <= v.bottom) return;
    pan(v.left + v.width / 2 - (r.left + r.width / 2), v.top + v.height / 2 - (r.top + r.height / 2));
  });

  // ---- Arrows ----
  /** What an agent's ship is at: the file, the picture or the step its last tool was about, or its question. */
  function workplace(it) {
    const { p, parts } = it, work = p.work || {};
    if (p.status === "waiting") return parts.question;
    if (work.at === "file") { const row = [...parts.files.children].find((li) => li.dataset.path === work.file); if (row) return row; }
    if (work.at === "preview") return it.piece?.isConnected ? it.piece : parts.frame;
    return parts.steps.querySelector('[data-state="active"]') || parts.doing;
  }
  /**
   * Where each card's ship stays: in the empty edge left of what it works on, so that it covers no words. Read after
   * the cards change and never inside the animation. It flies only when its work is somewhere else than before.
   */
  function measure(flies = true) {
    for (const it of items.values()) {
      const c = it.card, w = c.offsetWidth, h = c.offsetHeight, place = LIVE.has(it.p.status) ? workplace(it) : null;
      const was = it.lane;
      if (place?.getClientRects().length && w && !field.classList.contains("far")) {
        const z = c.getBoundingClientRect().width / w || 1;
        const box = c.getBoundingClientRect(), r = place.getBoundingClientRect();
        const column = place.closest(".pu-work, .pu-shows").getBoundingClientRect(), frame = it.parts.frame.getBoundingClientRect();
        let y = r.top + Math.min(r.height / 2, 11 * z);
        if (it.parts.frame.contains(place)) y = clamp(y, frame.top + 12 * z, frame.bottom - 12 * z); // a piece can be cut off
        it.lane = { x: (column.left - box.left) / z - w / 2 + 4, y: (y - box.top) / z - h / 2 - 4 };
      } else it.lane = { x: 24 - w / 2, y: h / 2 - 6 };
      const a = arrows.get(it.p.id);
      if (!was || !a || a.it !== it || Math.hypot(was.x - it.lane.x, was.y - it.lane.y) < 6) continue;
      if (still.matches || !frame || !flies) { a.x = a.y = 0; a.hop = null; continue; }
      a.x += was.x - it.lane.x;
      a.y += was.y - it.lane.y;
      a.hop = hop(a, { x: 0, y: 0 }, () => 0.62);
      a.hop.dur = clamp(0.5 + Math.hypot(a.x, a.y) / 500, 0.5, 1.1);
    }
  }

  const copilot = () => window.VoidCopilot?.get?.() || null;
  const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

  function wanted() {
    const out = new Map();
    for (const it of items.values()) {
      const { p } = it;
      if (!LIVE.has(p.status)) continue;
      out.set(p.id, { mode: p.status === "waiting" ? "rest" : "work", it, name: p.agent?.name || "Agent", color: color(p.agent?.color), kind: p.agent?.id });
    }
    // The copilot's ship is here only while it does something here; otherwise it is docked (dock.js).
    const s = copilot();
    if (s && ship.out) out.set(COPILOT, { mode: "ship", name: s.name || "Copilot", color: color(s.id === "claude" ? "#D97757" : s.color), kind: s.id });
    return out;
  }

  const baseOf = (a) => {
    if (!a.it) return { x: 0, y: 0 };
    const at = a.it.moved || a.it.p;
    return { x: num(at.x) + num(a.it.lane?.x), y: num(at.y) + num(a.it.lane?.y) };
  };
  // Nothing wanders. An agent's ship is parked on its card; the copilot's goes where a job sends it, and waits there.
  const nextSpot = (a) => ({ ...(a.it ? { x: 0, y: 0 } : { x: a.x, y: a.y }), wait: 60 });

  function makeArrow(id, w) {
    const node = el("div", "pf-arrow in");
    const pic = el("img");
    pic.src = `/matrix/ships/${{ codex: "codex", antigravity: "violet", alex: "human" }[w.kind] || "claude"}.png`;
    pic.alt = "";
    node.classList.toggle("ship", id === COPILOT); // drawn by dock.js, unless the page has no 3D
    node.append(pic);
    layer.append(node);
    const spot = (id === COPILOT && ship.from) || { x: 0, y: 0 };
    const a = { id, node, mode: w.mode, it: w.it, x: spot.x, y: spot.y, hop: null, wait: 60, home: spot };
    return a;
  }

  function syncArrows() {
    const want = wanted();
    for (const [id, w] of want) {
      let a = arrows.get(id);
      if (!a) arrows.set(id, (a = makeArrow(id, w)));
      if (a.it && a.it === w.it && !a.gone) a.mode = w.mode; // measure() already sent it to its question, or back to work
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
        if (a.it) a.x = a.y = 0;
      }
      a.it = w.it;
      a.node.style.setProperty("--agent", w.color);
      a.node.dataset.mode = a.mode;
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
    // At work it is part of its card and as large as the card is; from far away it keeps its size, to be found.
    if (a.mode !== "leaving") a.size = a.it && cam.z >= FAR ? 0.7 * cam.z : 1;
    a.node.style.transform = `translate3d(${a.sx.toFixed(1)}px, ${a.sy.toFixed(1)}px, 0) scale(${num(a.size).toFixed(3)})`;
  }
  function paint() { for (const a of arrows.values()) place(a); }
  function animate(now) {
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    for (const a of arrows.values()) step(a, dt, nextSpot);
    for (const tell of ship.frames) tell(Math.min(dt, 0.1));
    paint();
    if (ship.out) dock?.track?.(now); // in the same frame, so the hand is exactly on what it holds
    frame = requestAnimationFrame(animate);
  }
  const sheet = document.getElementById("term-sheet");
  const seen = () => !document.hidden && field.classList.contains("open") && sheet?.hidden !== false;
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
    const open = chatting; // The window is always there: an empty canvas is a place to go, not a missing panel.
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
    field.classList.toggle("empty", !items.size && !cardsDrawn.size);
    if (stale) publish();
    measure();
    if (!fitted) fitOnce();
    syncArrows();
    run();
    changed();
  }

  new ResizeObserver(([entry]) => {
    const at = size.w && fitted ? middle() : null, before = size;
    size = { w: entry.contentRect.width, h: entry.contentRect.height };
    if (!at) return fitOnce();
    if (!size.w || !size.h) return;
    if (small.matches) { // the keyboard comes and goes: what one reads stays where it is. Turned around, the cards have another width
      if (size.w === before.w) { applyCamera(); return keepField(); }
      trip = null;
      const front = frontCard();
      cam = front ? onFront(front) : centred(at.x, at.y, at.z);
      return applyCamera();
    }
    trip = null;
    cam = centred(at.x, at.y, at.z); // the same place stays in the middle
    applyCamera();
  }).observe(viewport);
  watchWords();
  const covered = new MutationObserver(() => { watchWords(); run(); }); // the class says whether the chat is open
  covered.observe(document.body, { attributeFilter: ["class"] });
  if (sheet) covered.observe(sheet, { attributeFilter: ["hidden"] });
  document.addEventListener("visibilitychange", run);
  still.addEventListener("change", run);
  addEventListener("void-chat", sync);
  addEventListener("void-sse-event", (e) => {
    const d = e.detail;
    if (d?.type === "purposes") receive(d.purposes);
    else if (d?.type === "init") { load(); told = ""; setTimeout(tellView, 600); }
    else if (d?.type === "copilot_state") { syncArrows(); run(); }
  });

  // The terminal opened from a card takes the field's place, and follows its size.
  const termMount = document.getElementById("term-mount");
  if (termMount) new ResizeObserver(() => { if (termMount.offsetHeight) state.termFit?.fit(); }).observe(termMount);

  function init() {
    document.querySelector(".top-actions")?.prepend(frontButton, newButton);
    load();
    sync();
  }
  // ---- The copilot's ship on the canvas: where it flies, what its magnetic hand does ----
  let dock = null;
  // `side` is where the ship floats, seen from its hand, in px of the screen. `reach`: the hand is down. `grip`: it holds.
  const ship = { out: false, homing: null, from: null, job: null, frames: new Set(), side: { x: 0, y: -54 }, reach: false, grip: false };
  const queue = [];
  const mine = () => arrows.get(COPILOT);
  const frames = (each) => new Promise((resolve) => { // each(dt) returns true when it is finished
    if (!frame) return resolve();
    const go = (dt) => { if (!frame || !mine() || each(dt)) { ship.frames.delete(go); resolve(); } };
    ship.frames.add(go);
    setTimeout(() => { ship.frames.delete(go); resolve(); }, 8000); // a stalled page never holds a card back
  });
  const pause = (seconds) => frames((dt) => (seconds -= dt) <= 0);
  function glide(to, seconds) {
    const a = mine();
    if (!a) return Promise.resolve();
    a.hop = hop(a, to, () => 0.62);
    a.hop.dur = seconds ?? clamp(0.12 + Math.hypot(to.x - a.x, to.y - a.y) * cam.z / 2000, 0.18, 0.5);
    return frames(() => !a.hop);
  }
  /** The hand goes down and snaps shut on what is under it, or only taps it. */
  async function grab() { ship.reach = true; await pause(0.1); ship.grip = true; dock?.click?.(); await pause(0.05); }
  async function letGo() { ship.grip = false; dock?.click?.(); await pause(0.08); ship.reach = false; }
  const side = (x, y) => { ship.side = { x, y }; };
  // What the copilot does for somebody else moves nobody's view.
  const mayFly = () => performance.now() - handsOn > 4000 && !lead && window.VoidCopilot?.forMe?.() !== false;

  /** One job at a time, in order. The first one calls the ship out; after the last one it goes home. */
  async function work() {
    if (ship.job) return;
    for (let job; (job = queue.shift()); ) {
      ship.job = job;
      ship.homing = null; // on its way home: it turns around
      try {
        if (dock && !ship.out) await dock.launch();
        syncArrows();
        run();
        await job.go();
      } catch (err) { console.error(err); } finally { job.end?.(); ship.job = null; ship.reach = ship.grip = false; }
    }
    syncArrows();
    dock?.rest?.();
  }
  const order = (go, end) => { queue.push({ go, end }); work(); };

  /** Brings a card that is being drawn into the window. */
  function follow(c) {
    const h = clamp(c.h, 320, 900); // it has hardly any height yet
    bring({ x: c.x + c.w / 2, y: c.y + h / 2, w: c.w, h });
  }

  /** A new card: the hand takes its corner, pulls it open, and holds on for as long as it is being written. */
  function deploy(id, writing) {
    let c = cardsDrawn.get(id);
    if (!c) return;
    const show = () => { c.el.classList.remove("coming", "opening"); c.el.style.clipPath = ""; };
    if (still.matches || document.hidden || !field.classList.contains("open")) return show();
    c.el.classList.add("coming");
    order(async () => {
      c = cardsDrawn.get(id) || c; // it may have got another place while the ship came
      if (mayFly()) follow(c);
      side(-34, -44);
      await glide({ x: c.x + 5, y: c.y + 5 });
      await grab();
      c.el.classList.replace("coming", "opening");
      side(48, -30);
      const a = mine();
      let t = 0;
      await frames((dt) => {
        c = cardsDrawn.get(id) || c; // it grows while it is written
        t = Math.min(1, t + dt / 0.4);
        const e = ease(t), w = Math.max(10, c.w * e), h = Math.max(10, c.h * e);
        c.el.style.clipPath = `inset(-2px calc(100% - ${w.toFixed(1)}px) calc(100% - ${h.toFixed(1)}px) -2px round 20px)`;
        if (a) { a.hop = null; a.x = c.x + w - 5; a.y = c.y + h - 5; }
        return t >= 1;
      });
      show();
      while (writing() && mine()) {
        const until = performance.now() + 6000;
        await frames((dt) => {
          c = cardsDrawn.get(id) || c;
          const k = Math.min(1, dt * 9);
          a.x += (c.x + c.w - 5 - a.x) * k;
          a.y += (c.y + c.h - 5 - a.y) * k;
          return !writing() || performance.now() > until;
        });
        if (!frame) break;
      }
      c = cardsDrawn.get(id) || c;
      if (mayFly() && (c.y + c.h) * cam.z + cam.y > size.h - lower()) fly(framing([{ x: c.x + c.w / 2, y: c.y + c.h / 2, w: c.w, h: c.h }]));
      await glide({ x: c.x + c.w - 5, y: c.y + c.h - 5 }, 0.15);
      glow(c.el);
      await letGo();
    }, show);
  }
  /** New pieces of a card: they stay hidden until the hand puts each one down. */
  function build(id, nodes) {
    const c = cardsDrawn.get(id);
    if (!c || still.matches || document.hidden || !field.classList.contains("open")) return;
    const land = (n) => { n.classList.remove("va-coming"); n.classList.add("va-landed"); setTimeout(() => n.classList.remove("va-landed"), 700); };
    nodes.forEach((n) => n.classList.add("va-coming"));
    order(async () => {
      if (mayFly()) follow(cardsDrawn.get(id) || c);
      side(0, -54);
      for (const n of nodes.slice(0, 8)) {
        if (!n.isConnected) continue;
        const r = n.getBoundingClientRect(), v = viewport.getBoundingClientRect();
        await glide({ x: (r.left + r.width / 2 - v.left - cam.x) / cam.z, y: (r.top + Math.min(20, r.height / 2) - v.top - cam.y) / cam.z });
        await grab();
        land(n);
        await letGo();
      }
    }, () => nodes.forEach((n) => { if (n.classList.contains("va-coming")) land(n); }));
  }
  /** Claude writes in the open (web/app/src/open-words.tsx): the ship stands where `at()` says, in px of the screen, while `busy()`. Work on a card goes first. */
  function attend(at, busy) {
    if (still.matches || small.matches || document.hidden || !field.classList.contains("open")) return;
    order(async () => {
      const first = busy() && at();
      if (!first) return;
      side(0, 0);
      document.body.classList.add("ship-writes"); // its line would run across the words
      try {
        await glide(inWorld(first), 0.45);
        const a = mine();
        while (a && busy() && !queue.length && frame) {
          const until = performance.now() + 6000;
          await frames((dt) => {
            const p = at();
            if (p) { const to = inWorld(p), k = Math.min(1, dt * 9); a.x += (to.x - a.x) * k; a.y += (to.y - a.y) * k; }
            return !busy() || queue.length || performance.now() > until;
          });
        }
      } finally { document.body.classList.remove("ship-writes"); }
      if (busy() && queue.length) setTimeout(() => attend(at, busy), 300);
    });
  }
  function glow(node) {
    node.classList.remove("lit");
    void node.offsetWidth;
    node.classList.add("lit");
    setTimeout(() => node.classList.remove("lit"), 2600);
  }

  /** Takes the person to a card, or to a place: the ship goes there, the window follows, and the hand taps it. */
  function show({ card, x, y }) {
    if (crews.size && items.has(card)) card = crewId(); // a purpose is in the crew card then
    const drawn = card && cardsDrawn.get(card);
    const c = drawn && tows.has(card) ? { ...drawn, ...tows.get(card).to } : drawn; // still being carried: where it will be
    const it = card && items.get(card);
    if (card && !c && !it) return false;
    const at = it ? it.moved || it.p : null;
    const box = c ? { x: c.x + c.w / 2, y: c.y + c.h / 2, w: c.w, h: c.h } : at ? { x: num(at.x), y: num(at.y), w: sizeOf(it.p).w, h: it.card.offsetHeight || CARD.h } : { x, y, w: 500, h: 320 };
    touched = true;
    order(async () => {
      bring(box);
      side(0, -54);
      await glide(card ? { x: box.x + box.w * 0.3, y: box.y - box.h / 2 + 4 } : { x, y });
      const node = c?.el || it?.card;
      await grab();
      if (node) glow(node);
      await letGo();
      await pause(0.35);
    });
    return true;
  }

  /**
   * The copilot moves a card: its ship takes it by the top edge and carries it over. Moved again before it is there, it
   * is carried on from where it is. Returns where to draw the card until `done()`, or null when nobody would see it.
   */
  const tows = new Map(); // id -> { at, to, done }
  function tow(id, from, to, done) {
    const under = tows.get(id);
    if (under) { Object.assign(under, { to, done }); return under.at; }
    const c = cardsDrawn.get(id);
    if (!c || still.matches || document.hidden || !field.classList.contains("open")) return null;
    const trip = { at: from, to, done };
    tows.set(id, trip);
    order(async () => {
      const box = (p) => ({ x: p.x + c.w / 2, y: p.y + c.h / 2, w: c.w, h: c.h });
      const held = (p) => ({ x: p.x + c.w / 2, y: p.y + 4 });
      side(0, -54);
      await glide(held(trip.at));
      await grab();
      c.el.classList.add("dragging");
      const a = mine();
      for (let to = null; to !== trip.to && a && frame; ) {
        to = trip.to;
        if (mayFly()) bring(box(to)); // the view goes where the card will be, not to where it was
        const from = trip.at, seconds = clamp(Math.hypot(to.x - from.x, to.y - from.y) * cam.z / 1400, 0.3, 0.7);
        let t = 0;
        await frames((dt) => {
          t = Math.min(1, t + dt / seconds);
          const e = ease(t);
          trip.at = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e };
          c.el.style.transform = `translate(${trip.at.x}px, ${trip.at.y}px)`;
          changed(); // who works on it goes along
          Object.assign(a, held(trip.at), { hop: null });
          return t >= 1 || trip.to !== to;
        });
      }
      tows.delete(id);
      trip.done();
      glow(c.el);
      await letGo();
    }, () => { c.el.classList.remove("dragging"); if (tows.delete(id)) trip.done(); });
    return trip.at;
  }

  // ---- The queue moves on: web/app says where its cards go, and they all go together, once ----
  const slides = new Map(); // card id -> { node, from, at, to }, each { x, y, h }
  const pace = { t: 0, last: 0, frame: 0, from: 0, soft: false };
  const put = (s, p) => { s.at = p; s.node.style.transform = `translate(${p.x}px, ${p.y}px)`; s.node.style.height = `${p.h}px`; };
  function land(id, s) { put(s, s.to); s.node.style.height = ""; s.node.classList.remove("sliding", "ahead"); slides.delete(id); }
  function slideOn(now) {
    pace.frame = 0;
    if (now >= pace.from) pace.t = Math.min(1, pace.t + (pace.last ? Math.min(0.1, (now - pace.last) / 1000) : 0) / (pace.soft ? 0.85 : 0.75));
    pace.last = now;
    const e = pace.soft ? 1 - (1 - pace.t) ** 3 : ease(pace.t);
    for (const [id, s] of slides) {
      if (pace.t >= 1 || !s.node.isConnected) { land(id, s); continue; }
      put(s, { x: s.from.x + (s.to.x - s.from.x) * e, y: s.from.y + (s.to.y - s.from.y) * e, h: s.from.h + (s.to.h - s.from.h) * Math.min(1, e) });
    }
    changed(); // who works on them goes along
    if (slides.size) pace.frame = requestAnimationFrame(slideOn); else Object.assign(pace, { last: 0, soft: false });
  }
  /** One more goes: those on their way start again from where they are, so that they stay together. */
  function slide(id, node, from, to) {
    if (still.matches || document.hidden || !field.classList.contains("open")) return;
    for (const s of slides.values()) s.from = s.at;
    const s = slides.get(id) ?? { node, from, at: from };
    Object.assign(s, { to });
    slides.set(id, s);
    node.classList.add("sliding");
    node.classList.toggle("ahead", to.x < s.from.x || (to.x === s.from.x && to.y < s.from.y)); // over those it passes
    put(s, s.at);
    pace.t = 0;
    pace.frame ||= requestAnimationFrame(slideOn);
  }
  document.addEventListener("visibilitychange", () => { if (document.hidden) for (const [id, s] of slides) land(id, s); });

  const inWorld = (p) => { const v = viewport.getBoundingClientRect(); return { x: (p.x - v.left - cam.x) / cam.z, y: (p.y - v.top - cam.y) / cam.z }; };

  window.VoidField = {
    field, world, viewport, deck,
    /** Where a deployed card stands now, also while it is carried. */
    card(id) { const c = cardsDrawn.get(id); return c ? { ...c, ...tows.get(id)?.at, ...slides.get(id)?.at } : null; },
    slide,
    sliding: (id) => slides.has(id),
    /** A card went with a poof: the others wait `ms`, close up and settle. */
    hold(ms) { pace.from = Math.max(pace.from, performance.now() + ms); pace.soft = true; },
    /** Takes the person to a card, with `room` px beside it for who works there. */
    visit(id, room = 0) {
      const c = cardsDrawn.get(id);
      if (!c) return;
      touched = true;
      bring({ x: c.x + (c.w - room) / 2, y: c.y + c.h / 2, w: c.w + room, h: c.h });
      glow(c.el);
    },
    camera: () => ({ ...cam, ...size, velocity, flying: Boolean(engine) }),
    view: () => (size.w && size.h ? inWindow() : null),
    middle, cards, fly, show, deploy, build, attend, tow, showAll, pan, mayFly: () => mayFly(),
    /** Where the projects are. A new device sees them all, a small one the first. */
    setPlaces(all, at) { const first = !places.length && all.length; places = all; column = at; if (first || small.matches) fitOnce(); },
    /** The cards that wait for the person, in the order of the queue. */
    needs(ids) { needs = ids; offFront(); },
    enter: (place) => { hands(); fly(small.matches ? framing([framed(place)]) : inside(place)); },
    flyTo: (x, y, z = Math.max(0.6, cam.z)) => { touched = true; fly(centred(x, y + (lower() - roof()) / 2 / z, z)); },
    /** On a small screen: a card from its top on, as wide as the screen. `atOnce`: without a flight, for a page that opens there. */
    read(id, atOnce) {
      const c = cardsDrawn.get(id);
      if (!c || !small.matches) return;
      touched = true;
      if (!atOnce) return fly(framing([framed(c)]));
      trip = null; cam = framing([framed(c)]); applyCamera();
    },
    /** The view stays where `to()` says, { x, y, z }, until the person moves it: then `ended()`. Asked again after each `F.led()`. */
    lead(to, ended) { letLeadGo(); touched = true; trip = null; lead = { to, ended }; startEngine(); },
    led: () => { if (lead) startEngine(); },
    alone: letLeadGo,
    arrows: () => [...arrows.values()].filter((a) => !a.gone && (!crews.size || a.id === COPILOT)).map((a) => ({ x: baseOf(a).x + a.x, y: baseOf(a).y + a.y, sx: a.sx, sy: a.sy, color: a.node.style.getPropertyValue("--agent"), ship: a.id === COPILOT, moving: Boolean(a.hop) })),
    /** How the ship floats over its hand, for dock.js. */
    hand: () => ({ side: ship.side, reach: ship.reach, grip: ship.grip }),
    onChange(tell) { watchers.add(tell); return () => watchers.delete(tell); },
    /** web/app says what it drew. `h` is measured by it. */
    setCard(id, card) {
      if (card) cardsDrawn.set(id, card); else cardsDrawn.delete(id);
      sync();
      if (small.matches && !touched) fitOnce(); // until somebody moves it, the card in front is what one sees
      else offFront();
    },
    drag: dragBy,
    /** dock.js: `launch()` flies the ship out and then calls `out(point)`; `click()` is the hand; `rest()`: no more jobs. */
    useDock(d) { dock = d; syncArrows(); },
    out(point) { ship.out = true; ship.homing = null; ship.from = point ? inWorld(point) : null; syncArrows(); run(); },
    busy: () => Boolean(ship.job || queue.length),
    /** Brings the ship to this point of the screen, and hands it back to the dock. */
    async home(point) {
      if (ship.job || !ship.out) return false;
      const token = (ship.homing = {});
      syncArrows();
      side(0, -54);
      await glide(inWorld(point), 0.4);
      if (ship.homing !== token) return false; // called out again on the way
      const a = mine();
      if (a) { a.node.remove(); arrows.delete(COPILOT); }
      Object.assign(ship, { out: false, homing: null });
      run();
      return true;
    },
  };
  window.VoidPurposes = {
    /** What the purposes cover, as the server sees it (bridge/purposes.mjs), so both find the same free spot. */
    boxes: () => [...items.values()].map(({ p }) => { const { w, h } = sizeOf(p); return { x: num(p.x) - w / 2, y: num(p.y) - h / 2, w, h }; }),
    // A reload would take away a goal or an answer half written.
    writing: () => Boolean((formOpen && goal.value.trim()) || [...drafts.values()].some((t) => t.trim())),
    /** For web/app/src/crew.tsx. */
    crew: {
      read: () => crewList,
      watch(tell) { crewWatchers.add(tell); return () => crewWatchers.delete(tell); },
      /** `host` stands in a crew card. Returns how to leave. */
      join(host) {
        const hide = () => { field.classList.toggle("crewed", crews.size > 0); publish(); sync(); };
        crews.add(host);
        hide();
        return () => { crews.delete(host); hide(); };
      },
      /** Puts a purpose's own answer box and buttons into `into`, with all they do. Returns how to give them back. */
      controls(id, into) {
        const it = items.get(id);
        if (!it) return () => {};
        const own = [it.parts.answer, it.parts.note, it.parts.buttons];
        into.append(...own);
        return () => { it.parts.how.before(own[0]); it.card.append(own[1], own[2]); };
      },
    },
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

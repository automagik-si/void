/**
 * A new version lands and the page loads itself again: this is how one sees it. The number at the top turns to the new
 * one, a thin light runs out from it over the ground of the canvas, once, and each card it passes gives a little and
 * settles. Then one line beside the number says what is new; a press shows the last few. Nothing here is waited for: all
 * of it happens on the new page, which can be used from the start.
 *
 * matrix.js asks the server and says `void-version` (its answer; `waits`: the new page is held back while somebody
 * writes), `void-away` (the line to the server broke) and `void-restarts`, and calls `leave` before it loads the page again.
 */
(() => {
  // ---- Pure ----
  const parts = (version) => String(version).split(".").map(Number);
  /** Whether version `a` came after `b`. */
  function newer(a, b) {
    const [x, y] = [parts(a), parts(b)];
    for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
    return false;
  }
  /** The signs of `to`, each with the one of `from` that stood there, counted from the right: only what differs turns. */
  const signs = (from, to) => [...to].map((now, i) => ({ now, was: from[from.length - to.length + i] ?? "" }));
  /** One line for all that landed since `from`: the newest, and how many more. */
  function lineOf({ version, changes = [] }, from) {
    if (!changes[0]?.words) return "";
    const [a, b] = [parts(version), parts(from)], more = (a[0] === b[0] && a[1] === b[1] ? a[2] - b[2] : changes.filter((c) => newer(c.version, from)).length) - 1;
    return changes[0].words + (more > 0 ? ` · and ${more} more` : "");
  }
  window.VoidUpdateCore = { newer, signs, lineOf };
  if (typeof document === "undefined") return;

  // ---- The page ----
  const SEEN = "void.version.seen", NEWS = "void.version.news", BACK = "void.canvas.back", KEPT = "void.kept";
  const STAYS = 10_000, TURN = 560, BAND = 170; // ms the line stays, ms a sign turns, px of ground that glows behind the light
  const tag = document.getElementById("void-version"), F = window.VoidField;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const small = matchMedia("(max-width: 780px), (max-height: 500px) and (pointer: coarse)"); // a phone: as in small.css. The tag stands behind one's picture there, so the line has the number, too
  const el = (name, cls, text = "") => Object.assign(document.createElement(name), { className: cls, textContent: text });
  const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };
  const write = (store, key, value) => { try { store.setItem(key, JSON.stringify(value)); } catch { /* private window */ } };

  const said = el("span", "uv-said"), line = el("button", "uv-line"), number = el("span", "uv-number"), words = el("span", "uv-words"), list = el("section", "");
  said.setAttribute("role", "status");
  Object.assign(line, { type: "button", hidden: true });
  Object.assign(list, { id: "void-news", popover: "auto" });
  list.setAttribute("aria-label", "What is new");
  line.setAttribute("popovertarget", list.id);
  line.append(number, words);
  said.append(line);
  const place = () => (small.matches ? document.body : document.querySelector(".brand")).append(said);
  place();
  small.addEventListener("change", place);
  document.body.append(list);

  let folding = 0; // when the line goes
  let shown = null; // the version this page is
  let latest = null, came = null; // the server's last answer; the version this page came after
  function show(version) {
    shown = version;
    tag.textContent = number.textContent = `v${version}`;
    tag.setAttribute("aria-label", `Version ${version}: what is new`);
    tag.hidden = false;
  }
  const before = read(localStorage, SEEN);
  if (typeof before === "string") show(before); // until the server answers, and then the number turns

  /** What the tag is doing: "updating" and "lost" breathe, "waits" and "new" are lit. Its word stands beside it, on a phone in the line. */
  function be(state, word = "") {
    for (const one of [tag, line]) if (state) one.dataset.is = state; else delete one.dataset.is;
    const worded = Boolean(tag.dataset.word);
    tag.dataset.word = word;
    if (!word && !worded) return;
    clearTimeout(folding); // what was new steps back for it
    words.textContent = line.title = word;
    line.hidden = !word || !small.matches;
  }

  function drawList() {
    const when = (iso) => { const d = new Date(iso), today = d.toDateString() === new Date().toDateString(); return today ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short" }); };
    const all = el("ol", "");
    for (const c of latest?.changes ?? []) {
      const row = el("li", "");
      row.toggleAttribute("data-new", Boolean(came && newer(c.version, came)));
      row.append(el("b", "", `v${c.version}`), el("p", "", c.words), el("time", "", when(c.landed_at)));
      all.append(row);
    }
    list.replaceChildren(el("h2", "", "What is new"), all);
  }
  list.addEventListener("beforetoggle", (e) => {
    if (e.newState !== "open") return;
    drawList();
    const r = tag.getBoundingClientRect();
    list.style.setProperty("--left", `${Math.round(r.left)}px`);
    list.style.setProperty("--top", `${Math.round(r.bottom + 10)}px`);
    fold();
  });

  // ---- The line ----
  function fold() {
    clearTimeout(folding);
    if (line.hidden) return;
    if (line.matches(":hover, :focus-visible")) { folding = setTimeout(fold, 1500); return; }
    try { sessionStorage.removeItem(NEWS); } catch {}
    const done = () => { line.hidden = true; be(null); };
    if (still.matches) return done();
    line.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 420, easing: "ease" }).finished.then(done, done);
  }
  function tell(what, ms, quiet) {
    if (!what) return be(null);
    be("new");
    words.textContent = line.title = what;
    line.hidden = false;
    clearTimeout(folding);
    folding = setTimeout(fold, ms);
    if (quiet || still.matches) return;
    if (small.matches) line.animate([{ opacity: 0, transform: "translateY(-8px)" }, { opacity: 1, transform: "none" }], { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" });
    else line.animate([{ opacity: 0, clipPath: "inset(-8px 100% -8px 0)" }, { opacity: 1, clipPath: "inset(-8px -8px -8px 0)" }], { duration: 640, easing: "cubic-bezier(.2,.7,.2,1)" });
  }

  // ---- The number turns ----
  function turn(from, to) {
    const all = signs(`v${from}`, `v${to}`), ended = [];
    (small.matches ? number : tag).replaceChildren(...all.map(({ now, was }, i) => {
      if (now === was) return document.createTextNode(now);
      const place = el("span", "uv-sign"), old = el("i", "", was), next = el("i", "", now);
      place.append(old, next);
      const how = { duration: TURN, delay: (small.matches ? 260 : 0) + 60 * (all.length - 1 - i), easing: "cubic-bezier(.3,.1,.15,1)", fill: "both" };
      old.animate([{ transform: "none", opacity: 1 }, { transform: "translateY(-105%)", opacity: 0 }], how);
      ended.push(next.animate([{ transform: "translateY(105%)", opacity: 0 }, { transform: "none", opacity: 1 }], how).finished);
      return place;
    }));
    return Promise.all(ended).then(() => show(to), () => show(to));
  }

  // ---- The light ----
  /** Runs out from the tag, on a phone from one's own picture, under the cards. `R`: how far it is. The points of the ground shine behind it and go out again. */
  function light() {
    const sheet = el("canvas", "uv-light"), pen = sheet.getContext("2d"), own = getComputedStyle(document.documentElement), from = small.matches && document.getElementById("inspect-author"), at = (from || tag).getBoundingClientRect(), v = F.viewport.getBoundingClientRect();
    const o = { x: (from ? at.left + at.width / 2 : at.right - 4) - v.left, y: at.top + at.height / 2 - v.top }, { w, h } = F.camera(), sharp = Math.min(devicePixelRatio || 1, 2);
    const far = Math.max(...[[0, 0], [w, 0], [0, h], [w, h]].map(([x, y]) => Math.hypot(x - o.x, y - o.y))) + BAND, lasts = 1100 + far * 0.32;
    sheet.width = Math.round(w * sharp); sheet.height = Math.round(h * sharp);
    Object.assign(sheet.style, { width: `${w}px`, height: `${h}px` });
    sheet.setAttribute("aria-hidden", "true");
    F.world.before(sheet);
    const paint = pen.createConicGradient(0, o.x, o.y); // the quarter that lies below and to the right is all one sees
    for (const [stop, name] of [[0, "--uv-a"], [0.12, "--uv-b"], [0.25, "--uv-c"], [1, "--uv-a"]]) paint.addColorStop(stop, own.getPropertyValue(name).trim());
    // Each card gives way a little when the light reaches it, away from where it came from, and settles.
    const waiting = [...F.world.querySelectorAll(".va")].map((card) => {
      const r = card.getBoundingClientRect(), x = Math.max(r.left - v.left - o.x, 0), y = Math.max(r.top - v.top - o.y, 0), cx = r.left + r.width / 2 - v.left - o.x, cy = r.top + r.height / 2 - v.top - o.y;
      return { card, d: Math.hypot(x, y), by: [cx, cy].map((n) => (n / (Math.hypot(cx, cy) || 1)) * 6), seen: r.right > v.left && r.left < v.right && r.bottom > v.top && r.top < v.bottom };
    }).filter((c) => c.seen).sort((a, b) => a.d - b.d);
    const pass = ({ card, by: [x, y] }) => {
      const z = F.camera().z || 1, lit = own.getPropertyValue("--uv-b").trim();
      card.animate([{ translate: "0 0" }, { translate: `${x / z}px ${y / z}px`, offset: 0.26, easing: "cubic-bezier(.3,0,.2,1)" }, { translate: "0 0" }], { duration: 820, easing: "cubic-bezier(.2,.6,.4,1)", composite: "add" });
      card.animate([{ outline: `1.5px solid transparent` }, { outline: `1.5px solid ${lit}`, offset: 0.2 }, { outline: `1.5px solid transparent` }], { duration: 900, easing: "ease-out" });
    };
    let t = 0, last = 0;
    const LEVELS = 6;
    function draw(now) {
      t += last ? Math.min(50, now - last) / lasts : 0; // on a slow machine it takes longer, and never jumps
      last = now;
      if (t >= 1) return sheet.remove();
      const R = far * (1 - (1 - t) ** 1.7), power = 1 - 0.55 * t, cam = F.camera();
      while (waiting[0]?.d <= R) pass(waiting.shift());
      pen.setTransform(sharp, 0, 0, sharp, 0, 0);
      pen.clearRect(0, 0, w, h);
      pen.strokeStyle = pen.fillStyle = paint;
      const step = 24 * cam.z / 2 ** Math.round(Math.log2(cam.z)), levels = Array.from({ length: LEVELS }, () => []); // the ground's own points, close together
      for (let y = ((cam.y % step) + step) % step; y < h; y += step) for (let x = ((cam.x % step) + step) % step; x < w; x += step) {
        const dx = x - o.x, dy = y - o.y, d = Math.hypot(dx, dy), behind = R - d;
        if (behind < 0 || behind > BAND) continue;
        const k = (1 - behind / BAND) ** 2;
        levels[Math.min(LEVELS - 1, Math.floor(k * LEVELS))].push([x + (dx / d) * 5 * k, y + (dy / d) * 5 * k, 0.6 + 0.8 * k]);
      }
      levels.forEach((some, i) => {
        pen.globalAlpha = ((i + 0.6) / LEVELS) * 0.8 * power;
        pen.beginPath();
        for (const [x, y, r] of some) { pen.moveTo(x + r, y); pen.arc(x, y, r, 0, 7); }
        pen.fill();
      });
      for (const [wide, alpha] of [[14, 0.07], [5, 0.14], [1.2, 0.85]]) {
        pen.lineWidth = wide; pen.globalAlpha = alpha * power;
        pen.beginPath(); pen.arc(o.x, o.y, R, 0, 7); pen.stroke();
      }
      requestAnimationFrame(draw);
    }
    requestAnimationFrame(draw);
  }

  // ---- A version arrives ----
  const kept = read(sessionStorage, KEPT); // what the page before left for this one
  try { sessionStorage.removeItem(KEPT); } catch {}
  /** Once the page is drawn, with as many cards as before, and keeps pace (2.2 s at the most): what comes next must not begin with a stutter. */
  const drawn = new Promise((go) => {
    const until = performance.now() + 2200;
    let last = 0, good = 0;
    requestAnimationFrame(function look(now) {
      const there = document.body.classList.contains("field-open") && document.querySelectorAll(".va").length >= (kept?.cards ?? 0)
        && !F.world.getAnimations({ subtree: true }).some((a) => a.playState === "running" && a.effect.getComputedTiming().endTime < 1000); // they have come to rest
      good = there && now - last < 40 ? good + 1 : 0;
      last = now;
      if (good >= 5 || performance.now() > until) go(); else requestAnimationFrame(look);
    });
  }).then(async () => {
    document.documentElement.classList.add("uv-drawn");
    await window.__voidHeld?.finished.catch(() => {});
  });
  const inView = () => new Promise((go) => { const look = () => { if (document.hidden) return; document.removeEventListener("visibilitychange", look); go(); }; document.addEventListener("visibilitychange", look); look(); });

  let arriving = false;
  async function arrive(now) {
    arriving = true;
    const from = read(localStorage, SEEN), news = read(sessionStorage, NEWS), what = lineOf(now, from ?? now.version);
    came = from;
    if (typeof from !== "string" || !newer(now.version, from)) { // nothing new, or the page loaded once more while the line stood there
      show(now.version);
      write(localStorage, SEEN, now.version);
      if (news?.version === now.version && news.until > Date.now()) { came = news.from; tell(lineOf(now, news.from), news.until - Date.now(), true); }
      return;
    }
    await inView();
    await drawn;
    be("new");
    if (small.matches) tell(what, STAYS + 1000); // with the old number, which turns there
    if (still.matches) show(now.version);
    else { const turned = turn(from, now.version); if (F && document.body.classList.contains("field-open")) light(); await turned; }
    write(localStorage, SEEN, now.version); // only now: a page that is loaded once more halfway shows it from the start
    write(sessionStorage, NEWS, { version: now.version, from, until: Date.now() + STAYS });
    if (!small.matches) tell(what, STAYS);
  }

  for (const one of [tag, line]) {
    one.addEventListener("mousedown", (e) => { if (tag.dataset.is === "waits") e.preventDefault(); }); // the cursor stays in the words
    one.addEventListener("click", (e) => { if (tag.dataset.is === "waits") { e.preventDefault(); document.getElementById("hmr-badge").click(); } });
  }

  let away = 0, told = false; // told: the server said that it goes to come back as a new version
  addEventListener("void-version", ({ detail }) => {
    clearTimeout(away);
    away = 0; told = false;
    if (["updating", "lost"].includes(tag.dataset.is)) be(null);
    if (detail.waits) { be("waits", "new version waits"); tag.title = "It comes when your words are sent. Press to load it now: they stay."; return; }
    latest = detail;
    if (!arriving) void arrive(detail);
  });
  const breathe = () => be(told ? "updating" : "lost", told ? "updating" : "reconnecting");
  const restarts = () => { told = true; breathe(); };
  addEventListener("void-sse-event", ({ detail }) => { if (detail?.type === "updating") restarts(); });
  addEventListener("void-restarts", restarts); // this page is on its way to the new version
  addEventListener("void-away", () => {
    if (away || tag.hidden) return;
    away = setTimeout(() => { breathe(); away = setTimeout(() => { told = false; breathe(); }, 60_000); }, told ? 0 : 1500);
  });

  // ---- What one was doing stays ----
  const fields = "#cs-input, #void-room textarea";
  let left = false;
  window.VoidUpdate = {
    /** Before the page loads again. Where the browser can hold the picture of this page until the next is drawn, it goes there itself and answers true. */
    leave() {
      if (left) return true;
      const cam = F?.camera(), at = document.activeElement;
      if (cam?.w) write(sessionStorage, BACK, { x: (cam.w / 2 - cam.x) / cam.z, y: (cam.h / 2 - cam.y) / cam.z, z: cam.z });
      write(sessionStorage, KEPT, { cards: document.querySelectorAll(".va").length, ...(at?.matches(fields) && { typed: { room: at.id !== "cs-input", from: at.selectionStart, to: at.selectionEnd } }) });
      if (!("onpagereveal" in window) || location.hash) return false; // an address with a hash would only scroll
      if (history.state?.voidDepth) return false; // something is open on a phone: a new page in its place would leave its step back behind (web/app/src/back.ts)
      left = true;
      location.replace(location.href); // a browser holds no picture over a reload
      return true;
    },
  };
  addEventListener("pageswap", (e) => { e.viewTransition?.ready.catch(() => {}); if (!left) e.viewTransition?.skipTransition(); });
  if (kept?.typed) drawn.then(() => {
    const { room, from, to } = kept.typed, field = document.querySelector(room ? "#void-room textarea" : "#cs-input"), at = document.activeElement;
    if (!field || (at !== document.body && !at?.matches(fields))) return; // they went on elsewhere
    if (at !== field && field.closest(".small")) return; // to go there would open the small chat
    if (at !== field) field.focus({ preventScroll: true });
    field.setSelectionRange(from, to);
  });
})();

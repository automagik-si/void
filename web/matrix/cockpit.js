/**
 * The cockpit over the canvas. At rest there is hardly anything: a faint point where the numbered lines would cross.
 * In flight the grid lights up with its coordinates, and dust streaks past; both fade when you arrive. In the corner:
 * where you are, and the radar. It only looks; purposes.js holds the controls.
 */
(() => {
  // ---- Pure: which lines to draw. ----
  /** Distance between numbered lines: 1, 2 or 5 times a power of ten, at least `apart` px on the screen. */
  function spacing(z, apart = 190) {
    const least = apart / z, power = 10 ** Math.floor(Math.log10(least));
    return [1, 2, 5, 10].map((n) => n * power).find((n) => n >= least);
  }
  /** The numbered lines between two places. */
  function lines(from, to, every) {
    const out = [];
    for (let n = Math.ceil(from / every); n * every <= to && out.length < 500; n++) out.push(n * every);
    return out;
  }
  window.VoidCockpitCore = { spacing, lines };
  if (typeof document === "undefined") return;

  const F = window.VoidField;
  const small = matchMedia("(max-width: 780px), (max-height: 500px) and (pointer: coarse)"); // a phone (small.css): only the points
  const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; };
  const EDGE = 90; // drawn past the window, for when it leans
  const grid = el("canvas", "ck-grid");
  grid.setAttribute("aria-hidden", "true");
  F.deck.prepend(grid);
  const read = el("div", "ck-read");
  read.setAttribute("aria-hidden", "true");
  const radar = el("button", "ck-radar");
  radar.type = "button";
  radar.setAttribute("aria-label", "Radar: click to fly there");
  radar.title = "Click to fly there";
  const scope = el("canvas", "");
  radar.append(scope);
  F.viewport.after(read, radar);

  const motes = Array.from({ length: 40 }, (_, i) => {
    const r = (n) => { const v = Math.sin((i + 1) * n) * 43758.5453; return v - Math.floor(v); };
    return { x: r(12.9), y: r(78.2), deep: 0.25 + r(37.7) * 0.6 };
  });

  let dots = { w: 0, h: 0, ink: "#23202a" };
  function prepare(canvas, w, h) {
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; canvas.style.width = `${w}px`; canvas.style.height = `${h}px`; }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, h);
    return g;
  }
  const ink = () => getComputedStyle(F.field).color;

  /** Where the void takes something back (web/app/src/poof.ts), the points nearby lean to it: { x, y, k: 0 to 1 }. */
  let pull = null;
  F.lean = (to) => { pull = to; ask(); };
  function leaning(x, y, cam) {
    if (!pull) return [x, y];
    const dx = pull.x * cam.z + cam.x - x, dy = pull.y * cam.z + cam.y - y, far = Math.hypot(dx, dy) || 1, by = Math.min(far, 14 * pull.k * Math.exp(-((far / 330) ** 2))), around = by * 0.45;
    return [x + (dx * by - dy * around) / far, y + (dy * by + dx * around) / far];
  }

  function drawGrid(cam) {
    const g = prepare(grid, cam.w + EDGE * 2, cam.h + EDGE * 2);
    g.translate(EDGE, EDGE);
    g.strokeStyle = g.fillStyle = dots.ink;
    const every = spacing(cam.z);
    const xs = lines((-EDGE - cam.x) / cam.z, (cam.w + EDGE - cam.x) / cam.z, every);
    const ys = lines((-EDGE - cam.y) / cam.z, (cam.h + EDGE - cam.y) / cam.z, every);
    const X = (n) => Math.round(n * cam.z + cam.x) + 0.5, Y = (n) => Math.round(n * cam.z + cam.y) + 0.5;
    g.globalAlpha = 0.2;
    g.beginPath();
    for (const nx of xs) for (const ny of ys) { const [x, y] = leaning(X(nx), Y(ny), cam); g.moveTo(x + 1.3, y); g.arc(x, y, 1.3, 0, 7); }
    g.fill();
    if (power < 0.01) return;

    g.lineWidth = 1;
    g.globalAlpha = 0.11 * power;
    g.beginPath();
    for (const n of xs) { g.moveTo(X(n), -EDGE); g.lineTo(X(n), cam.h + EDGE); }
    for (const n of ys) { g.moveTo(-EDGE, Y(n)); g.lineTo(cam.w + EDGE, Y(n)); }
    g.stroke();
    g.globalAlpha = 0.5 * power;
    g.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
    for (const nx of xs) for (const ny of ys) g.fillText(`${name(nx)}, ${name(ny)}`, X(nx) + 6, Y(ny) - 6);

    // Dust between the glass and the grid: nearer specks pass faster, and stretch with the speed.
    const w = cam.w + EDGE * 2, h = cam.h + EDGE * 2;
    const wrap = (n, m) => ((n % m) + m) % m;
    const fast = Math.hypot(cam.velocity.x, cam.velocity.y);
    g.lineCap = "round";
    for (const m of motes) {
      const x = wrap(m.x * w + cam.x * (1 + m.deep), w) - EDGE, y = wrap(m.y * h + cam.y * (1 + m.deep), h) - EDGE;
      const long = Math.min(0.045, fast / 60_000) * (0.5 + m.deep);
      g.globalAlpha = (0.1 + m.deep * 0.22) * power;
      g.lineWidth = 0.8 + m.deep * 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + cam.velocity.x * long + 0.01, y + cam.velocity.y * long);
      g.stroke();
    }
  }

  // ---- Radar: everything on the canvas, and the part you see. ----
  let map = { k: 1, x: 0, y: 0 };
  const R = 36;
  function drawRadar(cam) {
    const g = prepare(scope, R * 2, R * 2);
    const all = F.cards(), at = F.middle();
    const view = { x: at.x, y: at.y, w: cam.w / cam.z, h: cam.h / cam.z };
    const edge = (axis, size, side) => [...all, view].map((b) => b[axis] + (side * b[size]) / 2);
    const x0 = Math.min(...edge("x", "w", -1)), x1 = Math.max(...edge("x", "w", 1));
    const y0 = Math.min(...edge("y", "h", -1)), y1 = Math.max(...edge("y", "h", 1));
    const k = (R * 1.36) / Math.max(x1 - x0, y1 - y0, 1);
    map = { k, x: R - ((x0 + x1) / 2) * k, y: R - ((y0 + y1) / 2) * k };
    g.strokeStyle = g.fillStyle = dots.ink;
    g.lineWidth = 1;
    g.globalAlpha = 0.16;
    g.beginPath();
    g.arc(R, R, R * 0.6, 0, 7);
    g.stroke();
    for (const b of all) {
      g.globalAlpha = b.agent ? 0.9 : 0.5;
      g.fillStyle = b.agent ? b.color : dots.ink;
      const w = Math.max(3, b.w * k), h = Math.max(3, b.h * k);
      g.fillRect(b.x * k + map.x - w / 2, b.y * k + map.y - h / 2, w, h);
    }
    g.globalAlpha = 0.75;
    g.strokeRect((view.x - view.w / 2) * k + map.x, (view.y - view.h / 2) * k + map.y, view.w * k, view.h * k);
    g.globalAlpha = 1;
    for (const a of F.arrows()) {
      g.fillStyle = a.color || dots.ink;
      g.beginPath();
      g.arc(a.x * k + map.x, a.y * k + map.y, a.ship ? 3.2 : 2.4, 0, 7);
      g.fill();
    }
  }
  radar.onclick = (e) => {
    const r = scope.getBoundingClientRect();
    const keyboard = !e.detail;
    if (keyboard) return F.showAll();
    F.flyTo((e.clientX - r.left - map.x) / map.k, (e.clientY - r.top - map.y) / map.k);
  };

  const name = (n) => String(Math.round(n * 100) / 100).replace("-", "\u2212");
  let power = 0; // 1 in flight, 0 at rest
  let was = null, movedAt = -1e9, asked = 0, last = 0;
  function draw(now) {
    asked = 0;
    const cam = F.camera();
    if (!cam.w || !cam.h || !F.field.classList.contains("open")) return;
    if (was && (was.x !== cam.x || was.y !== cam.y || was.z !== cam.z)) movedAt = now;
    was = { x: cam.x, y: cam.y, z: cam.z };
    const aim = now - movedAt < 260 && !small.matches ? 1 : 0;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    power += (aim - power) * Math.min(1, dt * (aim ? 9 : 3.2));
    if (Math.abs(aim - power) < 0.01) power = aim;
    dots.ink = ink();
    const at = F.middle(), all = F.cards();
    read.textContent = `${name(at.x)}, ${name(at.y)}${Math.abs(cam.z - 1) > 0.01 ? `  \u00d7${cam.z.toFixed(2)}` : ""}`;
    radar.hidden = !all.length;
    const seen = (b) => Math.abs(b.x * cam.z + cam.x - cam.w / 2) < cam.w / 2 && Math.abs(b.y * cam.z + cam.y - cam.h / 2) < cam.h / 2;
    F.field.classList.toggle("astray", !all.every(seen)); // something is out of sight: offer to show it all
    drawGrid(cam);
    if (!small.matches) drawRadar(cam);
    if (power || aim) ask();
  }
  const ask = () => { asked ||= requestAnimationFrame(draw); };
  F.onChange(ask);
  new MutationObserver(ask).observe(document.documentElement, { attributeFilter: ["data-theme", "style", "data-space-styled"] });
  // Arrows wander without the camera moving: the radar follows them now and then.
  setInterval(() => { if (!document.hidden && !small.matches && F.arrows().length && F.field.classList.contains("open")) drawRadar(F.camera()); }, 160);
  ask();
})();

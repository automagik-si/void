/**
 * The cockpit around the canvas: the grid with its coordinates, dust that streaks past in flight, the rulers on the
 * edges of the window, the read-out of where you are, and the radar. It only looks; purposes.js holds the controls.
 */
(() => {
  // ---- Pure: which lines to draw. ----
  /** Distance between numbered lines: 1, 2 or 5 times a power of ten, at least `apart` px on the screen. */
  function spacing(z, apart = 130) {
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
  const el = (tag, cls, text) => { const n = document.createElement(tag); n.className = cls; if (text) n.textContent = text; return n; };
  const EDGE = 90; // the grid is drawn past the window, for when it leans
  const grid = el("canvas", "ck-grid"), ruler = el("canvas", "ck-ruler");
  grid.setAttribute("aria-hidden", "true");
  ruler.setAttribute("aria-hidden", "true");
  F.deck.prepend(grid);
  const frame = el("div", "ck-frame");
  frame.setAttribute("aria-hidden", "true");
  frame.innerHTML = "<i></i><i></i><i></i><i></i><b></b>";
  const read = el("div", "ck-read");
  read.innerHTML = `<span>X <b></b></span><span>Y <b></b></span><span>× <b></b></span>`;
  read.setAttribute("aria-hidden", "true");
  const [atX, atY, atZ] = read.querySelectorAll("b");
  const radar = el("button", "ck-radar");
  radar.type = "button";
  radar.setAttribute("aria-label", "Radar: click to fly there");
  radar.title = "Click to fly there";
  const scope = el("canvas", "");
  radar.append(scope);
  F.viewport.after(ruler, frame, read, radar);

  const motes = Array.from({ length: 70 }, (_, i) => {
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

  function drawGrid(cam) {
    const g = prepare(grid, cam.w + EDGE * 2, cam.h + EDGE * 2);
    g.translate(EDGE, EDGE);
    g.strokeStyle = g.fillStyle = dots.ink;
    const every = spacing(cam.z), fine = every / 5;
    const x0 = (-EDGE - cam.x) / cam.z, x1 = (cam.w + EDGE - cam.x) / cam.z;
    const y0 = (-EDGE - cam.y) / cam.z, y1 = (cam.h + EDGE - cam.y) / cam.z;
    const stroke = (step, alpha, width) => {
      g.globalAlpha = alpha;
      g.lineWidth = width;
      g.beginPath();
      for (const n of lines(x0, x1, step)) { const x = Math.round(n * cam.z + cam.x) + 0.5; g.moveTo(x, -EDGE); g.lineTo(x, cam.h + EDGE); }
      for (const n of lines(y0, y1, step)) { const y = Math.round(n * cam.z + cam.y) + 0.5; g.moveTo(-EDGE, y); g.lineTo(cam.w + EDGE, y); }
      g.stroke();
    };
    stroke(fine, 0.05, 1);
    stroke(every, 0.12, 1);
    // A post at every numbered crossing, like a fence seen from above. Home is marked.
    g.globalAlpha = 0.4;
    g.beginPath();
    for (const nx of lines(x0, x1, every)) for (const ny of lines(y0, y1, every)) {
      const x = Math.round(nx * cam.z + cam.x) + 0.5, y = Math.round(ny * cam.z + cam.y) + 0.5;
      g.moveTo(x - 4, y); g.lineTo(x + 4, y); g.moveTo(x, y - 4); g.lineTo(x, y + 4);
    }
    g.stroke();
    g.globalAlpha = 0.5;
    g.beginPath();
    g.arc(cam.x, cam.y, 9, 0, 7);
    g.stroke();

    // Dust between the glass and the grid: nearer specks pass faster, and stretch with the speed.
    const w = cam.w + EDGE * 2, h = cam.h + EDGE * 2;
    const wrap = (n, m) => ((n % m) + m) % m;
    const fast = Math.hypot(cam.velocity.x, cam.velocity.y);
    g.lineCap = "round";
    for (const m of motes) {
      const x = wrap(m.x * w + cam.x * (1 + m.deep), w) - EDGE, y = wrap(m.y * h + cam.y * (1 + m.deep), h) - EDGE;
      const long = Math.min(0.045, fast / 60_000) * (0.5 + m.deep);
      g.globalAlpha = 0.1 + m.deep * 0.22;
      g.lineWidth = 0.8 + m.deep * 1.4;
      g.beginPath();
      g.moveTo(x, y);
      g.lineTo(x + cam.velocity.x * long + 0.01, y + cam.velocity.y * long);
      g.stroke();
    }
  }

  function drawRuler(cam) {
    const g = prepare(ruler, cam.w, cam.h);
    g.strokeStyle = g.fillStyle = dots.ink;
    g.font = '500 10.5px "IBM Plex Mono", ui-monospace, monospace';
    const every = spacing(cam.z), fine = every / 10;
    g.globalAlpha = 0.35;
    g.beginPath();
    for (const n of lines((34 - cam.x) / cam.z, (cam.w - 34 - cam.x) / cam.z, fine)) {
      const x = Math.round(n * cam.z + cam.x) + 0.5, big = Math.abs(n / every - Math.round(n / every)) < 1e-6;
      g.moveTo(x, 0); g.lineTo(x, big ? 11 : 5);
    }
    for (const n of lines((34 - cam.y) / cam.z, (cam.h - 34 - cam.y) / cam.z, fine)) {
      const y = Math.round(n * cam.z + cam.y) + 0.5, big = Math.abs(n / every - Math.round(n / every)) < 1e-6;
      g.moveTo(0, y); g.lineTo(big ? 11 : 5, y);
    }
    g.stroke();
    g.globalAlpha = 0.62;
    const name = (n) => String(Math.round(n * 100) / 100).replace("-", "−");
    g.textAlign = "left";
    for (const n of lines((34 - cam.x) / cam.z, (cam.w - 80 - cam.x) / cam.z, every)) g.fillText(name(n), n * cam.z + cam.x + 5, 13);
    for (const n of lines((44 - cam.y) / cam.z, (cam.h - 44 - cam.y) / cam.z, every)) g.fillText(name(n), 6, n * cam.z + cam.y - 5);
  }

  // ---- Radar: everything on the canvas, and the part you see. ----
  let map = { k: 1, x: 0, y: 0 };
  const R = 46;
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
    for (const r of [R * 0.36, R * 0.7]) { g.moveTo(R + r, R); g.arc(R, R, r, 0, 7); }
    g.moveTo(R, 4); g.lineTo(R, R * 2 - 4); g.moveTo(4, R); g.lineTo(R * 2 - 4, R);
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

  let asked = 0;
  function draw() {
    asked = 0;
    const cam = F.camera();
    if (!cam.w || !cam.h || !F.field.classList.contains("open")) return;
    dots.ink = ink();
    const at = F.middle();
    const name = (n) => String(n).replace("-", "−");
    atX.textContent = name(at.x);
    atY.textContent = name(at.y);
    atZ.textContent = cam.z.toFixed(2);
    drawGrid(cam);
    drawRuler(cam);
    drawRadar(cam);
  }
  const ask = () => { asked ||= requestAnimationFrame(draw); };
  F.onChange(ask);
  new MutationObserver(ask).observe(document.documentElement, { attributeFilter: ["data-theme", "style", "data-space-styled"] });
  // Arrows wander without the camera moving: the radar follows them now and then.
  setInterval(() => { if (!document.hidden && F.arrows().length && F.field.classList.contains("open")) drawRadar(F.camera()); }, 160);
  ask();
})();

/**
 * A finished card goes back into the void, and the button that was pressed is where it goes: its dark shape draws together
 * into a small hole, and the hole takes the card. What is near goes first, bent and stretched around the edge, the far
 * corners last and fastest. Then it closes in on itself, and the ground, which leaned in, comes to rest.
 *
 * `begin` answers the finger at once and waits; `poof` lets it pull, when Void has said that the card is gone; `undo` gives
 * the card back. The card's own picture is painted from the page (`picture`) and a shader draws it through the pull.
 * Nothing here takes a press.
 */
const FORM = 0.15, PULL = 0.62, CLOSE = 0.11, REST = 0.3; // seconds: button to hole, the pull, closing, the ground at rest
const HOLE = 15; // px: how large it is, from its middle
const EDGE = 30; // px around the paper, for its shadow
const PATIENCE = 6; // seconds it stays open for Void's answer

const clamp = (n: number, low = 0, high = 1) => Math.min(high, Math.max(low, n));
const soft = (t: number) => { const k = clamp(t); return k * k * (3 - 2 * k); };
/** How much of the card is gone, 0 to 1: like falling, slow and then very quick. */
const fallen = (t: number) => clamp(t) ** 2.2;

type Pen = CanvasRenderingContext2D;
/** What stands on the page, painted: papers, words where they are, pictures. `without`: this part is left out. `edge`: room around it. */
function picture(paper: HTMLElement, sharp: number, z: number, edge: number, without?: Element | null) {
  const base = paper.getBoundingClientRect(), sheet = document.createElement("canvas"), pen = sheet.getContext("2d")!;
  sheet.width = Math.ceil((base.width + edge * 2 * z) * sharp); sheet.height = Math.ceil((base.height + edge * 2 * z) * sharp);
  pen.setTransform(sharp, 0, 0, sharp, (edge * z - base.left) * sharp, (edge * z - base.top) * sharp); // draws in px of the screen
  const shape = (r: DOMRect, s: CSSStyleDeclaration, inset = 0) => {
    const round = s.borderTopLeftRadius, full = round.endsWith("%") ? (parseFloat(round) / 100) * r.width : (parseFloat(round) || 0) * z;
    pen.beginPath(); pen.roundRect(r.left + inset, r.top + inset, r.width - inset * 2, r.height - inset * 2, Math.max(0, Math.min(full, r.width / 2, r.height / 2) - inset));
  };
  const paint = (el: Element) => {
    const s = getComputedStyle(el), r = el.getBoundingClientRect();
    if (el === without || s.display === "none" || !r.width) return;
    pen.save();
    pen.globalAlpha *= Number(s.opacity);
    if (el === paper && edge) { // it lies a little above the ground
      pen.save(); pen.shadowColor = "rgb(20 14 40 / .16)"; pen.shadowBlur = 20 * z * sharp; pen.shadowOffsetY = 7 * z * sharp; pen.fillStyle = s.backgroundColor; shape(r, s); pen.fill(); pen.restore();
      pen.strokeStyle = s.getPropertyValue("--vc-line"); pen.lineWidth = z; shape(r, s, -z / 2); pen.stroke();
    }
    if (el !== paper || edge) { pen.fillStyle = s.backgroundColor; shape(r, s); pen.fill(); }
    const line = parseFloat(s.borderTopWidth) * z;
    if (line) { pen.lineWidth = line; pen.strokeStyle = s.borderTopColor; shape(r, s, line / 2); pen.stroke(); }
    if (el instanceof HTMLCanvasElement || el instanceof HTMLImageElement || el instanceof HTMLVideoElement) try { pen.drawImage(el, r.left, r.top, r.width, r.height); } catch { /* a broken picture stays empty */ }
    if (s.overflow !== "visible") { shape(r, s); pen.clip(); }
    pen.fillStyle = s.color; pen.font = `${s.fontWeight} ${parseFloat(s.fontSize) * z}px ${s.fontFamily}`;
    pen.letterSpacing = `${(parseFloat(s.letterSpacing) || 0) * z}px`;
    for (const node of el.childNodes) {
      if (node instanceof Element) paint(node);
      else if (node.nodeType === Node.TEXT_NODE) for (const word of node.textContent!.matchAll(/\S+/g)) {
        const range = document.createRange(); range.setStart(node, word.index); range.setEnd(node, word.index + word[0].length);
        const at = range.getBoundingClientRect(), m = pen.measureText(word[0]);
        pen.fillText(word[0], at.left, at.top + (at.height * m.fontBoundingBoxAscent) / (m.fontBoundingBoxAscent + m.fontBoundingBoxDescent || 1));
      }
    }
    pen.restore();
  };
  paint(paper);
  return sheet;
}

/**
 * Looks back from each place on the screen to where in the card it came from: `gone` was swallowed before it. Close to the
 * hole everything is also carried around it. `half` is the button's shape, on its way to a circle; `word` what stood on it.
 */
const SHADER = `#version 300 es
precision highp float;
uniform sampler2D card, word;
uniform vec2 size, to, half_, button; uniform float far, gone, hole, dot_, dark, sunk, lit; uniform vec3 paint, light;
in vec2 at; out vec4 seen;
void main() {
  vec2 p = at * size - to;
  float r = max(length(p), .001), pull = smoothstep(0., .12, gone);
  float turn = 1.25 * pull * exp(-(r - hole) / 11.), c = cos(turn), s = sin(turn);
  vec2 from = to + mat2(c, s, -s, c) * (p / r) * pow(pow(r / far, 1.6) + gone, .625) * far;
  seen = texture(card, from / size) * step(0., from.x) * step(from.x, size.x) * step(0., from.y) * step(from.y, size.y);
  seen.rgb *= 1. - .5 * pull * exp(-(r - hole) / 7.); // no light comes back from close by
  // The button's own shape, which is the hole.
  float round_ = min(half_.x, half_.y);
  vec2 q = abs(p) - half_ + round_;
  float edge = length(max(q, 0.)) + min(max(q.x, q.y), 0.) - round_, in_ = (1. - smoothstep(-dot_, dot_, edge)) * step(.01, round_);
  vec4 body = vec4(mix(paint, vec3(.012, .008, .025), smoothstep(0., 1., dark * 2.2 - 1.2 * length(p / max(half_, .01)))), 1.); // it opens from the middle
  vec2 w = p / max(.02, 1. - sunk) / button + .5;
  if (sunk < 1. && all(greaterThan(w, vec2(0.))) && all(lessThan(w, vec2(1.)))) { vec4 t = texture(word, w) * (1. - sunk * sunk); body = t + body * (1. - t.a); }
  seen = mix(seen, body, in_);
  // Light that is caught at the edge: a hair of it, more on the side that comes towards us.
  float side = .5 + .5 * dot(p / r, vec2(-.82, -.57)), hair = lit * exp(-pow((edge - dot_ * .6) / max(.55, dot_ * .8), 2.)) * (.14 + .86 * side * side);
  seen = mix(seen, vec4(light, 1.), clamp(hair, 0., 1.));
}`;
type Pull = { sheet: OffscreenCanvas; gl: WebGL2RenderingContext; set: (name: string, ...n: number[]) => void };
let pull: Pull | null | undefined;
/** Made once, and before it is needed: a first press must not wait for it. */
export function ready() {
  if (pull !== undefined) return pull;
  pull = null;
  try {
    const sheet = new OffscreenCanvas(16, 16), gl = sheet.getContext("webgl2", { antialias: false, premultipliedAlpha: true });
    if (!gl) return pull;
    const program = gl.createProgram();
    for (const [kind, code] of [[gl.VERTEX_SHADER, "#version 300 es\nout vec2 at; void main() { at = vec2(gl_VertexID & 1, gl_VertexID >> 1); gl_Position = vec4(at.x * 2. - 1., 1. - at.y * 2., 0, 1); }"], [gl.FRAGMENT_SHADER, SHADER]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, code); gl.compileShader(shader); gl.attachShader(program, shader);
    }
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return pull;
    gl.useProgram(program);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    const set = (name: string, ...n: number[]) => (gl[`uniform${n.length as 1 | 2 | 3}fv`])(gl.getUniformLocation(program, name), n);
    sheet.addEventListener("webglcontextlost", () => { pull = undefined; });
    gl.uniform1i(gl.getUniformLocation(program, "word"), 1);
    pull = { sheet, gl, set };
    // Once for nothing: the first picture and the first drawing are the slow ones.
    const blank = document.createElement("canvas");
    blank.width = blank.height = 16;
    const texture = textureOf(pull, blank);
    set("size", 16, 16); set("far", 16); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    blank.getContext("2d")!.drawImage(sheet, 0, 0);
    gl.deleteTexture(texture);
  } catch { /* no such drawing here: it fades */ }
  return pull;
}
function textureOf({ gl }: Pull, from: HTMLCanvasElement) {
  const texture = gl.createTexture(), more = gl.getExtension("EXT_texture_filter_anisotropic");
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, from);
  gl.generateMipmap(gl.TEXTURE_2D);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
  for (const side of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D, side, gl.CLAMP_TO_EDGE);
  if (more) gl.texParameteri(gl.TEXTURE_2D, more.TEXTURE_MAX_ANISOTROPY_EXT, 8);
  return texture;
}

function fade(card: HTMLElement, world: HTMLElement) {
  const ghost = card.cloneNode(true) as HTMLElement;
  ghost.querySelectorAll("iframe").forEach((f) => f.remove());
  for (const name of ["data-id", "id"]) ghost.removeAttribute(name);
  ghost.classList.add("va-poof");
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  world.append(ghost);
  void ghost.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 240, fill: "forwards" }).finished.finally(() => ghost.remove());
}

const still = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;

type Ready = { card: HTMLElement; paper: HTMLElement; button: HTMLElement | null; at: number; z: number; sharp: number; sheet: HTMLCanvasElement; face: WebGLTexture; word: WebGLTexture | null };
let made: Ready | null = null;
/** Paints the card before it is needed, when a hand comes near the button: the press itself must be answered at once. */
export function prepare(card: HTMLElement) {
  const p = still?.matches ? null : ready(), paper = card.querySelector<HTMLElement>(".vt-card") ?? card, r = paper.getBoundingClientRect();
  if (!p || !r.width) return null;
  const z = r.width / paper.offsetWidth || 1, sharp = Math.min(2, devicePixelRatio, 2400 / Math.max(r.width, r.height));
  if (made?.card === card && made.paper === paper && made.z === z && performance.now() - made.at < 1500) return made;
  if (made) forget(p, made);
  const button = card.querySelector<HTMLElement>(".vt-got"), sheet = picture(paper, sharp, z, EDGE, button);
  return (made = { card, paper, button, at: performance.now(), z, sharp, sheet, face: textureOf(p, sheet), word: button && textureOf(p, picture(button, sharp * 2, z, 0)) });
}
function forget({ gl }: Pull, m: Ready) { gl.deleteTexture(m.face); gl.deleteTexture(m.word); }

type Open = { go: () => number; undo: () => void };
const open = new Map<HTMLElement, Open>();

function start(card: HTMLElement, speed: number): Open | null {
  const p = ready(), m = prepare(card), world = card.parentElement;
  if (!p || !m || !world) return null;
  made = null; // it is this one's now
  const { gl, set } = p, { z, sharp, paper, button } = m, own = getComputedStyle(card), placed = own.transform === "none" ? "" : own.transform;
  const outer = card.getBoundingClientRect(), r = paper.getBoundingClientRect(), b = (button ?? paper).getBoundingClientRect();
  // All in px of the canvas world, from the corner of the drawn sheet.
  const w = r.width / z + EDGE * 2, h = r.height / z + EDGE * 2, x = (b.left + b.width / 2 - r.left) / z + EDGE, y = (b.top + b.height / 2 - r.top) / z + EDGE;
  const wide = button ? b.width / z : 0, tall = button ? b.height / z : 0, far = Math.hypot(Math.max(x, w - x) - EDGE * 0.7, Math.max(y, h - y) - EDGE * 0.7);
  const left = (r.left - outer.left) / z - EDGE, top = (r.top - outer.top) / z - EDGE, sheet = document.createElement("canvas"), pen = sheet.getContext("2d")!;
  sheet.className = "va-poof";
  sheet.width = m.sheet.width; sheet.height = m.sheet.height;
  Object.assign(sheet.style, { width: `${w}px`, height: `${h}px`, transform: `${placed} translate(${left}px, ${top}px)`, translate: own.translate }); // a ship may hold it up
  const rgb = (colour: string) => { const one = document.createElement("canvas"); one.width = one.height = 1; const g = one.getContext("2d")!; g.fillStyle = colour; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3).map((c) => c / 255); };
  const paint = button ? rgb(getComputedStyle(button).backgroundColor) : [0, 0, 0], light = rgb(own.getPropertyValue("--ship").trim() || own.getPropertyValue("--by").trim() || "#4abcce").map((c) => c * 0.8 + 0.2);
  const at = new DOMMatrix(placed), ground = { x: at.e + left + x, y: at.f + top + y }, lean = (k: number) => window.VoidField?.lean?.(k > 0 ? { ...ground, k } : null);
  let t = 0, last = 0, from = Infinity, over = false; // from: when the pull begins
  const draw = () => {
    const pulled = (t - from) / PULL, closing = clamp((t - from - PULL) / CLOSE), form = soft(t / FORM);
    const hole = (HOLE + 1.8 * soft((pulled - 0.8) / 0.2)) * (1 - closing ** 2.4), [W, H] = [sheet.width, sheet.height], through = p.sheet;
    if (through.width < W || through.height < H) { through.width = Math.max(through.width, W); through.height = Math.max(through.height, H); }
    gl.viewport(0, 0, W, H);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, m.word);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, m.face);
    set("size", w, h); set("to", x, y); set("far", far); set("gone", fallen(pulled)); set("hole", hole); set("dot_", 0.7 / (sharp * z));
    set("half_", form < 1 ? wide / 2 + (hole - wide / 2) * form : hole, form < 1 ? tall / 2 + (hole - tall / 2) * form : hole);
    set("button", wide || 1, tall || 1); set("sunk", button ? soft(t / 0.13) : 1); set("dark", clamp(t / 0.12)); set("paint", ...paint); set("light", ...light);
    set("lit", soft((t - FORM * 0.6) / 0.12) * (1 - closing));
    gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    pen.globalCompositeOperation = "copy";
    pen.drawImage(through, 0, through.height - H, W, H, 0, 0, W, H);
  };
  const end = () => { over = true; sheet.remove(); lean(0); forget(p, m); open.delete(card); };
  const go = (now: number) => {
    if (over) return;
    t += last ? Math.min(0.04, (now - last) / 1000) * speed : 0;
    last = now;
    const shut = from + PULL + CLOSE;
    if (t < shut && from < Infinity) window.VoidField?.hold?.(((shut - t) * 1000) / speed); // on a slow machine it takes longer: the others wait for it
    if (t < shut) { draw(); lean(0.22 * soft(t / FORM) + 0.78 * fallen((t - from) / PULL) ** 0.6); }
    else { sheet.remove(); lean((1 - clamp((t - shut) / REST)) ** 3); }
    if (from === Infinity && t > PATIENCE) return one.undo();
    if (t < shut + REST) requestAnimationFrame(go); else end();
  };
  const one: Open = {
    go() { if (from === Infinity) from = Math.max(t, FORM * 0.85); return ((from - t + PULL + CLOSE) * 1000) / speed; },
    undo() { card.style.visibility = ""; end(); },
  };
  draw();
  world.append(sheet);
  card.style.visibility = "hidden"; // the drawn one stands in its place
  open.set(card, one);
  requestAnimationFrame(go);
  return one;
}

/** The button was pressed: it turns into the hole and waits. */
export function begin(card: HTMLElement, { speed = 1 } = {}) { if (!open.has(card)) start(card, speed); }
/** Void said no: the card is as it was. */
export const undo = (card: HTMLElement) => open.get(card)?.undo();
/** The card is gone: it is pulled in where it stands, and may leave the page right after. Answers in how many ms the hole is closed. */
export function poof(card: HTMLElement, { speed = 1 } = {}) {
  if (!card.parentElement || document.hidden) { undo(card); return 0; }
  const one = open.get(card) ?? (still?.matches ? null : start(card, speed));
  if (one) return one.go();
  fade(card, card.parentElement);
  return 240;
}

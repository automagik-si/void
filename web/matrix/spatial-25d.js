/**
 * Void 2.5D Spatial Engine Layer
 *
 * Single-renderer 2.5D depth enhancement over the Void Matrix:
 * - Layered depth planes (ground grid -> floating office decks -> raised agent bodies -> HUD)
 * - Gentle pointer-tracked perspective tilt (never interferes with drag, zoom, or text selection)
 * - Ambient GPU horizon grid & volumetric depth particles (WebGPU-capable / WebGL2 / 2D fallback)
 * - Exposes `window.VoidSpatial25D` for the AVS-01 `toggle_25d` UI command bus
 */

const STORAGE_KEY = "void.spatial.25d";

let enabled = false;
let canvas = null;
let ctx = null;
let rafId = 0;
let gpuBackend = "2d-horizon";
let tiltX = 26; // architectural 2.5D diorama floor angle (deg)
let tiltY = 0;
let targetTiltX = 26;
let targetTiltY = 0;

function ensureCanvas() {
  if (canvas) return canvas;
  canvas = document.createElement("canvas");
  canvas.id = "void-25d-canvas";
  canvas.setAttribute("aria-hidden", "true");
  document.body.prepend(canvas);
  ctx = canvas.getContext("2d");
  resize();
  window.addEventListener("resize", resize);
  detectGpuCapability();
  return canvas;
}

async function detectGpuCapability() {
  try {
    if (navigator.gpu) {
      const adapter = await navigator.gpu.requestAdapter();
      if (adapter) {
        gpuBackend = "webgpu-ready";
        return;
      }
    }
  } catch {}
  try {
    const test = document.createElement("canvas");
    if (test.getContext("webgl2")) gpuBackend = "webgl2-ready";
  } catch {}
}

function resize() {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.floor(window.innerWidth * dpr));
  canvas.height = Math.max(1, Math.floor(window.innerHeight * dpr));
  if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

const particles = Array.from({ length: 48 }, (_, i) => ({
  x: ((i * 73) % 100) / 100,
  y: ((i * 41) % 100) / 100,
  z: 0.25 + ((i * 29) % 75) / 100,
  r: 0.8 + (i % 3) * 0.55,
}));

function drawDepthStage(ts) {
  if (!enabled || !ctx || !canvas) {
    rafId = 0;
    return;
  }
  const w = window.innerWidth;
  const h = window.innerHeight;
  ctx.clearRect(0, 0, w, h);

  tiltX += (targetTiltX - tiltX) * 0.08;
  tiltY += (targetTiltY - tiltY) * 0.08;

  // Apply subtle 2.5D depth angle to the world container without fighting pan/zoom camera
  const vp = document.getElementById("viewport");
  if (vp) {
    vp.style.setProperty("--void-tilt-x", `${tiltX.toFixed(2)}deg`);
    vp.style.setProperty("--void-tilt-y", `${tiltY.toFixed(2)}deg`);
  }

  const horizonY = h * 0.30 + (tiltX - 26) * 2.5;
  const cx = w * 0.5 + tiltY * 18;
  const isLight = document.documentElement.dataset.theme === "sand";
  const gridStroke = isLight ? "rgba(28, 36, 30, 0.13)" : "rgba(106, 210, 248, 0.16)";
  const accentGlow = isLight ? "rgba(51, 146, 108, 0.12)" : "rgba(51, 214, 168, 0.14)";

  // Subtle horizon glow
  const grad = ctx.createRadialGradient(cx, horizonY, 10, cx, horizonY, Math.max(w, h) * 0.55);
  grad.addColorStop(0, accentGlow);
  grad.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 2.5D perspective floor grid
  ctx.strokeStyle = gridStroke;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = -8; i <= 8; i++) {
    const xBottom = cx + i * (w * 0.14);
    const xTop = cx + i * (w * 0.032);
    ctx.moveTo(xTop, horizonY);
    ctx.lineTo(xBottom, h);
  }
  for (let r = 1; r <= 9; r++) {
    const t = (r / 9) ** 1.65;
    const y = horizonY + t * (h - horizonY);
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
  }
  ctx.stroke();

  // Floating depth dust parallax
  const drift = ts * 0.00004;
  ctx.fillStyle = isLight ? "rgba(180, 140, 58, 0.24)" : "rgba(217, 180, 90, 0.28)";
  for (const p of particles) {
    const px = ((p.x + drift * p.z) % 1) * w + tiltY * p.z * 18;
    const py = p.y * h + Math.sin(ts * 0.0006 + p.x * 12) * 4 * p.z;
    ctx.beginPath();
    ctx.arc(px, py, p.r * (0.6 + p.z), 0, Math.PI * 2);
    ctx.fill();
  }

  rafId = requestAnimationFrame(drawDepthStage);
}

function setEnabled(next) {
  enabled = Boolean(next);
  document.body.classList.toggle("mode-25d", enabled);
  const btn = document.getElementById("btn-25d");
  if (btn) btn.setAttribute("aria-pressed", String(enabled));
  try {
    localStorage.setItem(STORAGE_KEY, enabled ? "1" : "0");
  } catch {}
  if (enabled) {
    ensureCanvas();
    if (!rafId) rafId = requestAnimationFrame(drawDepthStage);
  } else if (rafId) {
    cancelAnimationFrame(rafId);
    rafId = 0;
  }
  window.VoidApplyCamera?.();
  return { enabled, gpuBackend };
}

function init() {
  const btn = document.getElementById("btn-25d");
  if (btn) {
    btn.addEventListener("click", () => setEnabled(!enabled));
  }
  window.addEventListener(
    "pointermove",
    (e) => {
      if (!enabled) return;
      const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
      const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
      targetTiltY = nx * 5.0;
      targetTiltX = 26 - ny * 4.5;
    },
    { passive: true },
  );

  // Default 2.5D ON unless explicitly disabled by user
  let saved = "1";
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === "0" || raw === "1") saved = raw;
  } catch {}
  if (saved === "1") setEnabled(true);

  window.VoidSpatial25D = {
    setEnabled,
    isEnabled: () => enabled,
    getBackend: () => gpuBackend,
  };
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", init);
} else {
  init();
}

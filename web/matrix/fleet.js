import * as T from "three";
import { lightFleet, buildShip } from "./ships.js";

const canvas = document.getElementById("fleet");
const renderer = new T.WebGLRenderer({ canvas, alpha: true, antialias: true });
renderer.outputColorSpace = T.SRGBColorSpace;
const scene = new T.Scene();
const camera = new T.OrthographicCamera(-1, 1, 1, -1, 0.1, 4000);
camera.position.z = 2000;
lightFleet(scene);

const ships = new Map();
const hangarShips = new Map(); // 4 selectable ships cruising in formation during onboarding

const HANGAR_LAYOUT = [
  { id: "alex",        profile: "human",  role: "captain",  slotX: -0.27, slotY:  0.07, phase: 0.0, color: "#24D7B2" },
  { id: "antigravity", profile: "violet", role: "research", slotX: -0.09, slotY:  0.14, phase: 1.4, color: "#AC8AFF" },
  { id: "claude",      profile: "claude", role: "builder",  slotX:  0.09, slotY:  0.14, phase: 2.8, color: "#FF8754" },
  { id: "codex",       profile: "codex",  role: "infra",    slotX:  0.27, slotY:  0.07, phase: 4.2, color: "#438EFF" },
];

// Shared state driven by copilot.js: { mode: "select" | "hero" | "off", hovered: id|null, selected: id|null, working: boolean }
const hangar = {
  mode: window.__voidHangarWanted?.mode || "off", // only the page knows whether there is a ship to choose
  hovered: window.__voidHangarWanted?.hovered || null,
  selected: window.__voidHangarWanted?.selected || null,
  working: Boolean(window.__voidHangarWanted?.working),
  workBlend: 0,
  anim: new Map(), // id -> { x, y, scale, bank, peel }
};

function resize() {
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
  renderer.setSize(innerWidth, innerHeight, false);
  Object.assign(camera, {
    left: -innerWidth / 2,
    right: innerWidth / 2,
    top: innerHeight / 2,
    bottom: -innerHeight / 2,
  });
  camera.updateProjectionMatrix();
}
resize();
addEventListener("resize", resize);
canvas.addEventListener("webglcontextlost", () => document.body.classList.remove("has-fleet"));
canvas.addEventListener("webglcontextrestored", () => document.body.classList.add("has-fleet"));

function ensureHangarShips() {
  for (const spec of HANGAR_LAYOUT) {
    if (!hangarShips.has(spec.id)) {
      const built = buildShip(spec.profile, spec.role);
      scene.add(built.model);
      hangarShips.set(spec.id, { ...built, spec });
      hangar.anim.set(spec.id, {
        x: spec.slotX * innerWidth,
        y: spec.slotY * innerHeight,
        scale: 34,
        bank: 0,
        peel: 0,
      });
    }
  }
}

function drawHangar(now) {
  ensureHangarShips();
  const t = now * 0.001;
  const baseScale = Math.max(24, Math.min(44, innerWidth * 0.036));
  const positions = {};
  hangar.workBlend += ((hangar.working ? 1 : 0) - hangar.workBlend) * 0.08;
  const wb = hangar.workBlend;

  for (const spec of HANGAR_LAYOUT) {
    const entry = hangarShips.get(spec.id);
    const st = hangar.anim.get(spec.id);
    const isSel = hangar.selected === spec.id;
    const isHov = hangar.hovered === spec.id;
    const peeling = hangar.mode === "hero" && !isSel;

    let targetX = spec.slotX * Math.min(innerWidth, 1180);
    let targetY = spec.slotY * innerHeight + Math.sin(t * 1.4 + spec.phase) * 9;
    let targetScale = baseScale * (isHov ? 1.18 : 1.0);
    let targetBank = isHov ? 0.18 * Math.sin(t * 2.2) : 0.06 * Math.cos(t * 0.9 + spec.phase);

    if (hangar.mode === "hero") {
      if (isSel) {
        const pulse = Math.sin(t * 5.2);
        const compact = innerHeight < 540;
        targetX = Math.sin(t * (0.7 + wb * 0.8)) * (14 + wb * 5);
        targetY = innerHeight * (compact ? 0.27 : 0.22) + Math.sin(t * 1.3) * 7 + wb * (5 + pulse * 3.0);
        targetScale = baseScale * ((compact ? 1.06 : 1.24) + wb * (0.045 + pulse * 0.018));
        targetBank = 0.07 * Math.cos(t * 0.9) + wb * 0.06 * Math.sin(t * 2.8);
      } else {
        // Bank cleanly away and climb out of frame
        const side = spec.slotX < 0 ? -1 : 1;
        targetX = side * (innerWidth * 0.85);
        targetY = innerHeight * 0.75;
        targetScale = baseScale * 0.55;
        targetBank = side * 0.95;
      }
    }

    const lerp = peeling ? 0.065 : 0.11;
    st.x += (targetX - st.x) * lerp;
    st.y += (targetY - st.y) * lerp;
    st.scale += (targetScale - st.scale) * lerp;
    st.bank += (targetBank - st.bank) * lerp;

    const visible = Math.abs(st.x) < innerWidth * 0.72 && Math.abs(st.y) < innerHeight * 0.68;
    entry.model.visible = visible;
    if (visible) {
      entry.model.position.set(st.x, st.y, isSel || isHov ? 220 : 120);
      entry.model.scale.setScalar(st.scale);
      // Dorsal chase-cam nose-up ascent: nose (+Z) -> +Y (up), top canopy (+Y) -> +Z (facing viewer)
      const pitch = 1.16 + (isHov ? -0.14 : 0) - (isSel ? wb * 0.07 : 0) + 0.04 * Math.sin(t * 1.2 + spec.phase);
      const yaw = Math.PI + (isHov ? 0.12 * Math.sin(t * 1.5) : 0.06 * Math.sin(t * 0.7 + spec.phase));
      entry.model.rotation.set(pitch, yaw, st.bank, "ZXY");
      const selThrust = isSel
        ? 1.28 + wb * (0.42 + 0.28 * Math.sin(t * 6.4))
        : (isHov ? 1.28 : 0.86 + 0.12 * Math.cos(t * 2.5 + spec.phase));
      const glowTint = (isHov || (isSel && wb > 0.15)) ? spec.color : null;
      entry.thrust(selThrust, glowTint);
    }

    // Export screen coordinates (top-left origin) for interactive hit targets & ion wakes
    positions[spec.id] = {
      sx: innerWidth / 2 + st.x,
      sy: innerHeight / 2 - st.y,
      scale: st.scale,
      color: spec.color,
      visible,
    };
  }
  window.VoidHangarScreen = positions;
}

function draw(items, cam) {
  const now = performance.now();
  const hangarActive = hangar.mode === "select" || hangar.mode === "hero";

  for (const [, h] of hangarShips) {
    if (!hangarActive) h.model.visible = false;
  }
  if (hangarActive) {
    for (const [, s] of ships) s.model.visible = false;
    drawHangar(now);
    renderer.render(scene, camera);
    return;
  }

  for (const [id, ship] of ships) {
    const el = items.get(id)?.el;
    const wantKey = el ? `${el.dataset.profile}:${el.dataset.role || "builder"}` : null;
    if (wantKey !== ship.key) {
      scene.remove(ship.model);
      ships.delete(id);
    }
  }
  for (const [id, rp] of items) {
    const profile = rp.el.dataset.profile;
    const role = rp.el.dataset.role || "builder";
    const key = `${profile}:${role}`;
    if (!ships.has(id)) {
      const ship = buildShip(profile, role);
      scene.add(ship.model);
      ships.set(id, { ...ship, key });
    }
    const { model, thrust } = ships.get(id);
    model.visible = rp.visible;
    if (!model.visible) continue;
    const roleScale = Number(rp.el.dataset.roleScale || 1);
    const activity = rp.el.dataset.activity || "";
    const postureScale = activity === "working" ? 1.05 : (activity === "unknown" || activity === "closed") ? 0.90 : 1.0;
    const powerScale = activity === "working" ? Math.max(rp.power, 0.72) : (activity === "unknown" || activity === "closed") ? rp.power * 0.25 : rp.power;
    model.position.set(rp.sx - innerWidth / 2, innerHeight / 2 - rp.sy, rp.layer);
    model.scale.setScalar(rp.scale * roleScale * postureScale);
    model.rotation.set(rp.pitch + (activity === "working" ? 0.14 : 0), rp.yaw, rp.roll, "ZXY");
    thrust(powerScale, rp.seam);
  }
  renderer.render(scene, camera);
}

window.VoidFleet = {
  draw,
  setHangar(patch = {}) {
    if (patch.mode !== undefined) hangar.mode = patch.mode;
    if (patch.hovered !== undefined) hangar.hovered = patch.hovered;
    if (patch.selected !== undefined) hangar.selected = patch.selected;
    if (patch.working !== undefined) hangar.working = Boolean(patch.working);
  },
};
document.body.classList.add("has-fleet");

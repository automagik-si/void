/**
 * Void — Unified @automagik/pets Renderer + Hood/Gear Studio + 24h TTL Ring + Runtime Closure
 *
 * Reuses the Bot team's canonical ESM art & pose modules directly from /pet-engine/:
 *   - characters.js (33 characters, bakeMarkup)
 *   - inks.js (19 inks + aurora gradient)
 *   - pet-poses.js (ROWS, POSES, lookPose, sleepPose)
 */

import { CHARACTERS, bakeMarkup } from "/pet-engine/characters.js";
import { INKS, GRADIENTS } from "/pet-engine/inks.js";
import { ROWS, POSES, lookPose } from "/pet-engine/pet-poses.js";

const CHAR_KEYS = Object.keys(CHARACTERS);
const INK_KEYS = Object.keys(INKS);

const SPRITE_URLS = {
  antigravity: "/pets/antigravity.png",
  alex: "/pets/alex-loop.png",
  claude: "/pets/claude.png",
  codex: "/pets/codex.png",
};

const SPECIAL_PETS = [
  { id: "owl-mentor", label: "Old Owl · Mentor", color: "#D9B45A" },
  { id: "alex", label: "Alex Owl", color: "#33D6A8" },
  { id: "antigravity", label: "Antigravity", color: "#6AD2F8" },
  { id: "claude", label: "Claude", color: "#E08B67" },
  { id: "codex", label: "Codex", color: "#9CC5A1" },
  { id: "human", label: "Human Orb", color: "#33D6A8" },
];

const svgCache = new Map();

/* -------------------- 1. Inject @automagik/pets Ink CSS Variables (Night & Sand) -------------------- */

export function syncInkVariables(theme = "night") {
  const idx = theme === "day" ? 0 : 1;
  const root = document.documentElement;
  for (const [name, pair] of Object.entries(INKS)) {
    root.style.setProperty(`--bt-ink-${name}`, pair[idx] || pair[0]);
  }
}

syncInkVariables(document.documentElement.getAttribute("data-theme") === "day" ? "day" : "night");
new MutationObserver(() => {
  syncInkVariables(document.documentElement.getAttribute("data-theme") === "day" ? "day" : "night");
}).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

/* -------------------- 2. Parse Pet ID (Special vs @automagik/pets <shape>-<ink>) -------------------- */

export function parsePetSpec(petId) {
  const raw = String(petId || "antigravity").trim().toLowerCase();
  if (raw === "human") return { kind: "human", id: "human" };
  if (raw === "owl-mentor" || raw === "old-owl") return { kind: "owl-mentor", id: "owl-mentor" };
  if (SPRITE_URLS[raw]) return { kind: "sprite", id: raw, url: SPRITE_URLS[raw] };

  // Match <shape>-<ink> against the canonical 33x19 @automagik/pets catalog
  const dash = raw.lastIndexOf("-");
  if (dash > 0) {
    const shape = raw.slice(0, dash);
    const ink = raw.slice(dash + 1);
    if (CHARACTERS[shape] && INKS[ink]) {
      return { kind: "automagik", id: raw, shape, ink };
    }
  }
  if (CHARACTERS[raw]) {
    return { kind: "automagik", id: `${raw}-aurora`, shape: raw, ink: "aurora" };
  }
  // Fallback to baked folder if custom
  if (/^[a-z0-9-]+$/.test(raw)) {
    return { kind: "sprite", id: raw, url: `/pets/baked/${raw}/spritesheet.webp` };
  }
  return { kind: "sprite", id: "antigravity", url: SPRITE_URLS.antigravity };
}

function getAutomagikLayers(shape, ink) {
  const key = `${shape}::${ink}`;
  if (!svgCache.has(key)) {
    const baked = bakeMarkup(shape, ink);
    // Prefix gradient IDs uniquely per shape+ink so multiple pets on canvas never collide on id="g"!
    const uid = `ag_${shape}_${ink}`.replace(/[^a-z0-9_]/gi, "_");
    const body = baked.body
      .replaceAll('id="g"', `id="${uid}_g"`)
      .replaceAll('url(#g)', `url(#${uid}_g)`);
    svgCache.set(key, { box: baked.box, body, faces: baked.faces });
  }
  return svgCache.get(key);
}

/* -------------------- 3. Bespoke Old Owl Mentor Vector SVG (Fostering Alex) -------------------- */

function oldOwlMentorMarkup(face = "open") {
  const eyeSvg = {
    open: `
      <circle cx="38" cy="44" r="7.4" fill="#181512"/>
      <circle cx="62" cy="44" r="7.4" fill="#181512"/>
      <circle cx="40.2" cy="41.8" r="2.6" fill="#fff6dc"/>
      <circle cx="64.2" cy="41.8" r="2.6" fill="#fff6dc"/>
      <circle cx="36.2" cy="46.2" r="1.1" fill="#f0c869" opacity=".8"/>
      <circle cx="60.2" cy="46.2" r="1.1" fill="#f0c869" opacity=".8"/>
    `,
    closed: `
      <path d="M31 44 Q38 48 45 44" fill="none" stroke="#181512" stroke-width="2.6" stroke-linecap="round"/>
      <path d="M55 44 Q62 48 69 44" fill="none" stroke="#181512" stroke-width="2.6" stroke-linecap="round"/>
    `,
    happy: `
      <path d="M31 45 Q38 38 45 45" fill="none" stroke="#181512" stroke-width="2.8" stroke-linecap="round"/>
      <path d="M55 45 Q62 38 69 45" fill="none" stroke="#181512" stroke-width="2.8" stroke-linecap="round"/>
    `,
    focused: `
      <rect x="31.5" y="40.5" width="13" height="7" rx="3.5" fill="#181512"/>
      <rect x="55.5" y="40.5" width="13" height="7" rx="3.5" fill="#181512"/>
      <circle cx="40.5" cy="42.5" r="2" fill="#fff6dc"/>
      <circle cx="64.5" cy="42.5" r="2" fill="#fff6dc"/>
    `,
    sad: `
      <circle cx="38" cy="45" r="6.4" fill="#181512"/>
      <circle cx="62" cy="45" r="6.4" fill="#181512"/>
      <circle cx="39.5" cy="43.2" r="2" fill="#fff6dc"/>
      <circle cx="63.5" cy="43.2" r="2" fill="#fff6dc"/>
      <path d="M34 54 q2.5 5 0 7.5 q-2.5 -2.5 0 -7.5z" fill="#6ad2f8"/>
    `,
    asleep: `
      <path d="M31 44 Q38 49 45 44" fill="none" stroke="#181512" stroke-width="2.4" stroke-linecap="round"/>
      <path d="M55 44 Q62 49 69 44" fill="none" stroke="#181512" stroke-width="2.4" stroke-linecap="round"/>
    `,
  }[face] || "";

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" class="owl-mentor-svg">
      <defs>
        <linearGradient id="owl_gold_body" x1="18%" y1="10%" x2="84%" y2="95%">
          <stop offset="0%" stop-color="#f3dca0"/>
          <stop offset="52%" stop-color="#d4aa54"/>
          <stop offset="100%" stop-color="#8b6528"/>
        </linearGradient>
        <linearGradient id="owl_belly" x1="50%" y1="0%" x2="50%" y2="100%">
          <stop offset="0%" stop-color="#fbf2da"/>
          <stop offset="100%" stop-color="#dec792"/>
        </linearGradient>
        <linearGradient id="owl_scarf" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="#33d6a8"/>
          <stop offset="100%" stop-color="#1c8b6d"/>
        </linearGradient>
      </defs>
      <!-- Ear tufts (wise old owl) -->
      <path d="M25 32 L17 14 L36 24 Z" fill="#b78b3b"/>
      <path d="M75 32 L83 14 L64 24 Z" fill="#b78b3b"/>
      <!-- Subtle silver-gold mentor brows -->
      <path d="M23 29 Q35 20 47 28" fill="none" stroke="#f8edd2" stroke-width="2.6" stroke-linecap="round" opacity=".88"/>
      <path d="M77 29 Q65 20 53 28" fill="none" stroke="#f8edd2" stroke-width="2.6" stroke-linecap="round" opacity=".88"/>
      <!-- Round body -->
      <ellipse cx="50" cy="57" rx="33" ry="34" fill="url(#owl_gold_body)"/>
      <!-- Left & right tucked wings -->
      <path class="owl-wing-l" d="M20 49 C11 58 13 76 24 81 C26 71 25 58 20 49 Z" fill="#9c722d"/>
      <path class="owl-wing-r" d="M80 49 C89 58 87 76 76 81 C74 71 75 58 80 49 Z" fill="#9c722d"/>
      <!-- Parchment feathered belly -->
      <ellipse cx="50" cy="68" rx="20" ry="19" fill="url(#owl_belly)" opacity=".92"/>
      <path d="M40 65 q4 3 8 0 M52 65 q4 3 8 0 M45 73 q5 3.5 10 0" fill="none" stroke="#b99652" stroke-width="1.8" stroke-linecap="round" opacity=".7"/>
      <!-- Facial discs -->
      <circle cx="38" cy="44" r="13.5" fill="#fbf3de" opacity=".92"/>
      <circle cx="62" cy="44" r="13.5" fill="#fbf3de" opacity=".92"/>
      <!-- Eyes (gaze-shifted via .pet-face-layer) -->
      <g class="owl-eyes">${eyeSvg}</g>
      <!-- Wise round brass spectacles -->
      <circle cx="38" cy="44" r="11.2" fill="none" stroke="#7d5920" stroke-width="1.9"/>
      <circle cx="62" cy="44" r="11.2" fill="none" stroke="#7d5920" stroke-width="1.9"/>
      <line x1="49.2" y1="44" x2="50.8" y2="44" stroke="#7d5920" stroke-width="1.9"/>
      <!-- Beak -->
      <path d="M46 49 L54 49 L50 56 Z" fill="#e59a2e"/>
      <!-- Botanical emerald mentor scarf -->
      <path d="M25 62 Q50 72 75 62 Q73 69 50 75 Q27 69 25 62 Z" fill="url(#owl_scarf)"/>
      <path d="M62 67 L69 83 L60 82 L56 69 Z" fill="#23a782"/>
      <!-- Little feet -->
      <path d="M39 89 L36 94 M42 89 L42 94 M58 89 L58 94 M61 89 L64 94" stroke="#c88326" stroke-width="2.4" stroke-linecap="round"/>
    </svg>
  `;
}

/* -------------------- 4. Mount & Animate Pet Inside Any Ring or Preview Stage -------------------- */

export function mountPetVisual(container, actor) {
  if (!container || !actor) return;
  const spec = parsePetSpec(actor.pet || (actor.kind === "human" ? "human" : "antigravity"));
  const key = `${spec.kind}:${spec.id}:${actor.name || ""}`;
  if (container.dataset.petKey === key) return;
  container.dataset.petKey = key;
  container.dataset.petKind = spec.kind;
  container.dataset.petId = spec.id;

  if (spec.kind === "human") {
    const initial = escapeHtml((actor.name || "F")[0] || "F");
    container.innerHTML = `<div class="human-avatar">${initial}</div>`;
    return;
  }

  if (spec.kind === "owl-mentor") {
    container.innerHTML = `<div class="pet-vec owl-mentor-vec" data-face="open">${oldOwlMentorMarkup("open")}</div>`;
    return;
  }

  if (spec.kind === "automagik") {
    const layers = getAutomagikLayers(spec.shape, spec.ink);
    container.innerHTML = `
      <div class="pet-vec automagik-vec" data-shape="${escapeHtml(spec.shape)}" data-ink="${escapeHtml(spec.ink)}" data-face="open">
        <div class="pet-body-layer">${layers.body}</div>
        <div class="pet-face-layer">${layers.faces.open}</div>
      </div>
    `;
    return;
  }

  // Codex v2 spritesheet fallback (alex, antigravity, claude, codex, baked)
  container.innerHTML = `<div class="pet-sprite" style="background-image:url('${escapeHtml(spec.url)}')"></div>`;
}

function resolvePoseName(actor, dist, dx) {
  if (dist > 2.4) return dx >= 0 ? "running-right" : "running-left";
  const p = String(actor.pose || "idle").toLowerCase();
  if (actor.receipt === "blocked" || actor.ttl?.state === "blocked" || p === "failed") return "failed";
  if (p === "waving") return "waving";
  if (p === "working" || p === "running") return "running";
  if (p === "jumping") return "jumping";
  if (p === "waiting") return "waiting";
  if (p === "review") return "review";
  return "idle";
}

function frameIndexForPose(poseName, now, seedOffset = 0) {
  const rowDef = ROWS[poseName] || ROWS.idle;
  const msArr = rowDef.ms;
  const total = msArr.reduce((a, b) => a + b, 0);
  let t = (now + seedOffset) % total;
  for (let i = 0; i < msArr.length; i++) {
    if (t < msArr[i]) return i;
    t -= msArr[i];
  }
  return 0;
}

function spawnWalkDust(actorEl, facingRight) {
  const host = actorEl?.querySelector(".ring-anchor");
  if (!host) return;
  const mote = document.createElement("span");
  mote.className = "walk-dust-mote";
  const jitterX = (Math.random() - 0.5) * 14 + (facingRight ? -16 : 16);
  mote.style.setProperty("--dx", `${jitterX.toFixed(1)}px`);
  mote.style.setProperty("--drift", `${(facingRight ? -14 : 14) + (Math.random() - 0.5) * 10}px`);
  host.appendChild(mote);
  setTimeout(() => mote.remove(), 520);
}

/**
 * Called every animation frame from matrix.js stepAvatars(now, tick)
 * Drives real locomotion (hop, lean, squash/stretch, gaze, directional spritesheet rows, footstep dust)!
 */
export function stepPetVisual(actorEl, actor, rp, now, dx, dy, dist, gazeTarget) {
  const slot = actorEl.querySelector(".pet-slot");
  if (!slot) return;

  const spec = parsePetSpec(actor.pet || (actor.kind === "human" ? "human" : "antigravity"));
  const poseName = resolvePoseName(actor, dist, dx);
  const seed = (actor.id || "").split("").reduce((a, c) => a + c.charCodeAt(0) * 37, 0);
  const frameIdx = frameIndexForPose(poseName, now, seed);

  // Compute exact pose physics from @automagik/pets pet-poses.js!
  let p = (POSES[poseName] || POSES.idle)(frameIdx);

  // When idle & near a conversation partner or owner, softly glance toward them via lookPose(0..15)
  if (poseName === "idle" && gazeTarget && dist <= 2.4) {
    const gdx = gazeTarget.x - rp.x;
    const gdy = gazeTarget.y - rp.y;
    const gDist = Math.hypot(gdx, gdy);
    if (gDist > 12 && gDist < 360) {
      const ang = Math.atan2(gdx, -gdy); // 0 = up, clockwise
      const norm = ((ang / (Math.PI * 2)) + 1) % 1;
      const dir = Math.round(norm * 16) % 16;
      const lp = lookPose(dir);
      p = { ...p, gx: lp.gx * 0.85, gy: lp.gy * 0.85, rot: p.rot + lp.rot * 0.45 };
    }
  }

  // Emit subtle botanical dust motes under feet while walking
  if (dist > 4.5) {
    rp.lastDustAt = rp.lastDustAt || 0;
    if (now - rp.lastDustAt > 140) {
      rp.lastDustAt = now;
      spawnWalkDust(actorEl, dx >= 0);
    }
  }

  if (spec.kind === "automagik") {
    const vec = slot.querySelector(".automagik-vec");
    if (!vec) return;
    // Apply smooth squash/stretch, hop & tilt from pet-poses.js!
    const dyPx = p.dy * 0.28;
    const dxPx = p.dx * 0.45;
    vec.style.transform = `translate(${dxPx.toFixed(1)}px, ${dyPx.toFixed(1)}px) rotate(${p.rot.toFixed(1)}deg) scale(${p.sx.toFixed(3)}, ${p.sy.toFixed(3)})`;
    // Swap face expression cleanly only when changed
    const faceName = p.face || "open";
    if (vec.dataset.face !== faceName) {
      vec.dataset.face = faceName;
      const layers = getAutomagikLayers(spec.shape, spec.ink);
      const faceEl = vec.querySelector(".pet-face-layer");
      if (faceEl && layers.faces[faceName]) faceEl.innerHTML = layers.faces[faceName];
    }
    const faceEl = vec.querySelector(".pet-face-layer");
    if (faceEl) {
      faceEl.style.transform = `translate(${(p.gx * 3.8).toFixed(1)}px, ${(p.gy * 2.6).toFixed(1)}px)`;
    }
    return;
  }

  if (spec.kind === "owl-mentor") {
    const vec = slot.querySelector(".owl-mentor-vec");
    if (!vec) return;
    const dyPx = p.dy * 0.28;
    const dxPx = p.dx * 0.45;
    vec.style.transform = `translate(${dxPx.toFixed(1)}px, ${dyPx.toFixed(1)}px) rotate(${p.rot.toFixed(1)}deg) scale(${p.sx.toFixed(3)}, ${p.sy.toFixed(3)})`;
    const faceName = p.face || "open";
    if (vec.dataset.face !== faceName) {
      vec.dataset.face = faceName;
      vec.innerHTML = oldOwlMentorMarkup(faceName);
    }
    const eyes = vec.querySelector(".owl-eyes");
    if (eyes) {
      eyes.style.transform = `translate(${(p.gx * 2.6).toFixed(1)}px, ${(p.gy * 1.9).toFixed(1)}px)`;
    }
    // Gentle wing flutter when walking or waving!
    vec.classList.toggle("flapping", dist > 3 || poseName === "waving" || poseName === "jumping");
    return;
  }

  if (spec.kind === "human") {
    const orb = slot.querySelector(".human-avatar");
    if (orb) {
      const tilt = dist > 2.5 ? (dx >= 0 ? 7 : -7) : 0;
      const lift = dist > 2.5 ? p.dy * 0.24 : 0;
      orb.style.transform = `translateY(${lift.toFixed(1)}px) rotate(${tilt}deg) scale(${p.sx.toFixed(3)}, ${p.sy.toFixed(3)})`;
    }
    return;
  }

  // Codex v2 spritesheet with exact ROWS frame counts & timing (ZERO off-sheet blank frames!)
  const sprite = slot.querySelector(".pet-sprite");
  if (sprite) {
    const rowDef = ROWS[poseName] || ROWS.idle;
    const cellW = 58;
    const cellH = 62;
    const safeFrame = frameIdx % rowDef.ms.length;
    sprite.style.backgroundSize = "800% 900%";
    sprite.style.backgroundPosition = `-${safeFrame * cellW}px -${rowDef.row * cellH}px`;
    const tilt = dist > 2.5 ? (dx >= 0 ? 4 : -4) : 0;
    sprite.style.transform = `rotate(${tilt}deg)`;
  }
}

/* -------------------- 5. Session time for the character sheet -------------------- */

export function formatRemaining(ms) {
  if (ms == null || !Number.isFinite(ms)) return "TTL ?";
  if (ms <= 0) return "0h 00m";
  if (ms < 60000) return "<1 min";
  const totalMin = Math.floor(ms / 60000);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

export function computeLiveTtl(actor, nowMs = Date.now()) {
  const safeNow = nowMs > 1e12 ? nowMs : Date.now();
  const ttlHours = Number(actor?.ttl_hours) > 0 ? Number(actor.ttl_hours) : 24;
  const ttlMs = ttlHours * 3600 * 1000;
  const startedAt = actor?.started_at || actor?.ttl?.started_at || null;
  const isClosed = actor?.receipt === "closed" || actor?.phase === "encerrar";

  if (isClosed) {
    return { known: true, state: "closed", fraction: 0, remainingMs: 0, label: "CLOSED", tip: "Runtime closed · report filed in Daily pile" };
  }
  if (!startedAt) {
    return {
      known: false,
      state: actor?.receipt === "blocked" ? "blocked" : "unknown",
      fraction: null,
      remainingMs: null,
      label: actor?.receipt === "blocked" ? "BLOCKED" : "TTL ?",
      tip: actor?.blocked_reason
        ? `Blocked (${actor.blocked_owner || "owner"}): ${actor.blocked_reason}`
        : "Original session start unknown (never fabricated on reopen)",
    };
  }
  const startMs = Date.parse(startedAt);
  if (!Number.isFinite(startMs)) {
    return { known: false, state: "unknown", fraction: null, remainingMs: null, label: "TTL ?", tip: "Timestamp invalid" };
  }
  const expiresMs = Date.parse(actor?.ttl?.expires_at) || startMs + ttlMs;
  const remainingMs = Math.max(0, expiresMs - safeNow);
  const fraction = Math.max(0, Math.min(1, remainingMs / ttlMs));
  const expired = remainingMs <= 0;

  let state = "healthy";
  if (actor?.receipt === "blocked" || expired) state = "blocked";
  else if (remainingMs < 2 * 3600 * 1000) state = "urgent";
  else if (remainingMs < 6 * 3600 * 1000) state = "caution";

  const label = state === "blocked" ? "BLOCKED" : formatRemaining(remainingMs);
  const tip =
    state === "blocked"
      ? `Blocked (${actor?.blocked_owner || actor?.owner || "owner"}): ${actor?.blocked_reason || "24h window reached — handoff/receipt needed (never auto-killed)"}`
      : `${ttlHours}h TTL · ${formatRemaining(remainingMs)} left · started ${new Date(startMs).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;

  return { known: true, state, fraction, remainingMs, label, tip };
}

/* -------------------- 6. World-Native Meeseeks "Poof!" Animation -------------------- */

export function triggerMeeseeksPoof(actorEl, { label = "EXISTENCE COMPLETE", outcomeId = "", preview = false } = {}) {
  const anchor = actorEl?.querySelector(".ring-anchor");
  if (!anchor) return;

  const fx = document.createElement("div");
  fx.className = "meeseeks-poof-fx";

  // 16 outward botanical-gold & emerald stardust motes
  const motesHtml = Array.from({ length: 16 }, (_, i) => {
    const angle = (i / 16) * Math.PI * 2 + (Math.random() - 0.5) * 0.25;
    const dist = 48 + Math.random() * 38;
    const mx = Math.cos(angle) * dist;
    const my = Math.sin(angle) * dist - 10;
    const tint = i % 3 === 0 ? "mint" : i % 3 === 1 ? "gold" : "ivory";
    const size = 3 + Math.random() * 4.5;
    return `<span class="poof-mote ${tint}" style="--mx:${mx.toFixed(1)}px;--my:${my.toFixed(1)}px;--sz:${size.toFixed(1)}px;--d:${(i * 18)}ms"></span>`;
  }).join("");

  // Stylized comic-cloud puff rendered in Void's antique-gold & botanical-mint line art
  fx.innerHTML = `
    <svg class="poof-cloud-svg" viewBox="0 0 180 180" aria-hidden="true">
      <g class="poof-ring-outer">
        <circle cx="90" cy="90" r="44" fill="none" stroke="rgba(217,180,90,0.85)" stroke-width="2" stroke-dasharray="10 8"/>
      </g>
      <g class="poof-puffs">
        <circle cx="90" cy="52" r="24" fill="rgba(243,234,210,0.22)" stroke="#d9b45a" stroke-width="1.6"/>
        <circle cx="122" cy="70" r="21" fill="rgba(51,214,168,0.20)" stroke="#33d6a8" stroke-width="1.6"/>
        <circle cx="118" cy="108" r="23" fill="rgba(243,234,210,0.20)" stroke="#d9b45a" stroke-width="1.6"/>
        <circle cx="84" cy="124" r="22" fill="rgba(51,214,168,0.18)" stroke="#33d6a8" stroke-width="1.6"/>
        <circle cx="56" cy="102" r="21" fill="rgba(243,234,210,0.22)" stroke="#d9b45a" stroke-width="1.6"/>
        <circle cx="60" cy="66" r="20" fill="rgba(51,214,168,0.18)" stroke="#33d6a8" stroke-width="1.6"/>
        <circle cx="90" cy="90" r="30" fill="rgba(248,240,220,0.34)"/>
      </g>
    </svg>
    ${motesHtml}
    <div class="poof-banner">
      <span class="poof-star">✦</span>
      <span>${escapeHtml(label)}</span>
      ${outcomeId ? `<span class="poof-id">${escapeHtml(outcomeId)}</span>` : ""}
      ${preview ? `<span class="poof-id">PREVIEW</span>` : ""}
    </div>
  `;

  anchor.appendChild(fx);
  actorEl.classList.add("is-poofing");
  setTimeout(() => {
    actorEl.classList.remove("is-poofing");
    fx.remove();
  }, 1650);
}

/* -------------------- 7. Presence Hood / Gear Customizer Modal -------------------- */

let hoodState = {
  open: false,
  actorId: null,
  pet: "owl-mentor",
  shape: "kitty",
  ink: "aurora",
  purpose: "",
  pose: "running-right",
  tab: "pets",
  rafId: null,
};

function ensureHoodModal() {
  let backdrop = document.getElementById("hood-modal");
  if (backdrop) return backdrop;

  backdrop = document.createElement("div");
  backdrop.id = "hood-modal";
  backdrop.className = "modal-backdrop";
  backdrop.hidden = true;
  backdrop.innerHTML = `
    <div class="modal-card hood-card" role="dialog" aria-modal="true" aria-label="Presence Hood & Pet Studio">
      <div class="card-head">
        <div>
          <div class="card-title" id="hood-title">Presence Hood · Pet Studio</div>
          <div class="card-meta" id="hood-subtitle">Unified @automagik/pets (33 characters × 19 inks) · 24h System of Work</div>
        </div>
        <button class="pill-mini" id="btn-hood-close" aria-label="Fechar">×</button>
      </div>

      <div class="hood-grid">
        <!-- Left: Live Animated Pet Stage + Purpose -->
        <div class="hood-stage-col">
          <div class="hood-preview-ring">
            <div class="ring-anchor hood-anchor">
              <div class="actor-ring hood-ring">
                <div class="pet-slot" id="hood-preview-slot"></div>
              </div>
            </div>
          </div>
          <div class="hood-pet-label" id="hood-pet-label">owl-mentor</div>
          <div class="hood-poses" id="hood-poses">
            <button class="pill-mini" data-pose="idle">idle</button>
            <button class="pill-mini active" data-pose="running-right">walk →</button>
            <button class="pill-mini" data-pose="running-left">← walk</button>
            <button class="pill-mini" data-pose="waving">wave</button>
            <button class="pill-mini" data-pose="jumping">jump</button>
            <button class="pill-mini" data-pose="running">work</button>
            <button class="pill-mini" data-pose="failed">blocked</button>
          </div>
          <button class="pill-mini gold hood-poof-btn" id="btn-hood-poof-preview">✦ Prévia do efeito</button>

          <label class="hood-field">
            <span>Single-Phrase Purpose (shown below name)</span>
            <input type="text" id="hood-purpose-input" maxlength="140" placeholder="Why does this terminal exist?" />
          </label>

          <div class="hood-save-row">
            <button class="pill-mini green" id="btn-hood-save">Save &amp; Apply Live</button>
            <span class="hood-save-status" id="hood-save-status"></span>
          </div>
        </div>

        <!-- Right: Pet Maker Tabs & 24h System of Work -->
        <div class="hood-picker-col">
          <div class="hood-tabs">
            <button class="hood-tab active" data-tab="pets">Pet Maker (33×19)</button>
            <button class="hood-tab" data-tab="sow">24h System of Work &amp; Poof</button>
          </div>

          <div class="hood-pane" id="hood-pane-pets">
            <div class="hood-section-lbl">Special Presences</div>
            <div class="hood-specials" id="hood-specials"></div>

            <div class="hood-section-lbl">Ink Palette (19 @automagik/pets inks)</div>
            <div class="hood-inks" id="hood-inks"></div>

            <div class="hood-section-lbl">Characters (33 @automagik/pets forms)</div>
            <div class="hood-chars" id="hood-chars"></div>
          </div>

          <div class="hood-pane" id="hood-pane-sow" hidden>
            <div class="sow-meta-grid" id="hood-sow-meta"></div>
            <div class="sow-close-box">
              <div class="hood-section-lbl">Receipt-Gated Runtime Closure (System of Work)</div>
              <p class="prose-sm">
                O relógio não encerra sessões. O efeito exige aceite, recibo único e encerramento confirmado dentro do prazo explícito da tarefa.
              </p>
              <div class="sow-form-row">
                <label class="hood-field">
                  <span>Decision</span>
                  <select id="sow-decision">
                    <option value="aceite">aceite</option>
                    <option value="cancelamento">cancelamento</option>
                    <option value="abandono">abandono</option>
                  </select>
                </label>
                <label class="hood-field">
                  <span>Next Action / Successor</span>
                  <input type="text" id="sow-next" placeholder="e.g. hand off to Alex learner" />
                </label>
              </div>
              <label class="hood-field">
                <span>Sanitized Evidence (required — missing marks BLOCKED)</span>
                <textarea id="sow-evidence" rows="2" placeholder="What was proven / delivered?"></textarea>
              </label>
              <label class="sow-check">
                <input type="checkbox" id="sow-confirmed" />
                <span>Confirm runtime closed &amp; ready for Daily pile handoff</span>
              </label>
              <div class="hood-save-row">
                <button class="pill-mini gold" id="btn-sow-close">Registrar encerramento</button>
                <span class="hood-save-status" id="sow-status"></span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  `;

  document.body.appendChild(backdrop);

  // Close handlers
  const close = () => closeHoodModal();
  backdrop.addEventListener("keydown", e => {
    if (e.key === "Escape") { e.preventDefault(); close(); }
    e.stopPropagation();
  });
  backdrop.querySelector("#btn-hood-close").addEventListener("click", close);
  backdrop.addEventListener("click", (e) => { if (e.target === backdrop) close(); });

  // Tabs
  for (const tabBtn of backdrop.querySelectorAll(".hood-tab")) {
    tabBtn.addEventListener("click", () => {
      hoodState.tab = tabBtn.dataset.tab;
      for (const b of backdrop.querySelectorAll(".hood-tab")) b.classList.toggle("active", b === tabBtn);
      backdrop.querySelector("#hood-pane-pets").hidden = hoodState.tab !== "pets";
      backdrop.querySelector("#hood-pane-sow").hidden = hoodState.tab !== "sow";
    });
  }

  // Pose preview buttons
  for (const pBtn of backdrop.querySelectorAll("#hood-poses [data-pose]")) {
    pBtn.addEventListener("click", () => {
      hoodState.pose = pBtn.dataset.pose;
      for (const b of backdrop.querySelectorAll("#hood-poses [data-pose]")) b.classList.toggle("active", b === pBtn);
    });
  }

  // Preview Meeseeks Poof (non-destructive)
  backdrop.querySelector("#btn-hood-poof-preview").addEventListener("click", () => {
    const stageHost = backdrop.querySelector(".hood-preview-ring");
    triggerMeeseeksPoof(stageHost, { label: "Prévia", preview: true });
  });

  // Render specials, inks, and 33 character cards
  const specWrap = backdrop.querySelector("#hood-specials");
  specWrap.innerHTML = SPECIAL_PETS.map(
    (s) => `<button class="hood-chip" data-special="${escapeHtml(s.id)}"><span class="swatch-dot" style="background:${s.color}"></span>${escapeHtml(s.label)}</button>`,
  ).join("");
  for (const btn of specWrap.querySelectorAll("[data-special]")) {
    btn.addEventListener("click", () => {
      hoodState.pet = btn.dataset.special;
      refreshHoodSelection();
    });
  }

  const inksWrap = backdrop.querySelector("#hood-inks");
  inksWrap.innerHTML = INK_KEYS.map((ink) => {
    const bg = GRADIENTS[ink]
      ? `linear-gradient(135deg,${GRADIENTS[ink].map(([o, v]) => `${v} ${o * 100}%`).join(",")})`
      : INKS[ink][1];
    return `<button class="ink-swatch" data-ink="${escapeHtml(ink)}" title="${escapeHtml(ink)}" style="background:${bg}"></button>`;
  }).join("");
  for (const btn of inksWrap.querySelectorAll("[data-ink]")) {
    btn.addEventListener("click", () => {
      hoodState.ink = btn.dataset.ink;
      hoodState.pet = `${hoodState.shape}-${hoodState.ink}`;
      refreshHoodSelection();
      renderCharThumbs();
    });
  }

  // Save customization
  backdrop.querySelector("#btn-hood-save").addEventListener("click", async () => {
    const statusEl = backdrop.querySelector("#hood-save-status");
    const purpose = backdrop.querySelector("#hood-purpose-input").value.trim();
    const spec = parsePetSpec(hoodState.pet);
    const color =
      spec.kind === "automagik" && INKS[spec.ink]
        ? INKS[spec.ink][1]
        : SPECIAL_PETS.find((s) => s.id === spec.id)?.color || undefined;

    statusEl.textContent = "Saving…";
    try {
      const res = await fetch("/api/matrix/customize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: hoodState.actorId, pet: hoodState.pet, purpose, ...(color ? { color } : {}) }),
      });
      const out = await res.json();
      if (!res.ok || !out.ok) throw new Error(out.error || `HTTP ${res.status}`);
      statusEl.textContent = "✓ Applied live!";
      setTimeout(() => { if (statusEl.textContent === "✓ Applied live!") statusEl.textContent = ""; }, 2200);
    } catch (err) {
      statusEl.textContent = `Error: ${err.message}`;
    }
  });

  // Receipt-gated Meeseeks closure
  backdrop.querySelector("#btn-sow-close").addEventListener("click", async () => {
    const statusEl = backdrop.querySelector("#sow-status");
    const decision = backdrop.querySelector("#sow-decision").value;
    const next_action = backdrop.querySelector("#sow-next").value.trim();
    const evidence = backdrop.querySelector("#sow-evidence").value.trim();
    const confirmed_closed = backdrop.querySelector("#sow-confirmed").checked;

    statusEl.textContent = "Recording receipt…";
    try {
      const res = await fetch("/api/matrix/close-runtime", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actor_id: hoodState.actorId,
          decision,
          evidence,
          next_action,
          confirmed_closed,
        }),
      });
      const out = await res.json();
      if (!out.ok) {
        statusEl.textContent = out.blocked
          ? `Blocked: ${out.blocked_reason}`
          : `Error: ${out.error || res.status}`;
        return;
      }
      statusEl.textContent = out.poof ? "Missão cumprida no prazo" : "Encerramento registrado";
      setTimeout(() => closeHoodModal(), 900);
    } catch (err) {
      statusEl.textContent = `Error: ${err.message}`;
    }
  });

  renderCharThumbs();
  return backdrop;
}

function renderCharThumbs() {
  const backdrop = document.getElementById("hood-modal");
  if (!backdrop) return;
  const wrap = backdrop.querySelector("#hood-chars");
  const ink = hoodState.ink || "aurora";
  wrap.innerHTML = CHAR_KEYS.map((shape) => {
    const layers = getAutomagikLayers(shape, ink);
    const active = hoodState.pet === `${shape}-${ink}` ? "active" : "";
    return `
      <button class="char-tile ${active}" data-shape="${escapeHtml(shape)}" title="${escapeHtml(shape)} (${escapeHtml(ink)})">
        <div class="char-thumb">
          <div class="pet-body-layer">${layers.body}</div>
          <div class="pet-face-layer">${layers.faces.open}</div>
        </div>
        <span>${escapeHtml(shape)}</span>
      </button>
    `;
  }).join("");

  for (const btn of wrap.querySelectorAll("[data-shape]")) {
    btn.addEventListener("click", () => {
      hoodState.shape = btn.dataset.shape;
      hoodState.pet = `${hoodState.shape}-${hoodState.ink}`;
      refreshHoodSelection();
    });
  }
}

function refreshHoodSelection() {
  const backdrop = document.getElementById("hood-modal");
  if (!backdrop) return;
  backdrop.querySelector("#hood-pet-label").textContent = hoodState.pet;
  const slot = backdrop.querySelector("#hood-preview-slot");
  mountPetVisual(slot, { id: hoodState.actorId || "preview", name: "F", kind: hoodState.pet === "human" ? "human" : "agent", pet: hoodState.pet });

  for (const b of backdrop.querySelectorAll("[data-special]")) {
    b.classList.toggle("active", b.dataset.special === hoodState.pet);
  }
  for (const b of backdrop.querySelectorAll("[data-ink]")) {
    b.classList.toggle("active", b.dataset.ink === hoodState.ink);
  }
  for (const b of backdrop.querySelectorAll("[data-shape]")) {
    b.classList.toggle("active", hoodState.pet === `${b.dataset.shape}-${hoodState.ink}`);
  }
}

export function openHoodModal(actor) {
  if (!actor) return;
  const backdrop = ensureHoodModal();
  hoodState.open = true;
  hoodState.actorId = actor.id;
  hoodState.pet = actor.pet || (actor.kind === "human" ? "human" : "antigravity");
  const parsed = parsePetSpec(hoodState.pet);
  if (parsed.kind === "automagik") {
    hoodState.shape = parsed.shape;
    hoodState.ink = parsed.ink;
  }
  hoodState.purpose = actor.purpose || actor.role || "";

  backdrop.querySelector("#hood-title").textContent = `${actor.name} · Presence Hood`;
  backdrop.querySelector("#hood-purpose-input").value = hoodState.purpose;
  backdrop.querySelector("#hood-save-status").textContent = "";
  backdrop.querySelector("#sow-status").textContent = "";
  backdrop.querySelector("#sow-confirmed").checked = false;

  // Populate 24h System of Work telemetry
  const ttl = computeLiveTtl(actor);
  backdrop.querySelector("#hood-sow-meta").innerHTML = `
    <div class="sow-kv"><span>Task ID</span><strong>${escapeHtml(actor.task_id || `task-${actor.id}`)}</strong></div>
    <div class="sow-kv"><span>Progresso</span><strong>${actor.task_progress ? Number(actor.task_progress.percent)+"%" : "Indisponível"}</strong></div>
    <div class="sow-kv"><span>Generation</span><strong>gen ${escapeHtml(actor.generation ?? 1)}</strong></div>
    <div class="sow-kv"><span>24h TTL</span><strong data-ttl="${escapeHtml(ttl.state)}">${escapeHtml(ttl.label)}</strong></div>
    <div class="sow-kv"><span>Phase</span><strong>${escapeHtml(actor.phase || "executar/observar")}</strong></div>
    <div class="sow-kv"><span>Receipt</span><strong>${escapeHtml(actor.receipt || "ready")}</strong></div>
    <div class="sow-kv"><span>Runtime</span><strong>${escapeHtml(actor.hc_id || actor.endpoint || "detached")}</strong></div>
  `;

  renderCharThumbs();
  refreshHoodSelection();
  backdrop.hidden = false;
  backdrop.querySelector("#btn-hood-close").focus({preventScroll:true});

  // Live animation loop for the studio preview!
  if (hoodState.rafId) cancelAnimationFrame(hoodState.rafId);
  const previewRp = { x: 0, y: 0, lastDustAt: 0 };
  const previewHost = backdrop.querySelector(".hood-preview-ring");
  const animatePreview = (now) => {
    if (!hoodState.open) return;
    const isWalk = hoodState.pose === "running-right" || hoodState.pose === "running-left";
    const dx = hoodState.pose === "running-right" ? 12 : hoodState.pose === "running-left" ? -12 : 0;
    const fakeActor = {
      id: hoodState.actorId,
      kind: hoodState.pet === "human" ? "human" : "agent",
      pet: hoodState.pet,
      pose: hoodState.pose,
      receipt: hoodState.pose === "failed" ? "blocked" : "ready",
    };
    stepPetVisual(previewHost, fakeActor, previewRp, now, dx, 0, isWalk ? 12 : 0, null);
    hoodState.rafId = requestAnimationFrame(animatePreview);
  };
  hoodState.rafId = requestAnimationFrame(animatePreview);
}

export function closeHoodModal() {
  hoodState.open = false;
  if (hoodState.rafId) cancelAnimationFrame(hoodState.rafId);
  hoodState.rafId = null;
  const backdrop = document.getElementById("hood-modal");
  if (backdrop) backdrop.hidden = true;
}

function escapeHtml(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

// A single screen-space sheet stays readable at any camera zoom.
let inspected = null;
const sheet = document.createElement("aside");
sheet.id = "character-sheet";
sheet.setAttribute("aria-label","Detalhes e ações");
sheet.hidden = true;
sheet.innerHTML = `
  <header><span class="pet-slot" aria-hidden="true"></span><div><strong></strong><small></small></div></header>
  <p></p><dl></dl>
  <footer>
    <button data-action="profile">Meu perfil</button>
    <button data-action="gear">Under the Hood</button>
    <button data-action="chat">Conversar</button>
    <button data-action="term">Terminal</button>
    <button data-action="meet">Walk &amp; Talk</button>
    <button data-action="id">Automagik ID</button>
  </footer>`;
document.body.append(sheet);

function showCharacterSheet(el) {
  const a = el.character;
  if (!a || !el.isConnected) { hideCharacterSheet(el); return; }
  if (inspected !== el) clearTimeout(dismissTimer);
  inspected = el;
  mountPetVisual(sheet.querySelector(".pet-slot"), a);
  for (const b of sheet.querySelectorAll("button")) {
    const action = b.dataset.action;
    b.hidden = a.kind === "human" ? action !== (el.dataset.self === "true" ? "profile" : "chat") : action === "profile" ||
      (action === "term" && (!a.hc_id || a.hc_id.includes("/")));
  }
  const ttl = computeLiveTtl(a);
  sheet.querySelector("strong").textContent = el.characterName;
  sheet.querySelector("small").textContent = [a.team || a.role, a.hc_id].filter(Boolean).join(" · ");
  const mission = sheet.querySelector("p");
  mission.textContent = a.purpose || a.role || "";
  mission.hidden = !mission.textContent;
  const list = sheet.querySelector("dl");
  list.replaceChildren();
  function stat(label, value) {
    const dt = document.createElement("dt"), dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    list.append(dt,dd);
  }
  if (a.kind !== "human" || a.started_at) {
    stat("Sessão", ttl.state === "closed" ? "Encerrada" : ttl.state === "blocked" ? "Bloqueada" :
      !ttl.known ? "Tempo desconhecido" : ttl.label+" restantes");
    if (a.task_id) {
      const progress = a.task_progress;
      stat("Progresso", progress ? progress.percent+"% · "+progress.done+"/"+progress.total : "Indisponível");
      if (progress) {
        const bar = document.createElement("progress");
        bar.setAttribute("aria-label","Progresso da tarefa");
        bar.max = progress.total;
        bar.value = progress.done;
        list.append(bar);
      }
      if (a.phase) stat("Etapa",a.phase);
      if (Number.isFinite(Date.parse(a.task_deadline_at))) stat("Prazo",new Date(a.task_deadline_at).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"}));
    }

    stat("Canal", !a.hc_id ? "Sem terminal" : a.hc_id.includes("/") ? "Terminal remoto" : "Terminal local");
  }
  if (el.dockName) stat("Acoplada a",el.dockName);
  if (el.activityText) stat("Atividade",el.activityText);
  stat("Automagik ID", a.paired ? "Vinculado" : "Não vinculado");
  sheet.hidden = false;
  const r = el.querySelector(".actor-ring").getBoundingClientRect();
  const right = innerWidth - document.getElementById("conv-popover").offsetWidth - 10;
  const width = sheet.offsetWidth;
  const left = r.right + 8 + width <= right ? r.right+8 : r.left-8-width;
  sheet.style.left = Math.max(10, Math.min(right-width, left))+"px";
  sheet.style.top = Math.max(56,Math.min(innerHeight - sheet.offsetHeight - 12, r.top + r.height/2 - sheet.offsetHeight/2))+"px";
}

function hideCharacterSheet(el) {
  if (inspected === el) { sheet.hidden = true; inspected = null; }
  if (hovered === el) closeOrbit();
}

let dismissTimer;
function scheduleDismiss(el) {
  clearTimeout(dismissTimer);
  dismissTimer = setTimeout(() => {
    if (!sheet.matches(":hover, :focus-within") && !el?.matches(":hover, :focus-within")) hideCharacterSheet(el);
  }, 250);
}

sheet.addEventListener("pointerleave", () => scheduleDismiss(inspected));
sheet.addEventListener("focusout", () => scheduleDismiss(inspected));
sheet.addEventListener("click", e => {
  const button = e.target.closest("button");
  if (!button || !inspected) return;
  const el = inspected;
  hideCharacterSheet(el);
  el.runAction(el.character, button.dataset.action);
});
sheet.addEventListener("keydown", e => {
  if (e.key !== "Escape") return;
  e.preventDefault();
  const el = inspected;
  hideCharacterSheet(el);
  el?.querySelector(".actor-ring").focus();
  closeOrbit();
});

function refreshCharacterSheet(el) {
  if (inspected === el) showCharacterSheet(el);
}

// One screen-space arc keeps controls finger-sized at any world zoom.
const orbit = document.createElement("div");
orbit.id = "ship-orbit";
orbit.hidden = true;
orbit.setAttribute("role","group");
const tools = [
  ["gear","Under the Hood","M12 3l3 1 1 3 3 1 2 4-2 4-3 1-1 3-3 1-3-1-1-3-3-1-2-4 2-4 3-1 1-3z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0"],
  ["id","Automagik ID","M12 3l8 3v6c0 4-5 8-8 9-3-1-8-5-8-9V6z M8 12l3 3 5-6"],
  ["info","Detalhes","M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 11v5 M12 7.5v.3"],
  ["meet","Voar até aqui","M3 11l18-8-8 18-2-8z M11 13L21 3"],
  ["term","Terminal","M4 6l6 6-6 6 M12 18h8"],
  ["chat","Conversar","M20 11a8 8 0 0 1-8 8H9l-5 2 1-6a8 8 0 1 1 15-4 M9 11h.2 M12 11h.2 M15 11h.2"],
  ["profile","Meu perfil","M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0 M4 21a8 7 0 0 1 16 0"],
];
for (const [action,label,path] of tools) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "orb orb-"+action;
  b.dataset.action = action;
  b.setAttribute("aria-label",label);
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+path+'"/></svg>';
  orbit.append(b);
}
document.body.append(orbit);
let hovered, vanish, frame;
function closeOrbit() {
  if (!hovered) return;
  clearTimeout(vanish);
  cancelAnimationFrame(frame);
  hovered.removeAttribute("data-orbit");
  hovered.querySelector(".actor-ring").setAttribute("aria-expanded","false");
  hovered = null;
  orbit.hidden = true;
}
function delayClose() {
  clearTimeout(vanish);
  vanish = setTimeout(()=>{
    if (!orbit.matches(":hover,:focus-within") && !hovered?.matches(":hover,:focus-within")) closeOrbit();
  },280);
}
function locateOrbit() {
  if (!hovered?.isConnected) return closeOrbit();
  const r = hovered.querySelector(".actor-ring").getBoundingClientRect();
  const cx = r.left+r.width/2, cy = r.top+r.height/2;
  const right = innerWidth-document.getElementById("conv-popover").offsetWidth;
  if (cx<0 || cx>right || cy<0 || cy>innerHeight) return closeOrbit();
  const radius = Math.max(88,Math.min(156,r.width*.55+38));
  const buttons = [...orbit.children].filter(b=>!b.hidden);
  const flip = cy-radius<100;
  const x = Math.max(radius+24,Math.min(right-radius-24,cx));
  const y = Math.max(40,Math.min(innerHeight-44,cy));
  orbit.style.transform = "translate("+x+"px,"+y+"px)";
  buttons.forEach((b,i)=>{
    const angle = buttons.length===1 ? Math.PI/2 : Math.PI*i/(buttons.length-1);
    b.style.left = -radius*Math.cos(angle)+"px";
    b.style.top = (flip ? 1 : -1)*radius*.9*Math.sin(angle)+"px";
  });
  frame = requestAnimationFrame(locateOrbit);
}
function showOrbit(el) {
  clearTimeout(vanish);
  if (hovered === el) return;
  closeOrbit();
  if (inspected) hideCharacterSheet(inspected);
  hovered = el;
  const a = el.character;
  const self = el.dataset.self === "true";
  for (const button of orbit.children) {
    const op = button.dataset.action;
    button.hidden = a.kind === "human" ? !(op==="info" || (self && op==="profile") || (!self && op==="chat")) :
      op==="profile" || (op==="term" && (!a.hc_id || a.hc_id.includes("/")));
  }
  el.setAttribute("data-orbit","");
  el.querySelector(".actor-ring").setAttribute("aria-expanded","true");
  orbit.setAttribute("aria-label","Ações de "+el.characterName);
  orbit.hidden = false;
  locateOrbit();
}
function inspect(el) {
  closeOrbit();
  showCharacterSheet(el);
  sheet.querySelector("button:not([hidden])")?.focus({preventScroll:true});
}
orbit.addEventListener("pointerenter",()=>clearTimeout(vanish));
orbit.addEventListener("pointerleave",delayClose);
orbit.addEventListener("focusout",delayClose);
orbit.addEventListener("click",event=>{
  const op = event.target.closest("button")?.dataset.action;
  const el = hovered;
  if (!el || !op) return;
  closeOrbit();
  if (op==="info") inspect(el);
  else el.runAction(el.character,op);
});
orbit.addEventListener("keydown",event=>{
  if (!["ArrowRight","ArrowLeft","ArrowDown","ArrowUp","Escape"].includes(event.key)) return;
  event.preventDefault();
  if (event.key==="Escape") {
    hovered?.querySelector(".actor-ring").focus({preventScroll:true});
    closeOrbit();
    return;
  }
  const buttons = [...orbit.querySelectorAll("button:not([hidden])")];
  const delta = ["ArrowRight","ArrowDown"].includes(event.key) ? 1 : -1;
  buttons[(buttons.indexOf(document.activeElement)+buttons.length+delta)%buttons.length].focus({preventScroll:true});
});
document.addEventListener("pointerdown",e=>{
  if (hovered && !orbit.contains(e.target) && !hovered.contains(e.target)) closeOrbit();
},true);

export function bindCharacterSheet(el, actor, name, runAction) {
  el.character = actor;
  el.characterName = name;
  el.runAction = runAction;
  const ring = el.querySelector(".actor-ring");
  if (ring.hasAttribute("aria-controls")) return;
  ring.setAttribute("aria-controls",orbit.id);
  ring.setAttribute("aria-expanded","false");
  ring.setAttribute("aria-description","Seta para baixo para ações");
  el.querySelector(".ship-caption").addEventListener("click",event=>{
    event.stopPropagation();
    inspect(el);
  });
  ring.addEventListener("pointerenter",e=>{
    if (e.pointerType==="mouse" && !orbit.matches(":focus-within") && !sheet.matches(":focus-within")) showOrbit(el);
  });
  ring.addEventListener("pointerleave",delayClose);
  el.addEventListener("pointerleave",delayClose);
  ring.addEventListener("click",event=>{
    if (event.pointerType==="touch" || event.pointerType==="pen") {
      event.stopPropagation();
      showOrbit(el);
    } else closeOrbit();
  });
  ring.addEventListener("focus",()=>showOrbit(el));
  ring.addEventListener("blur",delayClose);
  ring.addEventListener("keydown",e=>{
    if (e.key==="Escape") {e.preventDefault(); closeOrbit();hideCharacterSheet(el);}
    if (e.key==="ArrowDown") {
      e.preventDefault();
      showOrbit(el);
      orbit.querySelector("button:not([hidden])")?.focus({preventScroll:true});
    }
  });
}
// Expose cleanly for matrix.js!
window.VoidPetStudio = {
  mountPetVisual,
  stepPetVisual,
  refreshCharacterSheet,
  hideCharacterSheet,
  bindCharacterSheet,
  triggerMeeseeksPoof,
  openHoodModal,
  closeHoodModal,
  computeLiveTtl,
};
window.dispatchEvent(new CustomEvent("void-pet-studio-ready"));

/**
 * Void Spatial Matrix Client
 * - Living ambient Unfold dust field + dust-grain composer edge
 * - Canonical deduplicated MMO Avatars with walk choreography
 * - Game-like proximity conversation popover anchored beside conversing avatars
 * - Click-to-expand live `hc attach` GPU xterm.js terminal (survives <50ms HMR!)
 * - Voice dictation & talk mode + @mention routing + Automagik ID RFC 8628 agent pairing
 */

const state = {
  room: "void",
  cam: { x: 0, y: 0, zoom: 1 },
  actors: new Map(),
  activity: new Map(),
  renderPos: new Map(), // smoothed world positions for walking animation
  balloons: new Map(),  // full readable speech balloons per actor (24s TTL, hover-paused)
  messages: [],
  connection: "loading",
  activeConv: null,
  viewer: null,
  operator: null,
  hcTerminals: [],
  pairedAgents: [],
  theme: "night",
  convSlider: false,
  pendingHmrReload: false,
  openTermHcId: null,
  termInstance: null,
  termFit: null,
  termWs: null,
  recognition: null,
  recording: false,
  recStart: 0,
};

const PET_FILES = {
  antigravity: "/pets/antigravity.png",
  alex: "/pets/alex-loop.png",
  claude: "/pets/claude.png",
  codex: "/pets/codex.png",
};

const $ = (id) => document.getElementById(id);

/* -------------------- 1. Living Unfold Ambient Dust Field + Composer Dust Edge -------------------- */

function startDustCanvases() {
  const bg = $("dust");
  const bctx = bg.getContext("2d");
  const edge = $("composer-edge");
  const ectx = edge.getContext("2d");

  const bgGrains = Array.from({ length: 140 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: 0.6 + Math.random() * 1.4,
    vx: (Math.random() - 0.5) * 0.00009,
    vy: (Math.random() - 0.5) * 0.00009,
    phase: Math.random() * Math.PI * 2,
    tint: Math.random() < 0.36 ? "green" : Math.random() < 0.5 ? "gold" : "ink",
  }));

  // 160 living dust grains orbiting softly around the floating bottom-center pill!
  const edgeGrains = Array.from({ length: 170 }, (_, i) => ({
    t: i / 170,
    speed: (0.00035 + Math.random() * 0.00045) * (i % 2 === 0 ? 1 : -1),
    jitter: (Math.random() - 0.5) * 5.2,
    r: 0.7 + Math.random() * 1.25,
    phase: Math.random() * Math.PI * 2,
    gold: Math.random() < 0.65,
  }));

  function resizeEdge() {
    const dpr = window.devicePixelRatio || 1;
    const rect = edge.getBoundingClientRect();
    const w = Math.max(1, Math.floor(rect.width * dpr));
    const h = Math.max(1, Math.floor(rect.height * dpr));
    if (edge.width !== w || edge.height !== h) {
      edge.width = w;
      edge.height = h;
      ectx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
  }

  function resize() {
    const dpr = window.devicePixelRatio || 1;
    bg.width = Math.floor(window.innerWidth * dpr);
    bg.height = Math.floor(window.innerHeight * dpr);
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    resizeEdge();
  }
  resize();
  window.addEventListener("resize", resize);
  if (typeof ResizeObserver !== "undefined") {
    new ResizeObserver(resizeEdge).observe($("chatbar"));
  }

  // Perimeter point along rounded rect/pill (caps corner radius cleanly at 28px for multi-line growth!)
  function pillPoint(t, x, y, w, h) {
    const r = Math.min(28, h / 2, w / 2);
    const topStr = Math.max(0, w - 2 * r);
    const sideStr = Math.max(0, h - 2 * r);
    const qArc = (Math.PI * r) / 2;
    const total = 2 * topStr + 2 * sideStr + 4 * qArc;
    let d = (((t % 1) + 1) % 1) * total;
    // Top edge
    if (d < topStr) return [x + r + d, y, 0, -1];
    d -= topStr;
    // Top-right corner
    if (d < qArc) {
      const a = -Math.PI / 2 + (d / qArc) * (Math.PI / 2);
      return [x + w - r + Math.cos(a) * r, y + r + Math.sin(a) * r, Math.cos(a), Math.sin(a)];
    }
    d -= qArc;
    // Right edge
    if (d < sideStr) return [x + w, y + r + d, 1, 0];
    d -= sideStr;
    // Bottom-right corner
    if (d < qArc) {
      const a = (d / qArc) * (Math.PI / 2);
      return [x + w - r + Math.cos(a) * r, y + h - r + Math.sin(a) * r, Math.cos(a), Math.sin(a)];
    }
    d -= qArc;
    // Bottom edge
    if (d < topStr) return [x + w - r - d, y + h, 0, 1];
    d -= topStr;
    // Bottom-left corner
    if (d < qArc) {
      const a = Math.PI / 2 + (d / qArc) * (Math.PI / 2);
      return [x + r + Math.cos(a) * r, y + h - r + Math.sin(a) * r, Math.cos(a), Math.sin(a)];
    }
    d -= qArc;
    // Left edge
    if (d < sideStr) return [x, y + h - r - d, -1, 0];
    d -= sideStr;
    // Top-left corner
    const a = Math.PI + (d / qArc) * (Math.PI / 2);
    return [x + r + Math.cos(a) * r, y + r + Math.sin(a) * r, Math.cos(a), Math.sin(a)];
  }

  let tick = 0;
  function frame(now) {
    tick++;
    const isDay = state.theme === "day";
    const goldRgb = isDay ? "110, 82, 42" : "217, 180, 90";
    const greenRgb = isDay ? "45, 118, 86" : "51, 214, 168";
    const inkRgb = isDay ? "42, 29, 18" : "235, 230, 218";

    // Ambient botanical + gold ground grains (More Green, Less Screen)
    bctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (const g of bgGrains) {
      g.x = (g.x + g.vx + 1) % 1;
      g.y = (g.y + g.vy + 1) % 1;
      const a = 0.12 + 0.16 * Math.sin(now * 0.0011 + g.phase);
      const rgb = g.tint === "green" ? greenRgb : g.tint === "gold" ? goldRgb : inkRgb;
      bctx.fillStyle = `rgba(${rgb}, ${a.toFixed(3)})`;
      bctx.beginPath();
      bctx.arc(g.x * window.innerWidth, g.y * window.innerHeight, g.r, 0, Math.PI * 2);
      bctx.fill();
    }

    // Living dust border around the composer pill (tracks dynamic multi-line height!)
    resizeEdge();
    const rect = edge.getBoundingClientRect();
    const ew = rect.width;
    const eh = rect.height;
    ectx.clearRect(0, 0, ew, eh);
    const pad = 44;
    const engaged = $("composer-dock").hasAttribute("data-engaged") || state.recording;
    const spread = engaged ? 0.65 : 1.35;

    for (const g of edgeGrains) {
      g.t += g.speed * (engaged ? 1.5 : 1.0);
      const [px, py, nx, ny] = pillPoint(g.t, pad, pad, ew - pad * 2, eh - pad * 2);
      const drift = Math.sin(now * 0.0022 + g.phase) * 2.2 * spread + g.jitter * spread;
      const alpha = (engaged ? 0.42 : 0.28) + 0.24 * Math.sin(now * 0.003 + g.phase);
      ectx.fillStyle = `rgba(${g.gold ? goldRgb : inkRgb}, ${Math.max(0.06, alpha).toFixed(3)})`;
      ectx.beginPath();
      ectx.arc(px + nx * drift, py + ny * drift, g.r, 0, Math.PI * 2);
      ectx.fill();
    }

    // Smoothly step avatar walking + Codex v2 spritesheet frames!
    stepAvatars(now, tick);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

/* -------------------- 2. Spatial Pan, Zoom & Card Drag -------------------- */

function applyCamera() {
  const stage = $("stage");
  if (document.body.classList.contains("mode-25d")) {
    stage.style.transform = `rotateX(var(--void-tilt-x, 26deg)) rotateY(var(--void-tilt-y, 0deg)) translate3d(${state.cam.x}px, ${state.cam.y}px, 0px) scale(${state.cam.zoom})`;
  } else {
    stage.style.transform = `translate(${state.cam.x}px, ${state.cam.y}px) scale(${state.cam.zoom})`;
  }
}
window.VoidApplyCamera = applyCamera;

function initPanZoomAndDrag() {
  const vp = $("viewport");
  let draggingCam = false;
  let dragCardEl = null;
  let startX = 0, startY = 0, origX = 0, origY = 0, moved = false;

  vp.addEventListener("pointerdown", (e) => {
    const handle = e.target.closest(".drag-handle");
    if (handle) {
      const targetId = handle.dataset.drag;
      dragCardEl = $(targetId);
      if (dragCardEl && !dragCardEl.classList.contains("maximized")) {
        startX = e.clientX;
        startY = e.clientY;
        origX = parseFloat(dragCardEl.style.left || "0");
        origY = parseFloat(dragCardEl.style.top || "0");
        e.preventDefault();
      }
      return;
    }
    if (e.target.closest(".card, .conv-popover, .actor")) return;
    draggingCam = true;
    moved = false;
    startX = e.clientX;
    startY = e.clientY;
    origX = state.cam.x;
    origY = state.cam.y;
    vp.classList.add("panning");
  });

  window.addEventListener("pointermove", (e) => {
    if (dragCardEl) {
      const dx = (e.clientX - startX) / state.cam.zoom;
      const dy = (e.clientY - startY) / state.cam.zoom;
      dragCardEl.style.left = `${Math.round(origX + dx)}px`;
      dragCardEl.style.top = `${Math.round(origY + dy)}px`;
      return;
    }
    if (!draggingCam) return;
    const dx = e.clientX - startX;
    const dy = e.clientY - startY;
    if (Math.hypot(dx, dy) > 4) moved = true;
    state.cam.x = origX + dx;
    state.cam.y = origY + dy;
    applyCamera();
  });

  window.addEventListener("pointerup", (e) => {
    if (dragCardEl) { dragCardEl = null; return; }
    if (!draggingCam) return;
    draggingCam = false;
    vp.classList.remove("panning");
    // Pure click on empty Matrix walks the viewer to that spot!
    if (!moved && !e.target.closest(".card, .conv-popover, .actor, .topbar, .say, .modal-card")) {
      const wx = Math.round((e.clientX - window.innerWidth / 2 - state.cam.x) / state.cam.zoom);
      const wy = Math.round((e.clientY - window.innerHeight / 2 - state.cam.y) / state.cam.zoom);
      walkViewerTo(wx, wy);
    }
  });

  vp.addEventListener("wheel", (e) => {
    if (e.target.closest(".conv-feed, .term-mount")) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.925;
    state.cam.zoom = Math.max(0.45, Math.min(2.0, state.cam.zoom * factor));
    applyCamera();
  }, { passive: false });
}

function viewerId() { return state.viewer?.id || "owner"; }
function viewerKey() { return (state.viewer?.authenticated ? "id:" : "") + viewerId(); }

function paintPortrait() {
  if (!state.viewer || !state.operator) return;
  const profile = state.operator === "assisted" ? {name:"Desktop Assistant",pet:"kitty-aurora"} : {name:state.viewer.name,pet:"human"};
  window.VoidPetStudio?.mountPetVisual($("author-pet"),profile);
}

function setOperator(mode) {
  state.operator = mode;
  const bar = $("authorship");
  const account = state.viewer;
  const accountLabel = account.name + (account.authenticated ? " · Automagik ID" : " · local");
  const assisted = mode === "assisted";
  const name = assisted ? "Desktop Assistant" : mode ? account.name : "Quem escreve?";
  $("author-label").textContent = name;
  $("author-account").textContent = assisted ? "Assisted via "+account.name : !mode ? "Nesta aba" :
    account.authenticated ? "Automagik ID" : "Conta local";
  $("profile-name").textContent = mode ? name : "Autoria a escolher";
  $("profile-source").textContent = assisted ? "Autoria declarada via "+accountLabel+". Sem identidade própria vinculada." : "Conta de envio · "+accountLabel;
  $("pair-account").textContent = $("profile-source").textContent + " Trocar autoria não altera o Automagik ID.";
  $("switch-author").textContent = mode ? "Usar "+(assisted ? account.name : "Desktop Assistant · assisted")+" nesta aba" : "Escolher autoria no cartão";
  bar.dataset.mode = mode || "";
  for (const b of bar.querySelectorAll("[data-author]")) {
    const label = b.dataset.author === "self" ? accountLabel : "Desktop Assistant · assisted";
    b.textContent = mode ? "⇄ "+(assisted ? account.name : "Desktop Assistant") : label;
    b.disabled = false;
    b.setAttribute("aria-pressed", String(b.dataset.author === mode));
    b.hidden = b.dataset.author === mode;
    b.setAttribute("aria-label","Usar "+label+" nesta aba");
  }
  paintPortrait();
}

function loadViewer(viewer) {
  if (!viewer) return;
  if (state.viewer && (state.viewer.id !== viewer.id || state.viewer.authenticated !== viewer.authenticated)) {
    state.accountChanged = true;
    $("composer-dock").querySelector(".send-notice").textContent = "A conta mudou. Guarde o rascunho e recarregue.";
    return;
  }
  if (state.viewer) return;
  state.viewer = viewer;
  let mode;
  try { mode = sessionStorage.getItem("matrix.operator:"+viewerKey()); } catch {}
  setOperator(["self","assisted"].includes(mode) ? mode : null);
  restoreSafeBuffer();
  window.dispatchEvent(new Event("matrix-viewer-ready"));
}

function walkViewerTo(x, y) {
  if (!state.viewer || state.accountChanged) return;
  const f = state.actors.get(viewerId());
  if (f) {
    f.target_x = x;
    f.target_y = y;
    f.status = "walking…";
  }
  // If the viewer walks away (>170px) from his current DM partner, smoothly step back into open room mode!
  const pid = getConversationPartnerId();
  const partner = pid ? state.actors.get(pid) : null;
  if (partner && Math.hypot(x - (partner.target_x ?? partner.x), y - (partner.target_y ?? partner.y)) > 170) {
    unfocusConversation();
  }
  fetch("/api/matrix/walk", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ id: viewerId(), x, y }),
  }).catch(() => {});
}

function draftKey() {
  return "void_matrix_draft_v1" + (viewerKey() === "owner" ? "" : ":"+viewerKey());
}

function saveSafeBuffer() {
  if (!state.viewer) return;
  try {
    const inp = $("composer-input");
    const payload = {
      text: inp ? inp.value : "",
      selStart: inp ? inp.selectionStart : 0,
      selEnd: inp ? inp.selectionEnd : 0,
      focused: inp ? document.activeElement === inp : false,
      convSlider: state.convSlider,
      activeConv: state.activeConv,
      room: state.room,
      ts: Date.now(),
    };
    sessionStorage.setItem(draftKey(), JSON.stringify(payload));
    // Only the last location, never the operator or text, is shared with a new tab.
    localStorage.setItem(draftKey(), JSON.stringify({...payload, text:"", focused:false}));
  } catch {}
}

function restoreSafeBuffer() {
  try {
    const raw = sessionStorage.getItem(draftKey()) || localStorage.getItem(draftKey());
    if (!raw) return;
    const d = JSON.parse(raw);
    if (d.room) {
      state.room = d.room;
      for (const btn of document.querySelectorAll(".room-pill")) {
        btn.classList.toggle("active", btn.dataset.room === state.room);
      }
    }
    if (d.activeConv && [d.activeConv.a,d.activeConv.b].includes(viewerId())) state.activeConv = d.activeConv;
    if (d.convSlider && state.activeConv) {
      $("conv-popover").hidden = false;
      setConvSlider(true);
    }
    const inp = $("composer-input");
    if (inp && typeof d.text === "string" && d.text.length > 0) {
      inp.value = d.text;
      inp.dispatchEvent(new Event("input"));
      if (d.focused) {
        inp.focus();
        try { inp.setSelectionRange(d.selStart ?? d.text.length, d.selEnd ?? d.text.length); } catch {}
      }
    }
  } catch {}
}

// Preserve the active HMR buffer and keep other conversations' drafts in this tab.
function changeDestination(room, conversation, mode = state.operator) {
  const input = $("composer-input");
  const key = (r, c, author) => "matrix.draft:" + JSON.stringify([r, c?.thread || null, viewerKey(),author]);
  const before = key(state.room, state.activeConv,state.operator);
  const after = key(room, conversation,mode);
  if (before === after) return true;
  const notice = $("composer-dock").querySelector(".send-notice");
  if (input.readOnly || state.recording) {
    if (state.recording) notice.textContent = "Termine a gravação antes de trocar de conversa.";
    return false;
  }
  try {
    if (input.value) sessionStorage.setItem(before, input.value);
    else sessionStorage.removeItem(before);
    // Unassigned drafts from before the first choice can be claimed only once.
    const unassigned = key(room,conversation,null);
    const legacy = "matrix.draft:" + JSON.stringify([room,conversation?.thread || null]);
    const prior = viewerKey() === "owner" ? sessionStorage.getItem(legacy) : null;
    const restored = sessionStorage.getItem(after) ?? sessionStorage.getItem(unassigned) ?? prior ?? "";
    if (prior !== null) sessionStorage.removeItem(legacy);
    sessionStorage.removeItem(unassigned);
    sessionStorage.removeItem(after);
    input.value = restored;
  } catch {
    notice.textContent = "Não foi possível guardar o rascunho nesta aba.";
    return false;
  }
  state.room = room;
  state.activeConv = conversation;
  if (mode !== state.operator) setOperator(mode);
  notice.textContent = "";
  input.dispatchEvent(new Event("input"));
  $("mention-popup").hidden = true;
  return true;
}

function directConversation(id) {
  return {a:viewerId(), b:id, thread:"dm:" + [viewerId(), id].sort().join(":")};
}

function openRightSlider(actorId) {
  const target = state.actors.get(actorId);
  if (!state.viewer || !target || actorId === viewerId() || !changeDestination(state.room, directConversation(actorId))) return;
  if (state.openTermHcId) closeHcTerminal();
  state.convSlider = true;
  syncActorsDom();
  const input = $("composer-input");
  input.focus({preventScroll:true});
  saveSafeBuffer();
}

function closeRightSlider() {
  state.convSlider = false;
  $("conv-popover").hidden = true;
  document.body.classList.remove("slider-open");
  saveSafeBuffer();
  updateTargetChip();
}

function setConvSlider(open) {
  if (open && state.activeConv) {
    state.convSlider = true;
    $("conv-popover").hidden = false;
    document.body.classList.add("slider-open");
  } else {
    state.convSlider = false;
    $("conv-popover").hidden = true;
    document.body.classList.remove("slider-open");
  }
  saveSafeBuffer();
}

function unfocusConversation() {
  if (!changeDestination(state.room, null)) return;
  closeRightSlider();
  syncActorsDom();
  fetch("/api/matrix/unfocus", { method: "POST" }).catch(() => {});
}

function roomLabel() {
  return Array.from(document.querySelectorAll(".room-pill"))
    .find(btn => btn.dataset.room === state.room)?.textContent.trim() || "#" + state.room;
}

function presenceLabel(actor) {
  return actor.harness === "herdr-daily" ? actor.name + " · Daily" : actor.name;
}

function remoteSeat(actor) {
  return Boolean(actor?.hc_id?.includes("/"));
}

const activityLabels = {
  working:"Trabalhando", idle:"Livre", done:"Livre", blocked:"Precisa de você",
  error:"Erro", unknown:"Sem sinal",
};
function activityOf(actor) {
  const seat = state.activity.get(actor.id);
  return seat && seat.hc_id === actor.hc_id && actor.receipt !== "closed" ? seat.activity : "unknown";
}

function paintActivity(el, actor) {
  const value = activityOf(actor);
  const badge = el.querySelector(".activity");
  badge.hidden = actor.kind === "human" || !actor.hc_id;
  if (el.dataset.activity !== value) {
    el.dataset.activity = value;
    badge.textContent = activityLabels[value];
  }
  el.querySelector(".actor-ring").setAttribute("aria-label",presenceLabel(actor) +
    (badge.hidden ? "" : " · "+activityLabels[value]));
}

let activityExpiry;
function applyActivity(seats) {
  clearTimeout(activityExpiry);
  state.activity = new Map(seats.map(s => [s.id,s]));
  for (const el of $("actors-layer").children) {
    const actor = state.actors.get(el.dataset.actorId);
    if (actor) paintActivity(el,actor);
  }
  updateConversationPopover();
  if (seats.length) activityExpiry = setTimeout(()=>applyActivity([]),8000);
}

function updateTargetChip() {
  const chip = $("target-chip");
  const pid = getConversationPartnerId();
  const partner = pid ? state.actors.get(pid) : null;

  if (partner) {
    chip.textContent = `@${partner.id} ×`;
    chip.classList.add("dm");
    chip.title = `DM · ${roomLabel()} · ${presenceLabel(partner)}`;
    $("composer-input").placeholder = remoteSeat(partner)
      ? "Somente no Matrix"
      : innerWidth <= 1120 ? "Mensagem…" : `Mensagem para ${presenceLabel(partner)}…`;
  } else {
    chip.textContent = roomLabel();
    chip.title = "Room · " + roomLabel();
    chip.classList.remove("dm");
    $("composer-input").placeholder = `Escreva em ${roomLabel()} ou mencione um agente…`;
  }
}

function updateRoomStream() {
  // No permanent bottom-left chat clutter — room messages live as clean avatar speech balloons!
}

/* -------------------- 3. Canonical MMO Avatars + Walk Physics + Proximity Conversation -------------------- */

function syncActorsDom() {
  const layer = $("actors-layer");
  const activePartner = getConversationPartnerId();

  // Remove stale DOM nodes
  for (const el of Array.from(layer.children)) {
    if (!state.actors.has(el.dataset.actorId)) el.remove();
  }

  for (const actor of state.actors.values()) {
    let el = layer.querySelector(`[data-actor-id="${actor.id}"]`);
    if (!el) {
      el = document.createElement("div");
      el.className = "actor";
      el.dataset.actorId = actor.id;
      const isHuman = actor.kind === "human";
      el.innerHTML = `
        <div class="actor-bubble"></div>
        <div class="ring-anchor">
          <div class="orb-wheel">
            ${!isHuman ? `
              <button class="orb orb-chat" data-orb="chat" data-tip="Private Chat">
                <svg viewBox="0 0 24 24"><path d="M21 12a8 8 0 0 1-8 8H5l2-3.5A8 8 0 1 1 21 12z"/></svg>
              </button>
              <button class="orb orb-term gold" data-orb="term" data-tip="Terminal · ${escapeHtml(actor.hc_id || "")}" ${actor.hc_id ? "" : "hidden"}>
                <svg viewBox="0 0 24 24"><polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/></svg>
              </button>
              <button class="orb orb-id" data-orb="id" data-tip="Automagik ID">
                <svg viewBox="0 0 24 24"><circle cx="12" cy="8" r="4"/><path d="M5 20a7 7 0 0 1 14 0"/></svg>
              </button>
              <button class="orb orb-meet" data-orb="meet" data-tip="Walk & Talk">
                <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M16 8v5a3 3 0 0 0 6 0v-1a10 10 0 1 0-4 8"/></svg>
              </button>` : ""}
            <button class="orb orb-gear" data-orb="gear" data-tip="Hood · Pet & 24h TTL">
              <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.08a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51h.08a1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.08a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>
            </button>
          </div>
          <svg class="ttl-ring-svg" viewBox="0 0 88 88" aria-hidden="true">
            <circle class="ttl-track" cx="44" cy="44" r="39"/>
            <circle class="ttl-prog" cx="44" cy="44" r="39"/>
          </svg>
          <svg class="task-halo" viewBox="0 0 100 100" aria-hidden="true" hidden>
            <circle cx="50" cy="50" r="47" pathLength="100"/>
            <circle class="task-arc" cx="50" cy="50" r="47" pathLength="100"/>
          </svg>
          <div class="actor-ring">
            <div class="pet-slot">
              ${isHuman
                ? `<div class="human-avatar">${(actor.name || "F")[0]}</div>`
                : PET_FILES[actor.pet] ? `<div class="pet-sprite" style="background-image:url('${PET_FILES[actor.pet]}')"></div>` : ""}
            </div>
          </div>
          <div class="activity" hidden></div>
          <div class="ttl-pill" hidden></div>
        </div>
      `;
      el.addEventListener("click", (ev) => {
        const orb = ev.target.closest("[data-orb]");
        if (orb) {
          ev.stopPropagation();
          const kind = orb.dataset.orb;
          if (kind === "chat") openRightSlider(actor.id);
          else if (kind === "gear") window.VoidPetStudio?.openHoodModal(state.actors.get(actor.id));
          else if (kind === "term") {
            const current = state.actors.get(actor.id);
            if (current?.hc_id && !remoteSeat(current)) openHcTerminal(current.hc_id, current.name);
          }
          else if (kind === "id") $("btn-pair").click();
          else if (kind === "meet") onActorClicked(actor.id);
          return;
        }
        if (ev.target.closest(".ttl-pill")) {
          ev.stopPropagation();
          window.VoidPetStudio?.openHoodModal(state.actors.get(actor.id));
          return;
        }
        if (ev.target.closest(".actor-bubble")) {
          ev.stopPropagation();
          if (actor.id !== viewerId()) openRightSlider(actor.id);
          return;
        }
        ev.stopPropagation();
        if (actor.kind === "human") window.VoidPetStudio?.openHoodModal(state.actors.get(actor.id));
        else openRightSlider(actor.id);
      });
      layer.appendChild(el);
    }

    if (!state.renderPos.has(actor.id)) {
      state.renderPos.set(actor.id, { x: actor.x || 0, y: actor.y || 0, prevX: actor.x || 0, prevY: actor.y || 0, frame: 0 });
    }

    el.classList.toggle("active-partner", actor.id === activePartner);
    const term = el.querySelector(".orb-term");
    if (term) {
      term.hidden = remoteSeat(actor) || !actor.hc_id;
      if (actor.hc_id) term.dataset.tip = `Terminal · ${actor.hc_id}`;
    }
    window.VoidPetStudio?.bindCharacterSheet(el, actor, presenceLabel(actor));
    paintActivity(el, actor);

    // Mount unified @automagik/pets / Old Owl / Codex v2 pet visual & update honest 24h TTL ring
    window.VoidPetStudio?.mountPetVisual(el.querySelector(".pet-slot"), actor);
    window.VoidPetStudio?.updateActorTtlDom(el, actor);

    const bubble = el.querySelector(".actor-bubble");
    const bData = state.balloons.get(actor.id);
    const speechText = bData?.text || actor.speech;
    const speechAt = bData?.ts || actor.speech_at || 0;
    const freshSpeech = speechText && (Date.now() - speechAt < 24000);
    if (freshSpeech && !state.convSlider) {
      const clipped = speechText.length > 360 ? speechText.slice(0, 357) + "…" : speechText;
      bubble.innerHTML = `${escapeHtml(clipped)}${actor.kind === "agent" ? `<span class="bubble-hint">click to open full chat →</span>` : ""}`;
      bubble.classList.add("show");
    } else {
      bubble.classList.remove("show");
    }
  }
  updateConversationPopover();
  updateTargetChip();
  updateRoomStream();
}

function stepAvatars(now, tick) {
  const layer = $("actors-layer");
  const viewerPos = state.renderPos.get(viewerId()) || null;
  for (const actor of state.actors.values()) {
    const rp = state.renderPos.get(actor.id);
    if (!rp) continue;
    const prevX = rp.prevX ?? rp.x;
    const prevY = rp.prevY ?? rp.y;
    const tx = actor.target_x ?? actor.x ?? 0;
    const ty = actor.target_y ?? actor.y ?? 0;
    const dx = tx - rp.x;
    const dy = ty - rp.y;
    const dist = Math.hypot(dx, dy);
    if (dist > 0.8) {
      rp.x += dx * 0.11;
      rp.y += dy * 0.11;
    } else {
      rp.x = tx;
      rp.y = ty;
    }
    const vx = rp.x - prevX;
    const vy = rp.y - prevY;
    const speed = Math.hypot(vx, vy);
    rp.prevX = rp.x;
    rp.prevY = rp.y;

    const effDx = dist > 2 ? dx : vx * 6;
    const effDy = dist > 2 ? dy : vy * 6;
    const effDist = Math.max(dist, speed * 5);

    const el = layer.querySelector(`[data-actor-id="${actor.id}"]`);
    if (!el) continue;
    const bob = effDist > 3 ? Math.abs(Math.sin(now * 0.016)) * -4.5 : Math.sin(now * 0.0028 + rp.x * 0.02) * 1.6;
    el.style.left = `${rp.x.toFixed(1)}px`;
    el.style.top = `${(rp.y + bob).toFixed(1)}px`;

    // Drive unified @automagik/pets + Old Owl + Codex v2 directional walk, pose, gaze & footstep dust!
    const gazeTarget = actor.id === viewerId() ? null : viewerPos;
    if (window.VoidPetStudio) {
      window.VoidPetStudio.stepPetVisual(el, actor, rp, now, effDx, effDy, effDist, gazeTarget);
      if (tick % 60 === 0) window.VoidPetStudio.updateActorTtlDom(el, actor, Date.now());
    } else {
      const sprite = el.querySelector(".pet-sprite");
      if (sprite && tick % 8 === 0) {
        rp.frame = (rp.frame + 1) % 6;
        let row = 0;
        if (effDist > 5) row = effDx >= 0 ? 1 : 2;
        else if (actor.pose === "waving" || actor.pose === "working") row = 3;
        const cellW = 58;
        const cellH = 62;
        sprite.style.backgroundSize = "800% 900%";
        sprite.style.backgroundPosition = `-${rp.frame * cellW}px -${row * cellH}px`;
      }
    }
  }

  // Update subtle spatial dashed link between owner and active conversation partner
  const partnerId = getConversationPartnerId();
  const fPos = state.renderPos.get(viewerId());
  const pPos = partnerId ? state.renderPos.get(partnerId) : null;
  const line = $("conv-line");
  if (fPos && pPos && state.activeConv) {
    line.removeAttribute("hidden");
    line.setAttribute("x1", String(fPos.x + 2000));
    line.setAttribute("y1", String(fPos.y + 2000));
    line.setAttribute("x2", String(pPos.x + 2000));
    line.setAttribute("y2", String(pPos.y + 2000));
  } else {
    line.setAttribute("hidden", "");
  }
}

function getConversationPartnerId() {
  if (!state.activeConv) return null;
  return state.activeConv.a === viewerId() ? state.activeConv.b : state.activeConv.a;
}

function onActorClicked(actorId) {
  if (actorId === viewerId()) return;
  const target = state.actors.get(actorId);
  if (!target) return;

  // Walk the viewer right next to this agent (140px clean stand-off so nameplates never overlap!)
  // The Walk & Talk orb still approaches the agent without opening the sidebar.
  const tx = Math.round((target.target_x ?? target.x) - 140);
  const ty = Math.round((target.target_y ?? target.y) + 8);
  walkViewerTo(tx, ty);

  if (!changeDestination(state.room, directConversation(actorId))) return;
  saveSafeBuffer();
  syncActorsDom();

  const inp = $("composer-input");
  inp.focus();
}

const deliveryLabels = {
  pending: "Enviando ao terminal…",
  delivered: "Entregue ao terminal · aguardando resposta",
  replied: "Respondida nesta conversa",
  failed: "Falha na entrega ao terminal",
  timeout: "Sem resposta até agora",
};

function rememberMessage(message) {
  // HTTP acknowledgement and SSE may arrive in either order.
  if (!state.messages.some(m => m.id === message.id)) {
    state.messages.push(message);
    if (state.messages.length > 400) state.messages.shift();
  }
}

function updateConversationPopover() {
  const pop = $("conv-popover");
  const partnerId = getConversationPartnerId();
  const partner = partnerId ? state.actors.get(partnerId) : null;
  if (!partner || !state.convSlider) {
    pop.hidden = true;
    document.body.classList.remove("slider-open");
    return;
  }
  pop.hidden = false;
  document.body.classList.add("slider-open");

  const activity = activityOf(partner);
  const title = presenceLabel(partner) + (partner.hc_id ? " · "+activityLabels[activity] : "");
  if ($("conv-title").textContent !== title) $("conv-title").textContent = title;
  $("conv-title").dataset.activity = activity;
  $("conv-dot").style.background = partner.color || "var(--gold)";
  const remote = remoteSeat(partner);
  const seat = !partner.hc_id ? "Sem terminal" : remote ? "Terminal remoto" : "Terminal local · "+partner.hc_id;
  $("conv-id").textContent = [roomLabel(), seat].join(" · ");
  const expBtn = $("btn-expand-term");
  expBtn.hidden = remote || !partner.hc_id;
  expBtn.title = expBtn.hidden ? "" : `Open live hc terminal (${partner.hc_id})`;
  let notice = $("remote-seat-info");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "remote-seat-info";
    $("conv-feed").before(notice);
  }
  notice.hidden = !!partner.hc_id && !remote;
  notice.textContent = remote
    ? "Leitura manual no Matrix. Sem envio automático ao terminal remoto."
    : "As mensagens ficam no Matrix. Sem entrega automática a este terminal.";

  const thread = state.activeConv.thread;
  const msgs = state.messages.filter(m => m.room === state.room && m.thread === thread).slice(-50);
  const feed = $("conv-feed");
  feed.setAttribute("role", "log");
  feed.setAttribute("aria-label", "Conversation");
  const key = JSON.stringify([state.room, thread, state.connection, remote, msgs.map(m => [m.id, m.delivery, m.delivered_at])]);
  if (feed.dataset.view === key) return;
  feed.dataset.view = key;
  feed.replaceChildren();
  for (const m of msgs) {
    const div = document.createElement("div");
    div.className = m.sender_id === viewerId() ? "msg-you" : "msg-it";
    const meta = document.createElement("div");
    meta.className = "msg-meta";
    const author = m.assisted_by ? m.assisted_by+" · assistida via "+m.sender_name : m.sender_name;
    meta.textContent = [author, m.account_source === "local" ? "local" : m.account_source === "automagik" ? "Automagik ID" : "", m.time].filter(Boolean).join(" · ");
    div.append(meta, m.text);
    if (deliveryLabels[m.delivery]) {
      const receipt = document.createElement("div");
      receipt.className = "msg-receipt";
      receipt.dataset.delivery = m.delivery;
      receipt.textContent = remote && m.delivery === "failed" && m.target_agent === partner.id
        ? "Salva no Matrix · sem entrega automática"
        : (m.delivery === "timeout" && m.delivered_at ? "Entregue · " : "") + deliveryLabels[m.delivery];
      div.append(receipt);
    }
    feed.appendChild(div);
  }
  if (state.connection !== "live" || !msgs.length) {
    const hint = document.createElement("div");
    hint.className = "chat-hint";
    hint.textContent = state.connection === "loading" ? "Loading messages…"
      : state.connection === "offline" ? "Connection lost · reconnecting…"
      : `No recent messages with ${presenceLabel(partner)} in ${roomLabel()}.`;
    feed.append(hint);
  }
  feed.scrollTop = feed.scrollHeight;
}

/* -------------------- 4. Expandable Live `hc attach` Terminal (xterm.js + WebSocket PTY) -------------------- */

function openHcTerminal(hcId, label) {
  const sheet = $("term-sheet");
  sheet.hidden = false;
  const contact = Array.from(state.actors.values()).find(a => a.kind === "agent" && a.hc_id === hcId);
  const chatButton = $("term-chat");
  chatButton.hidden = !contact;
  chatButton.onclick = contact ? () => openRightSlider(contact.id) : null;
  $("term-title").textContent = `${label || hcId} · ${hcId}`;
  $("term-meta").textContent = "hc attach · live harness (HMR-safe)";

  if (state.openTermHcId === hcId && state.termWs && state.termWs.readyState === WebSocket.OPEN) {
    state.termInstance?.focus();
    return;
  }
  closeHcTerminal(false);
  state.openTermHcId = hcId;

  const mount = $("term-mount");
  mount.innerHTML = "";

  const term = new window.Terminal({
    fontFamily: '"JetBrainsMono Nerd Font", "IBM Plex Mono", monospace',
    fontSize: 13.5,
    lineHeight: 1.25,
    cursorBlink: true,
    theme: {
      background: "#0b0d12",
      foreground: "#ebe6da",
      cursor: "#d9b45a",
      selectionBackground: "rgba(217, 180, 90, 0.28)",
    },
  });
  const fitAddon = new window.FitAddon.FitAddon();
  term.loadAddon(fitAddon);
  term.open(mount);
  fitAddon.fit();

  const proto = location.protocol === "https:" ? "wss:" : "ws:";
  const wsUrl = `${proto}//${location.host}/ws/hc/${encodeURIComponent(hcId)}?cols=${term.cols}&rows=${term.rows}`;
  const ws = new WebSocket(wsUrl);
  ws.binaryType = "arraybuffer";

  ws.onmessage = (ev) => {
    if (typeof ev.data === "string") term.write(ev.data);
    else term.write(new Uint8Array(ev.data));
  };
  term.onData((data) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(data);
  });
  // A layout change during the handshake must reach the PTY even if onResize already fired.
  function syncSize() {
    if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({type:"resize", cols:term.cols, rows:term.rows}));
  }
  ws.onopen = syncSize;
  term.onResize(syncSize);

  state.termInstance = term;
  state.termFit = fitAddon;
  state.termWs = ws;
  term.focus();
}

function closeHcTerminal(hide = true) {
  try { state.termWs?.close(); } catch {}
  try { state.termInstance?.dispose(); } catch {}
  state.termWs = null;
  state.termInstance = null;
  state.termFit = null;
  state.openTermHcId = null;
  if (hide) {
    $("term-sheet").hidden = true;
    $("term-sheet").classList.remove("maximized");
  }
}

/* -------------------- 5. Unfold Bottom-Center Dust Composer + Voice + @Mentions -------------------- */

function initComposer() {
  const dock = $("composer-dock");
  const input = $("composer-input");
  const mentionPop = $("mention-popup");

  function syncComposerState() {
    const empty = input.value.trim().length === 0;
    if (empty) dock.setAttribute("data-empty", "");
    else dock.removeAttribute("data-empty");
    input.style.height = "44px";
    input.style.height = `${Math.min(220, input.scrollHeight)}px`;

    // Show @mention picker when typing @...
    const match = input.value.match(/(?:^|\s)@([a-zA-Z0-9_-]*)$/);
    if (match) {
      const q = match[1].toLowerCase();
      const hits = Array.from(state.actors.values())
        .filter((a) => a.id !== viewerId() && (a.id.includes(q) || a.name.toLowerCase().includes(q)));
      if (hits.length) {
        mentionPop.hidden = false;
        mentionPop.innerHTML = hits.map((a, idx) => `
          <button class="mention-item ${idx === 0 ? "sel" : ""}" data-id="${a.id}">
            <span>@${a.id}</span>
            <span class="mono-dim">${a.hc_id || a.kind}</span>
          </button>
        `).join("");
        for (const btn of mentionPop.querySelectorAll(".mention-item")) {
          btn.onclick = () => {
            input.value = input.value.replace(/@[a-zA-Z0-9_-]*$/, `@${btn.dataset.id} `);
            mentionPop.hidden = true;
            syncComposerState();
            input.focus();
          };
        }
      } else {
        mentionPop.hidden = true;
      }
    } else {
      mentionPop.hidden = true;
    }
  }

  input.addEventListener("focus", () => dock.setAttribute("data-engaged", ""));
  input.addEventListener("blur", () => {
    if (!input.value.trim()) dock.removeAttribute("data-engaged");
    setTimeout(() => { mentionPop.hidden = true; }, 160);
  });
  input.addEventListener("input", () => {
    syncComposerState();
    saveSafeBuffer();
  });
  input.addEventListener("keyup", saveSafeBuffer);

  const notice = document.createElement("div");
  notice.className = "send-notice";
  notice.setAttribute("role", "status");
  dock.prepend(notice);
  for (const b of $("authorship").querySelectorAll("[data-author]")) {
    b.addEventListener("click", () => {
      if (state.recording || input.readOnly || !state.viewer || state.accountChanged) return;
      if (!changeDestination(state.room,state.activeConv,b.dataset.author)) return;
      try { sessionStorage.setItem("matrix.operator:"+viewerKey(), state.operator); } catch {}
      notice.textContent = "";
      window.dispatchEvent(new Event("matrix-operator-changed"));
      input.focus({preventScroll:true});
    });
  }
  $("switch-author").addEventListener("click", () => {
    $("pair-modal").hidden = true;
    const choice = $("authorship").querySelector("[data-author]:not([hidden])");
    if (state.operator) choice.click();
    else choice.focus();
  });
  async function sendDraft() {
    const text = input.value.trim();
    if (!text || input.readOnly || state.accountChanged) return;
    if (!state.viewer || !state.operator) {
      notice.textContent = "Escolha quem escreve antes de enviar.";
      $("authorship").querySelector("[data-author]:not([hidden])").focus();
      return;
    }
    const room = state.room;
    const dm = state.activeConv?.thread;
    const hasMention = /(?:^|\s)@[a-zA-Z0-9_-]+/.test(text);
    const thread = dm || (hasMention ? null : `room:${room}`);
    input.readOnly = true;
    $("btn-send").disabled = true;
    notice.textContent = "Enviando…";
    try {
      const response = await fetch("/api/matrix/say", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ room, thread, text, account_id:viewerId(), authenticated:state.viewer.authenticated, operator_mode:state.operator }),
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 409) {
        state.accountChanged = true;
        notice.textContent = "Conta ou conversa alterada. Rascunho preservado. Recarregue a página.";
        return;
      }
      if (!response.ok) throw new Error("HTTP " + response.status);
      const ack = await response.json();
      if (!ack.ok || !ack.message?.id) throw new Error("No receipt");
      rememberMessage(ack.message);
      if (input.value.trim() === text) input.value = "";
      input.readOnly = false;
      notice.textContent = "";
      if (room === state.room && dm === state.activeConv?.thread && ack.active_conversation?.thread === ack.message.thread &&
          ack.active_conversation && changeDestination(room, ack.active_conversation)) {
        state.convSlider = true;
      }
      syncComposerState();
      syncActorsDom();
      saveSafeBuffer();
    } catch {
      notice.textContent = "Envio sem confirmação. Confira a conversa antes de repetir.";
      saveSafeBuffer();
      return;
    } finally {
      input.readOnly = false;
      $("btn-send").disabled = false;
    }

    // If an HMR update was safely deferred while typing, apply it smoothly now that the prompt sent!
    if (state.pendingHmrReload) {
      saveSafeBuffer();
      if (state.openTermHcId) sessionStorage.setItem("void_reopen_hc", state.openTermHcId);
      setTimeout(() => location.reload(), 220);
    }
  }

  $("target-chip").addEventListener("click", () => {
    if (state.activeConv) {
      unfocusConversation();
    } else {
      input.focus();
    }
  });

  input.addEventListener("keydown", (e) => {
    if (e.isComposing) return;
    if (e.key === "Escape" && state.activeConv) {
      unfocusConversation();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (e.repeat) return;
      if (!mentionPop.hidden) {
        const first = mentionPop.querySelector(".mention-item");
        if (first) { first.click(); return; }
      }
      sendDraft();
    }
  });
  $("btn-send").addEventListener("click", sendDraft);

  // Voice dictation & Talk Mode (Web Speech API)
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recTimer = null;

  function stopVoice(autoSend = false) {
    state.recording = false;
    if (notice.textContent.startsWith("Termine a gravação")) notice.textContent = "";
    clearInterval(recTimer);
    dock.removeAttribute("data-rec");
    $("rec-pill").hidden = true;
    $("rec-meter").hidden = true;
    try { state.recognition?.stop(); } catch {}
    if (autoSend && input.value.trim()) sendDraft();
  }

  function startVoice(autoSendOnEnd = false) {
    if (!SpeechRec) {
      input.placeholder = "Voice requires Chromium SpeechRecognition — type here…";
      input.focus();
      return;
    }
    if (state.recording) { stopVoice(autoSendOnEnd); return; }
    state.recording = true;
    state.recStart = Date.now();
    dock.setAttribute("data-rec", "");
    dock.setAttribute("data-engaged", "");
    $("rec-pill").hidden = false;
    $("rec-meter").hidden = false;

    recTimer = setInterval(() => {
      const s = Math.floor((Date.now() - state.recStart) / 1000);
      $("rec-time").textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    }, 250);

    const rec = new SpeechRec();
    rec.lang = navigator.language || "en-US";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (ev) => {
      let transcript = "";
      for (const r of ev.results) transcript += r[0].transcript;
      input.value = transcript;
      syncComposerState();
    };
    rec.onend = () => stopVoice(autoSendOnEnd);
    rec.onerror = () => stopVoice(false);
    state.recognition = rec;
    rec.start();
  }

  $("btn-mic").addEventListener("click", () => startVoice(false));
  $("btn-voice").addEventListener("click", () => startVoice(true));
  $("btn-rec-stop").addEventListener("click", () => stopVoice(true));
}

/* -------------------- 6. Live ≈ Metal River Telemetry (Crisp SVG + DOM) -------------------- */

function sparkSvgPath(vals, color) {
  if (!vals || vals.length < 2) return "";
  const w = 120, h = 24;
  const max = Math.max(100, ...vals);
  const pts = vals.map((v, i) => [
    (i / (vals.length - 1)) * w,
    h - 2 - (Math.min(max, v) / max) * (h - 5),
  ]);
  const d = pts.map((p, i) => `${i === 0 ? "M" : "L"}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(" ");
  const area = `${d} L${w},${h} L0,${h} Z`;
  return `<path class="area" fill="${color}" d="${area}"/><path class="line" stroke="${color}" d="${d}"/>`;
}

async function pollMetal() {
  try {
    const m = await (await fetch("/api/metal")).json();
    $("m-cpu").textContent = m.cpu.total;
    $("m-cpu-sub").textContent = `${m.cpu.temp}°C · load ${m.cpu.load1.toFixed(2)}`;
    $("m-ram").textContent = m.ram.used_gb;
    $("m-ram-sub").textContent = `of ${m.ram.total_gb} G · ${m.ram.pct}%`;
    $("m-gpu").textContent = m.gpu.busy;
    $("m-gpu-sub").textContent = `${m.gpu.watts}W · ${m.gpu.temp}°C`;
    $("m-psi").textContent = `cpu ${m.psi.cpu.toFixed(1)} · mem ${m.psi.mem.toFixed(1)} · io ${m.psi.io.toFixed(1)}`;
    $("m-up").textContent = `UP ${Math.floor(m.uptime_hours / 24)}d ${m.uptime_hours % 24}h`;

    $("sp-cpu").innerHTML = sparkSvgPath(m.cpu.history, "#d9b45a");
    $("sp-ram").innerHTML = sparkSvgPath(m.ram.history, "#9a85ff");
    $("sp-gpu").innerHTML = sparkSvgPath(m.gpu.history, "#33d6a8");

    const hm = $("m-heatmap");
    hm.innerHTML = m.cpu.threads.slice(0, 24).map((pct, idx) => {
      const alpha = (0.06 + (pct / 100) * 0.65).toFixed(2);
      return `<div class="t-cell" style="background:rgba(217,180,90,${alpha})">${idx}</div>`;
    }).join("");

    $("b-ram-t").textContent = `${m.ram.used_gb} / ${m.ram.total_gb} GiB`;
    $("b-ram").style.width = `${m.ram.pct}%`;
    $("b-vram-t").textContent = `${m.gpu.vram_used} / ${m.gpu.vram_total} GiB`;
    $("b-vram").style.width = `${m.gpu.vram_total ? (m.gpu.vram_used / m.gpu.vram_total) * 100 : 0}%`;
    $("b-gtt-t").textContent = `${m.gpu.gtt_used} / ${m.gpu.gtt_total} GiB`;
    $("b-gtt").style.width = `${m.gpu.gtt_total ? (m.gpu.gtt_used / m.gpu.gtt_total) * 100 : 0}%`;
    $("m-vram-lbl").textContent = `${m.gpu.name}`;
  } catch {}
}

/* -------------------- 6b. Interactive Three-Future World Simulation Fork Bench -------------------- */

const forkState = { stale: true, tight: true, rel: 0.91, seed: 42 };

async function runWorldFork(newSeed = false) {
  if (newSeed) forkState.seed = Math.floor(100 + Math.random() * 9900);
  try {
    const res = await (await fetch("/api/sim/fork", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        stale: forkState.stale,
        tight: forkState.tight,
        lookup_reliability: forkState.rel,
        seed: forkState.seed,
      }),
    })).json();
    if (!res.ok) return;
    $("fork-proof").textContent = `seed ${res.seed} · ${res.order_invariant_check ? "[A,B,C] ≡ [C,B,A] ✓" : "ORDER MISMATCH"}`;
    $("fork-branches").innerHTML = res.branches.map((b) => {
      const isBest = b.action === res.best_action;
      const hit = b.outcome.deadline_hit === 1;
      return `
        <div class="f-branch ${isBest ? "best" : ""}">
          <div class="f-top">
            <span class="f-action">${escapeHtml(b.action)}${isBest ? " ★" : ""}</span>
            <span class="f-badge ${hit ? "hit" : "miss"}">${hit ? "ON TIME" : "MISSED"}</span>
          </div>
          <div class="f-metrics">
            loss <strong>${b.outcome.loss}</strong> · human <strong>${b.outcome.human_minutes}m</strong>
          </div>
          <div class="f-note">${escapeHtml(b.outcome.note)}</div>
        </div>
      `;
    }).join("");
  } catch {}
}

/* -------------------- 7. Live SSE World Bus + AVS-01 Screen Actions + <50ms Hot Self-Update -------------------- */

function getUiClientId() {
  let cid = sessionStorage.getItem("matrix_ui_client_id");
  if (!cid) {
    cid = `ui_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    sessionStorage.setItem("matrix_ui_client_id", cid);
  }
  return cid;
}

function collectUiState() {
  return {
    metal_visible: !$("metal-card").hidden,
    fork_visible: !$("fork-card").hidden,
    office: sessionStorage.getItem("matrix.office") || null,
    cam: { x: Number(state.cam.x.toFixed(1)), y: Number(state.cam.y.toFixed(1)), zoom: Number(state.cam.zoom.toFixed(3)) },
    active_room: state.room,
    active_dm: state.activeConv?.thread || null,
    conv_slider: Boolean(state.convSlider && !$("conv-popover").hidden),
    operator: state.operator || null,
    active_draft_len: ($("composer-input")?.value || "").length,
    viewport: { w: window.innerWidth, h: window.innerHeight },
  };
}

function draftKeyFor(room, thread) {
  return "matrix.draft:" + JSON.stringify([room, thread || null, viewerKey(), state.operator]);
}

function handleUiCommand(cmd) {
  const t0 = performance.now();
  const op = cmd.op;
  const p = cmd.params || {};
  let ok = true;
  let error = null;
  let result = null;

  try {
    if (op === "read_ui_state") {
      result = collectUiState();
    } else if (op === "toggle_metal") {
      const cur = !$("metal-card").hidden;
      const want = typeof p.visible === "boolean" ? p.visible : !cur;
      if (want !== cur) $("btn-metal").click();
      result = { metal_visible: !$("metal-card").hidden };
    } else if (op === "toggle_fork") {
      const cur = !$("fork-card").hidden;
      const want = typeof p.visible === "boolean" ? p.visible : !cur;
      if (want !== cur) $("btn-fork").click();
      result = { fork_visible: !$("fork-card").hidden };
    } else if (op === "toggle_25d") {
      const cur = document.body.classList.contains("mode-25d");
      const want = typeof p.enabled === "boolean" ? p.enabled : !cur;
      if (window.VoidSpatial25D) window.VoidSpatial25D.setEnabled(want);
      else if (want !== cur) $("btn-25d")?.click();
      result = { spatial_25d: document.body.classList.contains("mode-25d") };
    } else if (op === "frame_office") {
      const key = !p.office || p.office === "reset" || p.office === "garden" ? null : String(p.office);
      if (typeof frameOffice === "function") frameOffice(key);
      else throw new Error("frameOffice_unavailable");
      result = { office: sessionStorage.getItem("matrix.office") || null, cam: { ...state.cam } };
    } else if (op === "open_dm") {
      const actorId = String(p.actor_id || "");
      if (!actorId || !state.actors.has(actorId)) throw new Error(`unknown_actor:${actorId}`);
      openRightSlider(actorId);
      result = { actor_id: actorId, thread: state.activeConv?.thread || null, draft: $("composer-input").value };
    } else if (op === "close_dm") {
      closeRightSlider();
      result = { conv_slider: false };
    } else if (op === "set_draft") {
      const targetRoom = p.room || state.room;
      const actorId = p.actor_id ? String(p.actor_id) : null;
      if (p.open_dm && actorId) {
        if (!state.actors.has(actorId)) throw new Error(`unknown_actor:${actorId}`);
        openRightSlider(actorId);
      }
      const targetThread = actorId ? directConversation(actorId).thread : (p.thread ?? (state.activeConv?.thread || null));
      const text = String(p.text ?? "");
      const isActive = state.room === targetRoom && (state.activeConv?.thread || null) === targetThread;
      if (isActive) {
        const inp = $("composer-input");
        inp.value = text;
        inp.dispatchEvent(new Event("input"));
        saveSafeBuffer();
      } else {
        const k = draftKeyFor(targetRoom, targetThread);
        if (text) sessionStorage.setItem(k, text);
        else sessionStorage.removeItem(k);
      }
      result = { room: targetRoom, thread: targetThread, draft: text, unsent: true, active_in_composer: isActive };
    } else if (op === "read_draft") {
      const targetRoom = p.room || state.room;
      const actorId = p.actor_id ? String(p.actor_id) : null;
      const targetThread = actorId ? directConversation(actorId).thread : (p.thread ?? (state.activeConv?.thread || null));
      const isActive = state.room === targetRoom && (state.activeConv?.thread || null) === targetThread;
      const draft = isActive
        ? ($("composer-input")?.value || "")
        : (sessionStorage.getItem(draftKeyFor(targetRoom, targetThread)) || "");
      result = { room: targetRoom, thread: targetThread, draft, unsent: true, active_in_composer: isActive };
    } else {
      throw new Error(`unsupported_ui_op:${op}`);
    }
  } catch (err) {
    ok = false;
    error = err?.message || String(err);
  }

  const apply_ms = performance.now() - t0;
  const finish = () => {
    const paint_ms = performance.now() - t0;
    fetch("/api/matrix/ui/ack", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        cmd_id: cmd.cmd_id,
        client_id: getUiClientId(),
        ok,
        error,
        result,
        ui_state: collectUiState(),
        apply_ms,
        paint_ms,
      }),
    }).catch(() => {});
  };
  let sent = false;
  const once = () => { if (sent) return; sent = true; finish(); };
  if (document.hidden) setTimeout(once, 0);
  else {
    requestAnimationFrame(once);
    setTimeout(once, 45);
  }
}

function connectMatrixSse() {
  const cid = getUiClientId();
  const es = new EventSource(`/api/matrix/events?client_id=${encodeURIComponent(cid)}`);
  const celebrated = new Set();
  es.onerror = () => {
    state.connection = "offline";
    applyActivity([]);
  };
  es.onmessage = (ev) => {
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }

    if (data.type === "ui_cmd") {
      handleUiCommand(data);
      return;
    }
    if (data.type === "init") {
      state.actors.clear();
      for (const a of data.actors || []) state.actors.set(a.id, a);
      state.messages = data.messages || [];
      state.connection = "live";
      loadViewer(data.viewer);
      syncActorsDom();
      runWorldFork(false);
    } else if (data.type === "actor" && data.actor) {
      state.actors.set(data.actor.id, data.actor);
      syncActorsDom();
    } else if (data.type === "activity") {
      applyActivity(data.seats);
    } else if (data.type === "poof") {
      const a = state.actors.get(data.actor_id);
      const key = JSON.stringify([data.task_id, data.generation, data.outcome_id]);
      if (!a || !a.task_id || a.hc_id || a.receipt !== "closed" || a.task_id !== data.task_id || a.generation !== data.generation ||
          data.decision !== "aceite" || !data.outcome_id || data.deduplicated || celebrated.has(key) ||
          !Number.isFinite(data.finished_ms) || !Number.isFinite(data.recorded_ms) || !(data.finished_ms > 0 && data.finished_ms <= data.recorded_ms &&
          data.recorded_ms <= data.deadline_ms && data.deadline_ms === Date.parse(a.task_deadline_at))) return;
      celebrated.add(key);
      const el = $("actors-layer").querySelector(`[data-actor-id="${CSS.escape(a.id)}"]`);
      if (el) window.VoidPetStudio?.triggerMeeseeksPoof(el, {label:"Missão cumprida no prazo"});
    } else if (data.type === "delivery") {
      const message = state.messages.find(m => m.id === data.id);
      if (message) {
        message.delivery = data.delivery;
        if (data.delivered_at) message.delivered_at = data.delivered_at;
        updateConversationPopover();
      }
    } else if (data.type === "message") {
      if (data.actors) {
        state.actors.clear();
        for (const a of data.actors) state.actors.set(a.id, a);
      }
      if (data.message) {
        rememberMessage(data.message);
        if (!data.message.assisted_by) state.balloons.set(data.message.sender_id, { text: data.message.text, ts: Date.now() });
      }
      // A different client or late reply must not retarget a draft.
      syncActorsDom();
    } else if (data.type === "hmr") {
      const badge = $("hmr-badge");
      if (data.cssOnly) {
        badge.textContent = "HMR ↻";
        const link = $("matrix-css");
        link.href = `/matrix/matrix.css?t=${data.ts}`;
        const petCss = $("pet-studio-css");
        if (petCss) petCss.href = `/matrix/pet-studio-void.css?t=${data.ts}`;
        setTimeout(() => { badge.textContent = "LIVE"; }, 600);
      } else {
        saveSafeBuffer();
        if (state.openTermHcId) sessionStorage.setItem("void_reopen_hc", state.openTermHcId);
        const inp = $("composer-input");
        // NEVER yank the page out from under a human mid-prompt! Defer until Enter or click!
        if (inp && inp.value.trim().length > 0) {
          state.pendingHmrReload = true;
          badge.textContent = "UPDATE ↻";
          badge.classList.add("pending");
          badge.title = "Matrix update waiting — auto-applies after you send, or click now (your draft is safely saved!)";
        } else {
          badge.textContent = "HMR ↻";
          location.reload();
        }
      }
    }
  };
}

/* -------------------- 8. Topbar Controls, Squad Menu & Automagik ID Agent Pairing -------------------- */

// A single movable group keeps the two instruments clear of the camera and each other.
function initWorldPanels() {
  const area = $("panel-area");
  const panels = $("world-panels");
  const controls = [$("btn-fork"), $("btn-metal")];
  let drag = null;
  let current;
  function place(x, y) {
    const dx = Math.max(0, (area.clientWidth - panels.offsetWidth) / 2);
    const dy = Math.max(0, area.clientHeight - panels.offsetHeight);
    panels.style.translate = Math.min(dx, Math.max(-dx,x))+"px "+Math.min(dy, Math.max(0,y))+"px";
  }
  function frame() {
    place(0,0);
    if (current && !current.hidden) panels.scrollTop = current.offsetTop;
  }
  for (const button of controls) {
    const card = $(button.getAttribute("aria-controls"));
    button.addEventListener("click", () => {
      card.hidden = !card.hidden;
      button.classList.toggle("active",!card.hidden);
      button.setAttribute("aria-expanded",String(!card.hidden));
      current = card.hidden ? panels.querySelector(".card:not([hidden])") : card;
      area.hidden = !current;
      frame();
    });
  }
  new ResizeObserver(frame).observe(area);
  panels.addEventListener("pointerdown", e => {
    if (e.button || !e.target.closest(".drag-handle") || e.target.closest("button")) return;
    const rect = panels.getBoundingClientRect();
    const parent = area.getBoundingClientRect();
    drag = {id:e.pointerId, x:rect.left-parent.left-(parent.width-rect.width)/2-e.clientX,
      y:rect.top-parent.top-e.clientY};
    panels.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  panels.addEventListener("pointermove", e => {
    if (drag?.id === e.pointerId) place(drag.x+e.clientX,drag.y+e.clientY);
  });
  panels.addEventListener("lostpointercapture", () => { drag = null; });
}

function initControls() {
  initWorldPanels();
  $("btn-fork-run").addEventListener("click", () => runWorldFork(true));
  $("ctx-stale").addEventListener("click", () => {
    forkState.stale = !forkState.stale;
    $("ctx-stale").classList.toggle("active", forkState.stale);
    runWorldFork(false);
  });
  $("ctx-tight").addEventListener("click", () => {
    forkState.tight = !forkState.tight;
    $("ctx-tight").classList.toggle("active", forkState.tight);
    runWorldFork(false);
  });
  $("btn-fork-rel").addEventListener("click", () => {
    forkState.rel = forkState.rel > 0.5 ? 0.35 : 0.91;
    $("btn-fork-rel").textContent = `lookup ${Math.round(forkState.rel * 100)}%`;
    runWorldFork(false);
  });

  $("btn-theme").addEventListener("click", () => {
    state.theme = state.theme === "night" ? "day" : "night";
    if (state.theme === "day") document.documentElement.setAttribute("data-theme", "day");
    else document.documentElement.removeAttribute("data-theme");
    $("btn-theme").textContent = state.theme === "night" ? "Night" : "Sand";
  });

  for (const btn of document.querySelectorAll(".room-pill")) {
    btn.addEventListener("click", () => {
      if (!changeDestination(btn.dataset.room, state.activeConv)) return;
      document.querySelectorAll(".room-pill").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      saveSafeBuffer();
      updateTargetChip();
      updateConversationPopover();
    });
  }

  // Squad menu
  const squadMenu = $("squad-menu");
  const filter = $("hc-filter");
  const list = $("hc-live-list");
  let localTerms = [];
  function showTerms() {
    const q = filter.value.trim().toLowerCase();
    const terms = localTerms.filter(t => (t.id+" "+t.label).toLowerCase().includes(q));
    list.replaceChildren();
    for (const {id,label} of terms) {
      const b = document.createElement("button");
      b.dataset.attach = id;
      b.textContent = id;
      const info = document.createElement("span");
      info.className = "mono-dim";
      info.textContent = label;
      b.append(info);
      b.onclick = () => { squadMenu.hidden = true; openHcTerminal(id, label); };
      list.append(b);
    }
    if (!terms.length) list.textContent = "Nenhum terminal encontrado";
    list.scrollTop = 0;
  }
  filter.addEventListener("click", e => e.stopPropagation());
  filter.addEventListener("input", showTerms);
  $("btn-squad").addEventListener("click", async (e) => {
    e.stopPropagation();
    squadMenu.hidden = !squadMenu.hidden;
    if (squadMenu.hidden) return;
    filter.value = "";
    localTerms = [];
    list.textContent = "Buscando sessões…";
    try {
      const w = await (await fetch("/api/matrix/world")).json();
      const terms = w.hc_terminals.terminals ?? w.hc_terminals;
      const actors = new Map(w.actors.map(a => [a.hc_id,a]));
      localTerms = terms.map(t => {
        const id = t.address || t.id;
        const a = actors.get(id);
        return {id, label:a?.name || t.name || t.agent || "hc", state:t.state,
          priority:a?.office_zone && a.office_zone === $("office-nav").querySelector('[aria-pressed="true"]')?.textContent ? 2 : a ? 1 : 0};
      }).filter(t => /^t[a-z0-9]+$/.test(t.id) && (!t.state || t.state === "live"))
        .sort((a,b) => b.priority-a.priority);
      showTerms();
    } catch {
      list.textContent = "Falha ao consultar o hc";
    }
  });
  document.addEventListener("click", () => { squadMenu.hidden = true; });
  for (const b of squadMenu.querySelectorAll("[data-spawn]")) {
    b.addEventListener("click", async () => {
      squadMenu.hidden = true;
      const res = await (await fetch("/api/matrix/squad", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: b.dataset.spawn }),
      })).json();
      if (res.ok && res.hc_id) openHcTerminal(res.hc_id, res.label);
    });
  }

  // Clickable deferred HMR pill
  $("hmr-badge").addEventListener("click", () => {
    if (state.pendingHmrReload) {
      saveSafeBuffer();
      if (state.openTermHcId) sessionStorage.setItem("void_reopen_hc", state.openTermHcId);
      location.reload();
    }
  });

  // Right Slider controls (Terminal icon + Close)
  $("btn-close-conv").addEventListener("click", () => closeRightSlider());
  $("btn-expand-term").addEventListener("click", () => {
    const pid = getConversationPartnerId();
    const partner = pid ? state.actors.get(pid) : null;
    if (partner?.hc_id && !remoteSeat(partner)) openHcTerminal(partner.hc_id, partner.name);
  });

  // Terminal controls
  $("btn-term-close").addEventListener("click", () => closeHcTerminal(true));
  $("btn-term-max").addEventListener("click", () => {
    const sh = $("term-sheet");
    sh.classList.toggle("maximized");
    $("btn-term-max").textContent = sh.classList.contains("maximized") ? "Card" : "Full";
    setTimeout(() => state.termFit?.fit(), 50);
  });

  // Automagik ID Pairing Modal (RFC 8628 Device Flow)
  const modal = $("pair-modal");
  $("btn-pair").addEventListener("click", async () => {
    modal.hidden = false;
    $("btn-pair-alex").disabled = !state.actors.get("alex")?.hc_id;
    const rows = Array.from(state.actors.values()).map((a) => `
      <div class="pair-row">
        <span>${escapeHtml(presenceLabel(a))} <span class="mono-dim">(${escapeHtml(a.hc_id || a.kind)})</span></span>
        <span style="color:${a.paired ? "var(--status-done)" : "var(--text-faint)"}">
          ${a.paired ? "Automagik ID vinculado" : "Automagik ID não vinculado"}
        </span>
      </div>
    `).join("");
    $("pair-agents-list").innerHTML = rows;
  });
  $("btn-pair-close").addEventListener("click", () => { modal.hidden = true; });

  async function startPair(agent_id, name, pet, hc_id) {
    const out = $("pair-result");
    out.hidden = false;
    out.textContent = "Contacting https://id.automagik.si/api/auth/device/code…";
    const r = await (await fetch("/auth/agent/pair", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ agent_id, name, pet, hc_id }),
    })).json();
    if (!r.ok) {
      out.textContent = `Automagik ID returned: ${r.error || r.status} (${r.endpoint || r.issuer})`;
      return;
    }
    out.innerHTML = `
      <div>User Code: <strong style="color:var(--gold);font-size:15px">${escapeHtml(r.user_code)}</strong></div>
      <div>Approve at: <a href="${escapeHtml(r.verification_uri_complete || r.verification_uri)}" target="_blank">${escapeHtml(r.verification_uri)}</a></div>
      <div class="mono-dim" id="pair-poll-status">Waiting for Automagik ID passkey approval…</div>
    `;
    const poller = setInterval(async () => {
      const p = await (await fetch("/auth/agent/pair/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pairing_id: r.pairing_id }),
      })).json();
      if (p.ok && p.paired) {
        clearInterval(poller);
        $("pair-poll-status").textContent = `✓ Paired! Automagik sub: ${p.identity.automagik_sub || "verified"}`;
      } else if (!p.pending) {
        clearInterval(poller);
        $("pair-poll-status").textContent = `Stopped: ${p.error || p.status}`;
      }
    }, (r.interval || 5) * 1000);
  }

  $("btn-pair-agy").addEventListener("click", () => {
    const agy = state.actors.get("antigravity");
    startPair("antigravity", agy?.name || "Antigravity", agy?.pet || "antigravity", agy?.hc_id || "");
  });
  $("btn-pair-alex").addEventListener("click", () => {
    const alex = state.actors.get("alex");
    if (alex?.hc_id) startPair(alex.id, alex.name, alex.pet, alex.hc_id);
  });
  $("btn-human-invite").addEventListener("click", async () => {
    const out = $("pair-result");
    out.hidden = false;
    const inv = await (await fetch("/invites", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ role: "collaborator", label: "Void Guest" }),
    })).json();
    out.innerHTML = `Invite link (Automagik ID OIDC):<br><a href="${escapeHtml(inv.join_url)}" target="_blank">${escapeHtml(inv.join_url)}</a>`;
  });
}

function escapeHtml(s) {
  return String(s || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/* -------------------- 9. Character Keyboard Movement (WASD / Arrows + Presence Proximity) -------------------- */

function initKeyboardMovement() {
  const held = new Set();
  let lastSync = 0;
  let dirtyWalk = false;

  function isTypingContext(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT" || el.isContentEditable) return true;
    if (el.closest(".term-mount, .xterm")) return true;
    return false;
  }

  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || $("profile-panel").matches(":popover-open") || $("quick-chat").open || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!isTypingContext(document.activeElement)) {
      if (e.key === "Escape" && (state.convSlider || state.activeConv)) {
        e.preventDefault();
        unfocusConversation();
        return;
      }
      if (e.key === "/" || e.key === "t") {
        e.preventDefault();
        $("composer-input").focus();
        return;
      }
      if (["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "w", "a", "s", "d", "W", "A", "S", "D", "Shift"].includes(e.key)) {
        held.add(e.key.toLowerCase());
        e.preventDefault();
      }
    } else if (e.key === "Escape" && document.activeElement === $("composer-input")) {
      $("composer-input").blur();
    }
  });

  window.addEventListener("keyup", (e) => {
    held.delete(e.key.toLowerCase());
  });
  window.addEventListener("blur", () => held.clear());
  document.addEventListener("focusin", e => { if (isTypingContext(e.target)) held.clear(); });

  function loop(now) {
    let vx = 0, vy = 0;
    if (held.has("w") || held.has("arrowup")) vy -= 1;
    if (held.has("s") || held.has("arrowdown")) vy += 1;
    if (held.has("a") || held.has("arrowleft")) vx -= 1;
    if (held.has("d") || held.has("arrowright")) vx += 1;

    if (state.viewer && !state.accountChanged && (vx !== 0 || vy !== 0)) {
      const f = state.actors.get(viewerId());
      const rp = state.renderPos.get(viewerId());
      if (f && rp) {
        const len = Math.hypot(vx, vy);
        const speed = held.has("shift") ? 7.5 : 4.2;
        const nx = Math.round(rp.x + (vx / len) * speed);
        const ny = Math.round(rp.y + (vy / len) * speed);
        rp.x = nx;
        rp.y = ny;
        f.x = nx;
        f.y = ny;
        f.target_x = nx;
        f.target_y = ny;
        f.status = "walking";
        dirtyWalk = true;

        // Proximity detection: walking near an agent auto-greets; walking away unfocuses back to #void!
        let nearest = null;
        let nearestDist = Infinity;
        for (const a of state.actors.values()) {
          if (a.id === viewerId()) continue;
          const d = Math.hypot(nx - (a.target_x ?? a.x), ny - (a.target_y ?? a.y));
          if (d < nearestDist) { nearestDist = d; nearest = a; }
        }
        const curPartner = getConversationPartnerId();
        if (nearest && nearestDist < 125 && curPartner !== nearest.id) {
          if (changeDestination(state.room, directConversation(nearest.id))) syncActorsDom();
        } else if (curPartner && nearestDist > 210) {
          unfocusConversation();
        }
      }
    }

    if (dirtyWalk && !state.accountChanged && now - lastSync > 160) {
      lastSync = now;
      dirtyWalk = false;
      const f = state.actors.get(viewerId());
      if (f) {
        fetch("/api/matrix/walk", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: viewerId(), x: f.x, y: f.y, status: held.size ? "walking" : "in the Matrix", teleport: true }),
        }).catch(() => {});
      }
    }
    requestAnimationFrame(loop);
  }
  requestAnimationFrame(loop);
}

/* -------------------- Boot -------------------- */

startDustCanvases();
initPanZoomAndDrag();
initComposer();
initControls();
initKeyboardMovement();
connectMatrixSse();
window.addEventListener("void-pet-studio-ready", () => { paintPortrait(); syncActorsDom(); });
runWorldFork(false);
pollMetal();
setInterval(pollMetal, 1500);

// Seamlessly reattach live `hc` terminal after <50ms HMR reload!
const reopenHc = sessionStorage.getItem("void_reopen_hc");
if (reopenHc) {
  sessionStorage.removeItem("void_reopen_hc");
  setTimeout(() => openHcTerminal(reopenHc, reopenHc), 180);
}

// Void flight controls, conversations and live terminals.
const state = {
  room: "void",
  cam: { x: 0, y: 0, zoom: 1 },
  actors: new Map(),
  activity: new Map(),
  renderPos: new Map(), // world coordinates and flight velocity
  messages: [],
  connection: "loading",
  activeConv: null,
  viewer: null,
  operator: null,
  hcTerminals: [],
  pairedAgents: [],
  theme: "day",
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

const $ = (id) => document.getElementById(id);

function startFlight() {
  let previous = performance.now();
  let tick = 0;
  function frame(now) {
    requestAnimationFrame(frame);
    if (document.body.classList.contains("chat-open")) { previous = now; return; } // nothing to see behind the chat
    const dt = Math.max(0, Math.min(.2, (now-previous)/1000));
    previous = now;
    const pilot = state.renderPos.get(viewerId());
    flyPilot(now,dt,pilot);
    VoidFlight.sky(now,state.cam,pilot);
    stepAvatars(now, ++tick, dt);
    window.VoidFleet?.draw(state.renderPos,state.cam);
  }
  requestAnimationFrame(frame);
}

const MATRIX_OFFICE_ANCHORS = {
  void: { x: 0, y: 0, zoom: 1 },
  commons: { x: 0, y: 0, zoom: 1 },
  "world-sim": { x: 260, y: -140, zoom: 1 },
  "arca-os": { x: -260, y: -140, zoom: 1 },
  "metal-river": { x: 0, y: 220, zoom: 1 },
  "ux-dogfood": { x: 340, y: 120, zoom: 1 },
  "design-studio": { x: -320, y: 140, zoom: 1 },
};

function frameOffice(key) {
  if (!key) {
    sessionStorage.removeItem("matrix.office");
    state.cam.x = 0;
    state.cam.y = 0;
    state.cam.zoom = 1;
    applyCamera();
    return;
  }
  const clean = String(key).trim().toLowerCase();
  const actor = state.actors.get(clean);
  const station = (window.VoidWorld?.getStations?.() || []).find((s) => String(s.id || "").toLowerCase() === clean);
  const anchor = station
    ? { x: Number(station.x) || 0, y: Number(station.y) || 0, zoom: 1 }
    : actor
      ? { x: Number(actor.x) || 0, y: Number(actor.y) || 0, zoom: 1 }
      : MATRIX_OFFICE_ANCHORS[clean];
  if (!anchor) throw new Error(`unknown_office:${clean}`);
  const z = anchor.zoom || state.cam.zoom || 1;
  state.cam.zoom = z;
  state.cam.x = -anchor.x * z;
  state.cam.y = -anchor.y * z;
  sessionStorage.setItem("matrix.office", clean);
  applyCamera();
}
window.frameOffice = frameOffice;

function applyCamera() {
  const stage = $("stage");
  stage.style.setProperty("--label-zoom", Math.min(2.3,1/state.cam.zoom));
  stage.style.setProperty("--caption-width", Math.max(176, Math.min(264, 264 * state.cam.zoom)) + "px");
  stage.dataset.density = state.cam.zoom<.42 ? "overview" : state.cam.zoom<.88 ? "compact" : "detail";
  stage.style.setProperty("--hit-size", 44 / state.cam.zoom + "px");
  stage.style.transform = `translate(${state.cam.x}px, ${state.cam.y}px) scale(${state.cam.zoom})`;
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
    // Camera and flight use the same orthographic coordinates.
    if (!moved && !e.target.closest(".card, .conv-popover, .actor, .topbar, .say, .modal-card")) {
      const wx = Math.round((e.clientX - window.innerWidth / 2 - state.cam.x) / state.cam.zoom);
      const wy = Math.round((e.clientY - window.innerHeight / 2 - state.cam.y) / state.cam.zoom);
      if (!placeAt(wx,wy)) walkViewerTo(wx, wy, e.shiftKey);
    }
  });

  vp.addEventListener("wheel", (e) => {
    if (e.target.closest(".conv-feed, .term-mount")) return;
    e.preventDefault();
    const factor = e.deltaY < 0 ? 1.08 : 0.925;
    const zoom = Math.max(.2, Math.min(4, state.cam.zoom * factor));
    const ratio = zoom / state.cam.zoom;
    state.cam.x += (e.clientX - innerWidth/2 - state.cam.x)*(1-ratio);
    state.cam.y += (e.clientY - innerHeight/2 - state.cam.y)*(1-ratio);
    state.cam.zoom = zoom;
    applyCamera();
  }, { passive: false });
}

function viewerId() { return state.viewer?.id || null; }
function viewerKey() { return (state.viewer?.authenticated ? "id:" : "") + viewerId(); }

function paintPortrait() {
  const account = state.viewer;
  if (!account) return;
  for (const target of [$("author-pet"), $("profile-photo")]) {
    target.replaceChildren();
    if (!account.authenticated) {
      target.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/></svg>';
      continue;
    }
    target.textContent = account.name.trim().split(/\s+/).slice(0,2).map(t=>t[0]).join("").toUpperCase();
    if (!account.picture) continue;
    let url;
    try { url = new URL(account.picture); } catch { continue; }
    if (url.protocol !== "https:" || url.username || url.password) continue;
    const photo = new Image();
    photo.alt = "";
    photo.referrerPolicy = "no-referrer";
    photo.onload = () => { if (account === state.viewer) target.replaceChildren(photo); };
    photo.src = url.href;
  }
}

function setOperator(mode) {
  const account = state.viewer;
  const signedIn = account.authenticated;
  state.operator = mode;
  $("authorship").dataset.mode = signedIn ? mode : "guest";
  $("author-label").textContent = signedIn ? account.name : "Meu perfil";
  $("author-account").textContent = mode === "assisted" ? "Via Desktop Assistant" : "Automagik ID";
  $("profile-name").textContent = signedIn ? account.name : "Meu perfil";
  $("profile-source").textContent = signedIn ? (account.email || "") :
    "Esta sessão ainda usa a ponte anterior. O perfil e a foto ficam disponíveis após a ativação do Automagik ID.";
  $("logout").hidden = !signedIn;
  if ($("profile-attribution")) $("profile-attribution").hidden = !signedIn;
  $("pair-account").textContent = signedIn ? account.name+" · Automagik ID" : "Entre com Automagik ID para acessar seu perfil.";
  if ($("switch-author")) $("switch-author").textContent = signedIn ? "Trocar autoria nesta aba" : "Meu perfil";
  const details = $("profile-details");
  details.replaceChildren();
  if (signedIn) {
    const role = {owner:"Proprietário", collaborator:"Colaborador", guest:"Visitante"}[account.role] || account.role;
    const since = Date.parse(account.joinedAt);
    for (const [label,value] of [["Usuário",account.username],["Acesso",role],["Sessão iniciada",Number.isFinite(since) && new Date(since).toLocaleString("pt-BR",{dateStyle:"short",timeStyle:"short"})]]) {
      if (!value) continue;
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = value;
      details.append(dt,dd);
    }
  }
  details.hidden = !details.childElementCount;
  for (const b of $("authorship").querySelectorAll("[data-author]")) {
    b.setAttribute("aria-pressed",String(b.dataset.author === mode));
    b.disabled = !signedIn;
  }
  paintPortrait();
}

// Only the first viewer init may consume a deep link, after the actor roster loads.
function linkedActor() {
  const url = new URL(location.href);
  const id = url.searchParams.get("dm");
  if (url.searchParams.has("dm")) {
    url.searchParams.delete("dm");
    history.replaceState(history.state,"",url);
  }
  return id;
}
const initialDm = linkedActor();

function loadViewer(viewer) {
  if (!viewer?.id) { location.replace("/matrix"); return; }
  if (state.viewer && (state.viewer.id !== viewer.id || state.viewer.authenticated !== viewer.authenticated)) {
    state.accountChanged = true;
    $("composer-dock").querySelector(".send-notice").textContent = "A conta mudou. Guarde o rascunho e recarregue.";
    return;
  }
  if (state.viewer) {
    state.viewer = viewer;
    setOperator(state.operator);
    return;
  }
  state.viewer = viewer;
  let mode;
  try { mode = sessionStorage.getItem("matrix.operator:"+viewerKey()); } catch {}
  setOperator(viewer.authenticated && mode === "assisted" ? mode : "self");
  restoreSafeBuffer();
  if (initialDm && state.actors.get(initialDm)?.kind === "agent") openRightSlider(initialDm);
  window.dispatchEvent(new Event("matrix-viewer-ready"));
}

function walkViewerTo(x, y, warp=false) {
  if (!state.viewer || state.accountChanged) return;
  const f = state.actors.get(viewerId());
  if (f) {
    const rp = state.renderPos.get(viewerId());
    if (rp) {
      rp.manual = false;
      rp.warpTo = warp;
      rp.destination = {x,y};
    }
    f.target_x = x;
    f.target_y = y;
    f.status = "walking…";
  }
  // Leave the direct conversation when the pilot flies away.
  const pid = getConversationPartnerId();
  const partner = pid ? state.actors.get(pid) : null;
  const spot = state.renderPos.get(pid)?.target || partner;
  if (spot && Math.hypot(x-spot.x, y-spot.y) > 170) {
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
  if (room !== state.room && $("room-stream")) $("room-stream").textContent = "";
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
  window.VoidWorkstream?.sync({open:false});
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

const activityLabels = VoidClay.labels;
const isNewSpeech = VoidClay.messageTracker();
function activityOf(actor) {
  return VoidClay.activity(actor, state.activity);
}

function paintActivity(el, actor) {
  const value = activityOf(actor);
  el.dataset.activity = value;
  const words = [activityLabels[value], el.speaking && activityLabels.speaking].filter(Boolean);
  el.activityText = words.join(" · ");
  const info = VoidClay.indicator(actor,value,el.speaking);
  const name = presenceLabel(actor);
  const progress = info.progress === null ? "" : info.progress+"%";
  const role = VoidClay.roleClass(actor);
  el.dataset.role = role.key;
  el.dataset.roleScale = String(role.scale);
  el.style.setProperty("--signal",info.color);
  el.querySelector(".call-sign").textContent = `${role.glyph} ${name}`;
  el.querySelector(".purpose").textContent = info.purpose === name ? "" : info.purpose;
  el.querySelector(".activity").textContent = [info.label, progress].filter(Boolean).join(" · ");
  const arc = el.querySelector(".task-arc");
  arc.toggleAttribute("hidden", info.progress===null);
  arc.setAttribute("stroke-dasharray",(info.progress ?? 0)+" 100");
  const ring = el.querySelector(".actor-ring");
  ring.setAttribute("aria-label", [name,info.purpose!==name && info.purpose,...words,progress,el.dockName && "Acoplada a "+el.dockName].filter(Boolean).join(" · "));
  updateSessionArc(el,actor);
  window.VoidPetStudio?.refreshCharacterSheet(el);
}

function updateSessionArc(el,actor) {
  const ttl = window.VoidPetStudio?.computeLiveTtl(actor);
  const arc = el.querySelector(".ttl-prog");
  arc.toggleAttribute("hidden", !ttl?.known || ttl.state==="closed" || actor.kind==="human");
  if (ttl?.known) arc.setAttribute("stroke-dasharray",ttl.fraction*100+" 100");
}

function updateAttention() {
  const notices = [];
  for (const actor of state.actors.values()) {
    const status = activityOf(actor);
    if (status === "blocked" || status === "error") notices.push(presenceLabel(actor) + " · " + activityLabels[status]);
  }
  const text = notices.join("  /  ");
  if ($("room-attention") && $("room-attention").textContent !== text) $("room-attention").textContent = text;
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
  updateAttention();
  if (seats.length) activityExpiry = setTimeout(()=>applyActivity([]), VoidClay.expiry);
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
  } else if (window.VoidCopilot?.get?.()) {
    const c = window.VoidCopilot.get();
    chip.innerHTML = `<span class="copilot-dot" style="background:${c.color}"></span>${c.name}`;
    chip.title = `Copilot: ${c.name} (click to switch)`;
    chip.classList.remove("dm");
    $("composer-input").placeholder = `Talk to ${c.name}…`;
  } else {
    chip.textContent = roomLabel();
    chip.title = "Room · " + roomLabel();
    chip.classList.remove("dm");
    $("composer-input").placeholder = `Escreva em ${roomLabel()} ou mencione um agente…`;
  }
}

let streamTimeout;
function showRoomNotice(text) {
  const stream = $("room-stream");
  stream.textContent = text;
  clearTimeout(streamTimeout);
  streamTimeout = setTimeout(() => { stream.textContent = ""; }, 24000);
}

function onSpeech(message) {
  if (message.room !== state.room) return;
  const broadcast = message.thread === "room:" + state.room;
  if (!broadcast && message.thread !== state.activeConv?.thread) return;
  if (broadcast) showRoomNotice((message.sender_name || message.sender_id) + " · " + message.text);
  if (!isNewSpeech(message)) return;
  const rp = state.renderPos.get(message.sender_id);
  if (rp) rp.motion.start = performance.now();
}

/* -------------------- 3. Flight and proximity -------------------- */

function actorAction(actor, action) {
  if (!actor) return;
  if (action === "profile") $("profile-panel").showPopover();
  if (action === "gear") window.VoidPetStudio?.openHoodModal(actor);
  if (action === "chat") openRightSlider(actor.id);
  if (action === "term" && actor.hc_id && !remoteSeat(actor)) openHcTerminal(actor.hc_id, actor.name);
  if (action === "id") $("btn-pair")?.click();
  if (action === "meet") onActorClicked(actor.id);
}

function syncActorsDom() {
  const layer = $("actors-layer");
  const targets = VoidClay.formation(state.actors.values());
  const activePartner = getConversationPartnerId();
  for (const [id, rp] of state.renderPos) {
    if (state.actors.has(id)) continue;
    window.VoidPetStudio?.hideCharacterSheet(rp.el);
    rp.el.remove();
    state.renderPos.delete(id);
  }
  for (const actor of state.actors.values()) {
    let rp = state.renderPos.get(actor.id);
    if (!rp) {
      const el = document.createElement("div");
      el.className = "actor";
      el.dataset.actorId = actor.id;
      el.innerHTML = `<button class="actor-ring" type="button" aria-keyshortcuts="ArrowDown">
        <img class="ship-preview" alt="" draggable="false">
      </button>
      <svg class="task-halo" viewBox="0 0 160 64" aria-hidden="true">
        <ellipse class="halo-field" cx="80" cy="32" rx="74" ry="25"/>
        <ellipse class="ttl-prog" cx="80" cy="32" rx="70" ry="22" pathLength="100"/>
        <ellipse class="task-arc" cx="80" cy="32" rx="74" ry="25" pathLength="100"/>
      </svg>
      <div class="ship-caption" aria-hidden="true">
        <strong class="call-sign"></strong>
        <span class="purpose"></span>
        <span class="activity"></span>
      </div>`;
      el.addEventListener("click", () => {
        const current = state.actors.get(el.dataset.actorId);
        actorAction(current, current?.id === viewerId() ? "profile" : "chat");
      });
      layer.appendChild(el);
      const motion = VoidClay.motion(actor.id);
      const side = actor.x > 0 ? -1 : 1;
      rp = {el, motion, x:targets.get(actor.id).x, y:targets.get(actor.id).y,
        vx:0, vy:0, side, yaw:side*.9, roll:0, float:1, phase:motion.phase*.001, track:[]};
      el.addEventListener("pointerenter", () => { rp.pinned = true; });
      el.addEventListener("pointerleave", () => { rp.pinned = false; });
      state.renderPos.set(actor.id, rp);
    }
    rp.target = targets.get(actor.id);
    const el = rp.el;
    el.dataset.self = String(actor.id === viewerId());
    el.classList.toggle("active-partner", actor.id === activePartner);
    const key = VoidClay.profile(actor);
    const role = VoidClay.roleClass(actor);
    el.dataset.role = role.key;
    el.dataset.roleScale = String(role.scale);
    if (el.dataset.profile !== key) {
      el.dataset.profile = key;
      el.querySelector("img").src = "/matrix/ships/" + key + ".png";
    }
    window.VoidPetStudio?.bindCharacterSheet(el, actor, presenceLabel(actor), actorAction);
    paintActivity(el, actor);
  }
  updateAttention();
  updateConversationPopover();
  updateTargetChip();
}

function stepAvatars(now, tick, dt) {
  const viewerPos = state.renderPos.get(viewerId());
  const detail = state.cam.zoom >= .5;
  // Substep long frames to keep acceleration and braking stable on slow GPUs.
  const steps = Math.max(1, Math.ceil(dt*60));
  for (const actor of state.actors.values()) {
    const rp = state.renderPos.get(actor.id);
    if (!rp) continue;
    const { el } = rp;
    const pilot = actor.id === viewerId();
    const tx = pilot ? rp.destination?.x ?? actor.target_x ?? actor.x ?? 0 : rp.target.x;
    const ty = pilot ? rp.destination?.y ?? actor.target_y ?? actor.y ?? 0 : rp.target.y;
    if (!pilot || !rp.manual) {
      const warp = pilot ? rp.warpTo : Math.hypot(tx-rp.x,ty-rp.y)>520;
      for (let i=0; i<steps; i++) VoidFlight.steer(rp,tx,ty,dt/steps,warp);
      if (rp.x === tx && rp.y === ty) {
        rp.warpTo = false;
        rp.destination = null;
      }
    }
    const status = el.dataset.activity;
    const pose = VoidClay.pose(rp.motion, status, now, detail);
    const dock = rp.target.dock && Math.hypot(rp.x-tx,rp.y-ty)<6 && Math.hypot(rp.vx,rp.vy)<24
      ? rp.target.dock : null;
    if (pose.speaking !== el.speaking || rp.dock !== dock) {
      rp.dock = dock;
      el.dockName = dock?.title;
      el.toggleAttribute("data-docked",!!dock);
      el.speaking = pose.speaking;
      paintActivity(el, actor);
    } else if (tick % 60 === 0) {
      updateSessionArc(el,actor);
      window.VoidPetStudio?.refreshCharacterSheet(el);
    }

    const facing = viewerPos && (status === "blocked" || pose.speaking || el.classList.contains("active-partner"));
    VoidFlight.project(rp, state.cam, pose, now, dt, facing ? Math.sign(viewerPos.x-rp.x) : 0);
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

  // Leave room for the two ships.
  const spot = state.renderPos.get(actorId)?.target || target;
  const tx = Math.round(spot.x - 140);
  const ty = Math.round(spot.y + 8);
  walkViewerTo(tx, ty);

  if (!changeDestination(state.room, directConversation(actorId))) return;
  saveSafeBuffer();
  syncActorsDom();

  const inp = $("composer-input");
  inp.focus();
}

const deliveryLabels = {
  pending: "Mensagem salva · enviando à sessão…",
  queued: "Na fila da sessão · um rascunho no terminal pode adiar a entrega. Não reenvie.",
  unconfirmed: "Entrega sem confirmação · verifique a sessão antes de reenviar.",
  delivered: "Entregue à sessão · a resposta aparecerá aqui",
  replied: "Respondida nesta conversa",
  failed: "Falha na entrega ao terminal",
  timeout: "Sem resposta até agora",
};

// HTTP, reconnect snapshots and SSE can overlap. Never downgrade a receipt
// or mistake an unrelated agent message for an explicit reply.
const receiptOrder = ["pending","queued","unconfirmed","delivered","timeout","failed","replied"];
function mergeReceipt(message, update) {
  if (receiptOrder.indexOf(update.delivery)<0 ||
      receiptOrder.indexOf(update.delivery)<receiptOrder.indexOf(message.delivery)) return;
  message.delivery = update.delivery;
  if (update.delivered_at) message.delivered_at = update.delivered_at;
  if (update.reply_id) message.reply_id = update.reply_id;
}

function rememberMessage(message) {
  const existing = state.messages.find(m => m.id === message.id);
  if (existing) mergeReceipt(existing,message);
  else {
    state.messages.push(message);
    if (state.messages.length>400) state.messages.shift();
  }
  if (message.reply_to) {
    const parent = state.messages.find(m=>m.id===message.reply_to && m.room===message.room &&
      m.thread===message.thread && m.target_agent===message.sender_id);
    if (parent) mergeReceipt(parent,{delivery:"replied",reply_id:message.id});
  }
}

let historyKey = "", checkingHistory = false;
async function checkConversation() {
  const thread = state.activeConv?.thread, room = state.room;
  if (!thread || !state.convSlider || !state.viewer || state.accountChanged || checkingHistory) return;
  checkingHistory = true;
  try {
    const params = new URLSearchParams({room,thread});
    const res = await fetch("/api/matrix/world?"+params,{cache:"no-store",signal:AbortSignal.timeout(6000)});
    if (!res.ok) return;
    const data = await res.json();
    if (!state.convSlider || state.accountChanged || room!==state.room || thread!==state.activeConv?.thread) return;
    for (const m of data.messages || []) {
      if (m.room===room && m.thread===thread) rememberMessage(m);
    }
    state.messages.sort((a,b)=>a.ts-b.ts);
    updateConversationPopover();
  } catch { /* The event stream remains the primary transport. */ }
  finally { checkingHistory = false; }
}

// Catch up after sleep or a missed delivery event. Reads only, never resends.
addEventListener("visibilitychange",()=>{if (!document.hidden) { checkConversation(); showVersion(); }});
setInterval(()=>{
  if (document.hidden || !state.convSlider || !state.activeConv) return;
  if (state.messages.some(m=>m.room===state.room && m.thread===state.activeConv.thread &&
      ["pending","queued","unconfirmed","delivered","timeout"].includes(m.delivery) && Date.now()-m.ts<180000)) {
    checkConversation();
  }
},5000);

function updateConversationPopover() {
  const pop = $("conv-popover");
  const partnerId = getConversationPartnerId();
  const partner = partnerId ? state.actors.get(partnerId) : null;
  const activity = partner ? activityOf(partner) : "";
  window.VoidWorkstream?.sync({
    actorId:partnerId, room:state.room, thread:state.activeConv?.thread, activity,
    open:state.convSlider && partner?.kind === "agent" && !state.accountChanged,
  });
  if (!partner || !state.convSlider) {
    historyKey = "";
    pop.hidden = true;
    document.body.classList.remove("slider-open");
    return;
  }
  pop.hidden = false;
  document.body.classList.add("slider-open");

  const title = presenceLabel(partner);
  if ($("conv-title").textContent !== title) $("conv-title").textContent = title;
  $("conv-title").dataset.activity = activity;
  $("conv-dot").style.background = partner.color || "var(--gold)";
  const remote = remoteSeat(partner);
  const seat = !partner.hc_id ? "Sem terminal" : remote ? "Terminal remoto" : "Terminal local · "+partner.hc_id;
  $("conv-id").textContent = [roomLabel(), seat].join(" · ");
  const expBtn = $("btn-expand-term");
  expBtn.hidden = remote || !partner.hc_id;
  expBtn.title = expBtn.hidden ? "" : `Abrir terminal (${partner.hc_id})`;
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
  const selected = JSON.stringify([state.room,thread]);
  if (selected !== historyKey && !checkingHistory) {
    historyKey = selected;
    checkConversation();
  }
  const msgs = state.messages.filter(m => m.room === state.room && m.thread === thread).slice(-50);
  const feed = $("conv-feed");
  feed.setAttribute("role", "log");
  feed.setAttribute("aria-label", "Conversa");
  const key = JSON.stringify([state.room, thread, state.connection, remote, msgs.map(m => [m.id, m.delivery, m.delivered_at])]);
  if (feed.dataset.view === key) return;
  // Keep a reader's place during receipt changes and incoming updates.
  const follow = feed.dataset.thread !== selected || feed.scrollHeight - feed.scrollTop - feed.clientHeight < 36;
  const previousTop = feed.scrollTop;
  feed.dataset.thread = selected;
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
      receipt.dataset.message = m.id;
      receipt.dataset.original = receipt.textContent;
      div.append(receipt);
    }
    feed.appendChild(div);
  }
  if (state.connection !== "live" || !msgs.length) {
    const hint = document.createElement("div");
    hint.className = "chat-hint";
    hint.textContent = state.connection === "loading" ? "Carregando mensagens…"
      : state.connection === "offline" ? "Conexão perdida · reconectando…"
      : `Nenhuma mensagem recente com ${presenceLabel(partner)} em ${roomLabel()}.`;
    feed.append(hint);
  }
  window.VoidWorkstream?.receipts();
  feed.scrollTop = follow ? feed.scrollHeight : previousTop;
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
    sessionStorage.removeItem("void_reopen_hc");
    $("term-sheet").hidden = true;
    $("term-sheet").classList.remove("maximized");
  }
}

/* -------------------- 5. Unfold Bottom-Center Dust Composer + Voice + @Mentions -------------------- */

function initComposer() {
  const dock = $("composer-dock");
  const input = $("composer-input");
  const mentionPop = $("mention-popup");

  function fitDraft() {
    input.style.height = "44px";
    input.style.height = Math.min(220, input.scrollHeight)+"px";
  }

  // Rotation or opening a DM can reflow an existing draft without an input event.
  let draftWidth;
  new ResizeObserver(([entry]) => {
    const width = entry.contentRect.width;
    if (width !== draftWidth && input.value) requestAnimationFrame(fitDraft);
    draftWidth = width;
  }).observe(input);

  function syncComposerState() {
    const empty = input.value.trim().length === 0;
    if (empty) dock.setAttribute("data-empty", "");
    else dock.removeAttribute("data-empty");
    fitDraft();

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
      $("profile-panel").hidePopover();
      window.dispatchEvent(new Event("matrix-operator-changed"));
      input.focus({preventScroll:true});
    });
  }
  $("switch-author")?.addEventListener("click", () => {
    $("pair-modal").hidden = true;
    $("profile-panel").showPopover();
  });
  async function sendDraft() {
    const text = input.value.trim();
    if (!text || input.readOnly || state.accountChanged) return;
    if (!state.viewer || !state.operator) {
      notice.textContent = "Aguardando conexão…";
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
      if (response.status === 401) {
        saveSafeBuffer();
        location.replace("/matrix");
        return;
      }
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
      setTimeout(reloadPage, 220);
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
  if (!$("m-cpu")) return;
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
  if (!$("fork-branches")) return;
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
  const actorPoses = Array.from(state.actors.values()).map((a) => {
    const ax = Number((a.x ?? 0).toFixed(1));
    const ay = Number((a.y ?? 0).toFixed(1));
    const tx = Number((a.target_x ?? ax).toFixed(1));
    const ty = Number((a.target_y ?? ay).toFixed(1));
    return {
      id: a.id,
      x: ax,
      y: ay,
      target_x: tx,
      target_y: ty,
      arrived: Math.hypot(tx - ax, ty - ay) < 2,
      room: a.room || "void",
    };
  });
  return {
    metal_visible: $("metal-card") ? !$("metal-card").hidden : false,
    fork_visible: $("fork-card") ? !$("fork-card").hidden : false,
    office: sessionStorage.getItem("matrix.office") || null,
    cam: { x: Number(state.cam.x.toFixed(1)), y: Number(state.cam.y.toFixed(1)), zoom: Number(state.cam.zoom.toFixed(3)) },
    active_room: state.room,
    active_dm: state.activeConv?.thread || null,
    conv_slider: Boolean(state.convSlider && !$("conv-popover").hidden),
    operator: state.operator || null,
    active_draft_len: ($("composer-input")?.value || "").length,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    canvas: window.VoidField?.middle() || null, // where on the canvas the person is looking
    actors: actorPoses,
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
      const cur = $("metal-card") ? !$("metal-card").hidden : false;
      const want = typeof p.visible === "boolean" ? p.visible : !cur;
      if (want !== cur) $("btn-metal")?.click();
      result = { metal_visible: $("metal-card") ? !$("metal-card").hidden : false };
    } else if (op === "toggle_fork") {
      const cur = $("fork-card") ? !$("fork-card").hidden : false;
      const want = typeof p.visible === "boolean" ? p.visible : !cur;
      if (want !== cur) $("btn-fork")?.click();
      result = { fork_visible: $("fork-card") ? !$("fork-card").hidden : false };
    } else if (op === "toggle_25d") {
      const cur = window.VoidSpatial25D.isEnabled();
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

// A reload would take away what somebody is writing, here or to the copilot.
const writing = () => ["composer-input", "cs-input"].some(id => $(id)?.value.trim()) || Boolean(window.VoidPurposes?.writing());

function reloadPage() {
  saveSafeBuffer();
  if (state.openTermHcId) sessionStorage.setItem("void_reopen_hc", state.openTermHcId);
  location.reload();
}

let loadedAs = null;
let servedBy = Number(document.documentElement.dataset.started) || null; // which start of the server gave this page
// Shows the version. When a change landed since this page was loaded, loads the new page as soon as nobody is writing.
async function showVersion() {
  try {
    const now = await (await fetch("/api/version")).json();
    if (!now.version) return;
    const label = $("void-version");
    label.textContent = `v${now.version}`;
    label.title = now.change ? `${now.change}\n${new Date(now.landed_at).toLocaleString()} · ${now.commit}` : "";
    label.hidden = false;
    loadedAs ??= now.commit;
    // A page that was opened just before a restart may hold files from before and after it.
    servedBy ??= now.started_at;
    if (now.commit !== loadedAs || now.started_at !== servedBy) state.pendingHmrReload = true;
    if (state.pendingHmrReload && !writing()) reloadPage();
  } catch {} // The next look comes in a minute.
}
setInterval(() => { if (!document.hidden) showVersion(); }, 60_000);

function connectMatrixSse() {
  const cid = getUiClientId();
  const es = new EventSource(`/api/matrix/events?client_id=${encodeURIComponent(cid)}`);
  const celebrated = new Set();
  es.onopen = showVersion; // Also after a landing restarted the server.
  es.onerror = () => {
    state.connection = "offline";
    applyActivity([]);
    if (es.readyState === EventSource.CLOSED) {
      fetch("/auth/session").then(r => {
        if (r.status === 401) location.replace("/matrix");
      }).catch(()=>{});
    }
  };
  es.onmessage = (ev) => {
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }
    window.dispatchEvent(new CustomEvent("void-sse-event", { detail: data }));

    if (data.type === "signed_out") {
      es.close();
      location.replace("/matrix");
      return;
    }
    if (data.type === "presence") {
      state.actors = new Map(data.actors.map(a => [a.id,a]));
      syncActorsDom();
      return;
    }
    if (data.type === "ui_cmd") {
      handleUiCommand(data);
      return;
    }
    if (data.type === "init") {
      state.actors.clear();
      for (const a of data.actors || []) state.actors.set(a.id, a);
      historyKey = "";
      state.messages = data.messages || [];
      state.messages.forEach(isNewSpeech);
      state.connection = "live";
      loadViewer(data.viewer);
      syncActorsDom();
      if (typeof fitFleet === "function") fitFleet();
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
      showRoomNotice(presenceLabel(a) + " · Missão cumprida no prazo");
    } else if (data.type === "delivery") {
      const message = state.messages.find(m => m.id === data.id);
      if (message) {
        mergeReceipt(message,data);
        updateConversationPopover();
      }
    } else if (data.type === "message") {
      if (data.actors) {
        state.actors.clear();
        for (const a of data.actors) state.actors.set(a.id, a);
      }
      if (data.message) rememberMessage(data.message);
      // A different client or late reply must not retarget a draft.
      syncActorsDom();
      if (data.message) onSpeech(data.message);
    } else if (data.type === "hmr") {
      if (data.file === "offices/world.json") {
        VoidPlaces.refresh();
        return;
      }
      const badge = $("hmr-badge");
      if (data.cssOnly) {
        badge.textContent = "HMR ↻";
        const link = $("matrix-css");
        link.href = `/matrix/matrix.css?t=${data.ts}`;
        const petCss = $("pet-studio-css");
        if (petCss) petCss.href = `/matrix/pet-studio-void.css?t=${data.ts}`;
        setTimeout(() => { badge.textContent = "LIVE"; }, 600);
      } else {
        // NEVER yank the page out from under a human mid-prompt! Defer until Enter or click!
        if (writing()) {
          saveSafeBuffer();
          state.pendingHmrReload = true;
          badge.textContent = "UPDATE ↻";
          badge.classList.add("pending");
          badge.title = "Matrix update waiting — auto-applies after you send, or click now (your draft is safely saved!)";
        } else {
          badge.textContent = "HMR ↻";
          reloadPage();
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
  if (!area || !panels) return;
  const controls = [$("btn-fork"), $("btn-metal")].filter(Boolean);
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
  $("btn-home-sky")?.addEventListener("click", () => {
    const me = state.actors.get(viewerId());
    const x = me ? me.x : 0;
    const y = me ? me.y : 0;
    const z = state.cam.zoom || 1;
    state.cam.x = -x * z;
    state.cam.y = -y * z;
    applyCamera();
  });
  $("btn-fork-run")?.addEventListener("click", () => runWorldFork(true));
  $("ctx-stale")?.addEventListener("click", () => {
    forkState.stale = !forkState.stale;
    $("ctx-stale").classList.toggle("active", forkState.stale);
    runWorldFork(false);
  });
  $("ctx-tight")?.addEventListener("click", () => {
    forkState.tight = !forkState.tight;
    $("ctx-tight").classList.toggle("active", forkState.tight);
    runWorldFork(false);
  });
  $("btn-fork-rel")?.addEventListener("click", () => {
    forkState.rel = forkState.rel > 0.5 ? 0.35 : 0.91;
    $("btn-fork-rel").textContent = `lookup ${Math.round(forkState.rel * 100)}%`;
    runWorldFork(false);
  });

  $("btn-theme")?.addEventListener("click", () => {
    state.theme = state.theme === "night" ? "day" : "night";
    if (state.theme === "day") document.documentElement.setAttribute("data-theme", "day");
    else document.documentElement.removeAttribute("data-theme");
    $("btn-theme").textContent = state.theme === "night" ? "Luz" : "Noite";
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
  if (squadMenu && filter && list && $("btn-squad")) {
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
          priority:a?.office_zone && a.office_zone === $("office-nav")?.querySelector('[aria-pressed="true"]')?.textContent ? 2 : a ? 1 : 0};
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
  }

  // Clickable deferred HMR pill
  $("hmr-badge").addEventListener("click", () => {
    if (state.pendingHmrReload) {
      reloadPage();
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
  $("btn-pair")?.addEventListener("click", async () => {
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

  function isTypingContext(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || el.isContentEditable) return true;
    if (el.closest(".term-mount, .xterm")) return true;
    return false;
  }

  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || $("builder")?.matches?.(":popover-open") || $("profile-panel")?.matches?.(":popover-open") || $("quick-chat")?.open || e.ctrlKey || e.metaKey || e.altKey) return;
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
        if (e.shiftKey) held.add("shift");
        if (e.key === "Shift") return;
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

  return (now,dt,rp) => {
    if (!state.viewer || state.accountChanged || !rp) return;
    const f = state.actors.get(viewerId());
    if (!f) return;
    const pressed = (key,arrow) => Number(held.has(key) || held.has(arrow));
    const dx = pressed("d","arrowright")-pressed("a","arrowleft");
    const dy = pressed("s","arrowdown")-pressed("w","arrowup");
    const thrust = dx !== 0 || dy !== 0;
    if (thrust) {
      rp.manual = true;
      rp.destination = null;
      rp.warpTo = false;
    }
    if (!rp.manual) return;
    const steps = Math.max(1,Math.ceil(dt*120));
    for (let i=0;i<steps;i++) VoidFlight.thrust(rp,dx,dy,held.has("shift"),dt/steps);
    f.x = f.target_x = rp.x;
    f.y = f.target_y = rp.y;
    const moving = thrust || !!(rp.vx || rp.vy);
    f.status = moving ? "flying" : "in the Matrix";
    rp.manual = moving;

    // Follow the real hull, with a smaller dead zone at warp. Camera motion
    // continues during braking so the ship cannot coast off the screen.
    const cam = state.cam;
    const panel = $("conv-popover").offsetWidth;
    const width = innerWidth-panel;
    const bottom = $("term-sheet").hidden ? innerHeight-120 : $("term-sheet").offsetTop;
    const height = Math.max(120,bottom-80);
    const zone = .27-.2*VoidFlight.warpFactor(rp);
    const follow = (offset,size) => {
      const gap = Math.sign(offset)*Math.max(0,Math.abs(offset)-size*zone);
      return Math.sign(gap)*Math.max(Math.abs(gap)*(1-Math.exp(-dt*18)),Math.abs(offset)-size*.37);
    };
    cam.x -= follow(rp.x*cam.zoom+cam.x+panel/2,width);
    cam.y -= follow(rp.y*cam.zoom+cam.y+innerHeight/2-80-height/2,height);
    applyCamera();

    // Do not open a conversation with every ship flown past at warp.
    if (Math.hypot(rp.vx,rp.vy)<850) {
      let nearest, distance = Infinity;
      for (const a of state.actors.values()) {
        if (a.id === viewerId()) continue;
        const spot = state.renderPos.get(a.id)?.target || a;
        const d = Math.hypot(rp.x-spot.x,rp.y-spot.y);
        if (d < distance) { distance=d; nearest=a; }
      }
      const partner = getConversationPartnerId();
      if (nearest && distance<125 && partner !== nearest.id) {
        if (changeDestination(state.room,directConversation(nearest.id))) syncActorsDom();
      } else if (partner && distance>210) unfocusConversation();
    }
    if (!moving || now-lastSync>120) {
      lastSync = now;
      fetch("/api/matrix/walk", {
        method:"POST", headers:{"Content-Type":"application/json"},
        body:JSON.stringify({id:viewerId(), x:Math.round(rp.x),y:Math.round(rp.y),status:f.status,teleport:true}),
      }).catch(()=>{});
    }
  };
}

/* -------------------- Boot -------------------- */

startFlight();
initPanZoomAndDrag();
initComposer();
initControls();
const flyPilot = initKeyboardMovement();
connectMatrixSse();
window.addEventListener("void-pet-studio-ready", () => { paintPortrait(); syncActorsDom(); });
runWorldFork(false);
pollMetal();
setInterval(pollMetal, 1500);

// Seamlessly reattach live `hc` terminal after <50ms HMR reload!
const reopenHc = sessionStorage.getItem("void_reopen_hc");
if (reopenHc) {
  sessionStorage.removeItem("void_reopen_hc");
  if (!initialDm) setTimeout(() => { if (!state.convSlider && !state.openTermHcId) openHcTerminal(reopenHc, reopenHc); }, 180);
}

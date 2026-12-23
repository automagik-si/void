// Who is here, who is signed in, live terminals, and the server's line to this page. The chat is web/app/src/unit.tsx.
const state = {
  room: "void",
  actors: new Map(),
  activity: new Map(),
  viewer: null,
  operator: null,
  theme: "day",
  pendingHmrReload: false,
  openTermHcId: null,
  termInstance: null,
  termFit: null,
  termWs: null,
};

const $ = (id) => document.getElementById(id);

window.VoidViewer = () => state.viewer;
function viewerId() { return state.viewer?.id || null; }
function viewerKey() { return (state.viewer?.authenticated ? "id:" : "") + viewerId(); }

/** Somebody's face in `target`: how their name begins, then their picture once it is there. */
window.VoidFace = (target, person) => {
  target.textContent = (person.name.normalize("NFC").match(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu) || []).slice(0,2).join("").toUpperCase();
  target.dataset.of = person.picture || "";
  let url;
  try { url = new URL(person.picture); } catch { return; }
  if (url.protocol !== "https:" || url.username || url.password) return;
  const photo = new Image();
  photo.alt = "";
  photo.referrerPolicy = "no-referrer";
  photo.onload = () => { if (target.dataset.of === person.picture) target.replaceChildren(photo); };
  photo.src = url.href;
};

function paintPortrait() {
  const account = state.viewer;
  if (!account) return;
  for (const target of [$("author-pet"), $("profile-photo")]) {
    if (account.authenticated) window.VoidFace(target, account);
    else target.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="4"/><path d="M4 21a8 7 0 0 1 16 0"/></svg>';
  }
}

function setOperator(mode) {
  const account = state.viewer;
  const signedIn = account.authenticated;
  state.operator = mode;
  $("authorship").dataset.mode = signedIn ? mode : "guest";
  $("author-label").textContent = signedIn ? account.name : "My profile";
  $("author-account").textContent = mode === "assisted" ? "Via Desktop Assistant" : "Automagik ID";
  $("profile-name").textContent = signedIn ? account.name : "My profile";
  $("profile-source").textContent = signedIn ? (account.email || "") :
    "Activate Automagik ID to see your profile and photo.";
  $("logout").hidden = !signedIn;
  $("btn-pair").hidden = account.role !== "owner"; // who is invited is the owner's
  $("pair-account").textContent = signedIn ? account.name+" · Automagik ID" : "Sign in with Automagik ID to access your profile.";
  const details = $("profile-details");
  details.replaceChildren();
  if (signedIn) {
    const role = {owner:"Owner", admin:"Admin", collaborator:"Collaborator", guest:"Guest"}[account.role] || account.role;
    const since = Date.parse(account.joinedAt);
    for (const [label,value] of [["Username",account.username],["Access",role],["Signed in",Number.isFinite(since) && new Date(since).toLocaleString("en-US",{dateStyle:"short",timeStyle:"short"})]]) {
      if (!value) continue;
      const dt = document.createElement("dt"), dd = document.createElement("dd");
      dt.textContent = label;
      dd.textContent = value;
      details.append(dt,dd);
    }
  }
  details.hidden = !details.childElementCount;
  paintPortrait();
}

function loadViewer(viewer) {
  if (!viewer?.id) { location.replace("/matrix"); return; }
  const before = state.viewer;
  if (before && (before.id !== viewer.id || before.authenticated !== viewer.authenticated)) return leavePage(); // at once: what stands here is not theirs
  if (before) {
    state.viewer = viewer;
    setOperator(state.operator);
    return;
  }
  state.viewer = viewer;
  if (viewer.role === "visitor") document.body.dataset.visitor = viewer.may; // visit.css: what is not theirs is not shown
  let mode;
  try { mode = sessionStorage.getItem("matrix.operator:"+viewerKey()); } catch {}
  setOperator(viewer.authenticated && mode === "assisted" ? mode : "self");
  window.dispatchEvent(new Event("matrix-viewer-ready"));
}

function presenceLabel(actor) {
  return actor.harness === "herdr-daily" ? actor.name + " · Daily" : actor.name;
}

const activityLabels = { blocked: "Needs your attention", error: "Error" };
// What hc says the actor's terminal is at; "unknown" when the newest word is about another terminal.
function activityOf(actor) {
  if (!actor.hc_id || actor.kind === "human") return "";
  const seat = state.activity.get(actor.id);
  return seat?.hc_id === actor.hc_id ? seat.activity : "unknown";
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
  updateAttention();
  if (seats.length) activityExpiry = setTimeout(()=>applyActivity([]), 8000);
}

addEventListener("visibilitychange", () => { if (!document.hidden) showVersion(); });

// Live terminal

function openHcTerminal(hcId, label) {
  const sheet = $("term-sheet");
  sheet.hidden = false;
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

// UI commands and live events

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
    active_room: state.room,
    active_dm: openThread(),
    conv_slider: Boolean(openThread()),
    operator: state.operator || null,
    active_draft_len: ($("cs-input")?.value || "").length,
    viewport: { w: window.innerWidth, h: window.innerHeight },
    canvas: window.VoidField?.middle() || null, // where on the canvas the person is looking
    actors: actorPoses,
  };
}

// An agent's orders about the chat reach only what the person writes to other people and agents here, not what they write to the copilot or its agents.
const threadOf = (aim) => (aim?.to === "person" ? "dm:" + [viewerId(), aim.id].sort().join(":") : null);
const openThread = () => threadOf(window.VoidUnit?.aim());
/** With whoever the order names, or whoever the open tab is for. */
function conversation({ actor_id, thread }) {
  if (!window.VoidUnit) throw new Error("page_not_ready");
  const wanted = thread || openThread();
  const id = actor_id ? String(actor_id) : [...state.actors.keys()].find((one) => threadOf({ to: "person", id: one }) === wanted);
  const actor = state.actors.get(id);
  if (!actor || id === viewerId()) throw new Error(id ? `unknown_actor:${id}` : "say_who:actor_id");
  return { to: "person", id, title: actor.name };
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
    } else if (op === "toggle_25d") {
      const depth = window.VoidSpatial25D;
      depth.setEnabled(typeof p.enabled === "boolean" ? p.enabled : !depth.isEnabled());
      result = { spatial_25d: depth.isEnabled() };
    } else if (op === "open_dm") {
      const aim = conversation(p);
      window.VoidUnit.go(aim);
      result = { actor_id: aim.id, thread: threadOf(aim), draft: window.VoidUnit.draft(aim) };
    } else if (op === "close_dm") {
      window.VoidUnit?.home();
      result = { conv_slider: false };
    } else if (op === "set_draft" || op === "read_draft") {
      const aim = conversation(p);
      if (p.open_dm) window.VoidUnit.go(aim);
      const draft = window.VoidUnit.draft(aim, op === "set_draft" ? String(p.text ?? "") : undefined);
      result = { room: state.room, thread: threadOf(aim), draft, unsent: true, active_in_composer: threadOf(aim) === openThread() };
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
const writing = () => Boolean($("cs-input")?.value.trim() || document.querySelector("#void-room input")?.value.trim()) || Boolean(window.VoidPurposes?.writing());

function leavePage() {
  if (state.openTermHcId) sessionStorage.setItem("void_reopen_hc", state.openTermHcId);
  if (!window.VoidUpdate?.leave()) location.reload();
}
// A page that leaves while the server restarts ends at an error, and nothing brings it back. So it stays until the server
// has answered twice in a row, and its files have been still for a moment: a landing changes them first and then restarts it.
const going = { on: false, pressed: false, good: 0, stirred: 0 }; // pressed: the person asked for it, also with words half written
const answers = () => fetch("/health", { cache: "no-store", signal: AbortSignal.timeout(2000) }).then((r) => r.status < 500, () => false);
async function reloadPage(pressed = false) {
  going.pressed ||= pressed;
  if (pressed) window.dispatchEvent(new CustomEvent("void-restarts")); // answered at once
  if (going.on) return;
  Object.assign(going, { on: true, good: 0 });
  for (;;) {
    const ok = await answers();
    going.good = ok ? going.good + 1 : 0;
    if (going.good >= 2 && Date.now() - going.stirred >= 1200) break;
    if (!ok) window.dispatchEvent(new CustomEvent("void-restarts"));
    await new Promise((go) => setTimeout(go, 400));
  }
  if (going.pressed || !writing()) return leavePage();
  going.on = false; // somebody began to write meanwhile
  state.pendingHmrReload = true;
  showVersion();
}
let looking = 0;
function reloadWhenQuiet() { looking ||= setInterval(() => { if (!writing()) reloadPage(); }, 1500); }

let loadedAs = null;
let servedBy = Number(document.documentElement.dataset.started) || null; // which start of the server gave this page
// Asks for the version, which update.js shows. When a change landed since this page was loaded, loads the new page as soon as nobody is writing.
async function showVersion() {
  try {
    const now = await (await fetch("/api/version")).json();
    if (!now.version) return;
    loadedAs ??= now.commit;
    // A page that was opened just before a restart may hold files from before and after it.
    servedBy ??= now.started_at;
    if (now.commit !== loadedAs || now.started_at !== servedBy) state.pendingHmrReload = true;
    if (state.pendingHmrReload && !writing()) { void reloadPage(); return; }
    if (state.pendingHmrReload) reloadWhenQuiet();
    window.dispatchEvent(new CustomEvent("void-version", { detail: { ...now, waits: now.commit !== loadedAs } }));
  } catch {} // The next look comes in a minute.
}
setInterval(() => { if (!document.hidden) showVersion(); }, 60_000);

// The line to the server. A phone that slept, or changed its network, holds a dead one that says nothing: the server's beat (each 15 s) tells.
const line = { es: null, heardAt: 0, beats: false, tries: 0, later: 0 };
const silent = (ms) => line.beats && Date.now() - line.heardAt > ms;
setInterval(() => { if (!document.hidden && silent(40_000)) connectMatrixSse(); }, 5000);
addEventListener("visibilitychange", () => { if (!document.hidden && line.es && (silent(20_000) || line.es.readyState === EventSource.CLOSED)) connectMatrixSse(); });
addEventListener("online", () => { if (line.es) connectMatrixSse(); });

function connectMatrixSse() {
  const cid = getUiClientId();
  clearTimeout(line.later);
  line.es?.close();
  const es = line.es = new EventSource(`/api/matrix/events?client_id=${encodeURIComponent(cid)}`);
  const heard = () => { line.heardAt = Date.now(); };
  heard();
  es.onopen = () => { heard(); line.tries = 0; return showVersion(); }; // Also after a landing restarted the server.
  es.addEventListener?.("beat", () => { heard(); line.beats = true; });
  es.onerror = () => {
    applyActivity([]);
    if (es !== line.es) return;
    going.good = 0;
    window.dispatchEvent(new CustomEvent("void-away"));
    // A browser tries again by itself, but not after an answer that is no line, as from who stands in front of a Void that restarts.
    if (es.readyState !== EventSource.CLOSED) return;
    line.later = setTimeout(connectMatrixSse, Math.min(15_000, 1000 * 2 ** line.tries++));
    fetch("/auth/session").then(r => {
      if (r.status === 401 || r.status === 403) location.replace("/matrix");
    }).catch(()=>{});
  };
  es.onmessage = (ev) => {
    heard();
    let data;
    try { data = JSON.parse(ev.data); } catch { return; }
    window.dispatchEvent(new CustomEvent("void-sse-event", { detail: data }));

    if (data.type === "signed_out") {
      es.close();
      line.es = null;
      location.replace(state.viewer?.role === "visitor" ? "/front" : "/matrix"); // a visit ends at the door
      return;
    }
    if (data.type === "presence") {
      state.actors = new Map(data.actors.map(a => [a.id,a]));
      updateAttention();
      return;
    }
    if (data.type === "ui_cmd") {
      handleUiCommand(data);
      return;
    }
    if (data.type === "init") {
      state.actors.clear();
      for (const a of data.actors || []) state.actors.set(a.id, a);
      loadViewer(data.viewer);
      updateAttention();
    } else if (data.type === "actor" && data.actor) {
      state.actors.set(data.actor.id, data.actor);
      updateAttention();
    } else if (data.type === "activity") {
      applyActivity(data.seats);
    } else if (data.type === "message" && data.actors) {
      state.actors = new Map(data.actors.map(a => [a.id,a]));
      updateAttention();
    } else if (data.type === "updating") {
      going.good = 0;
    } else if (data.type === "hmr") {
      going.stirred = Date.now();
      const badge = $("hmr-badge");
      if (data.cssOnly) {
        badge.textContent = "HMR ↻";
        const link = $("matrix-css");
        link.href = `/matrix/matrix.css?t=${data.ts}`;
        setTimeout(() => { badge.textContent = "LIVE"; }, 600);
      } else {
        // NEVER yank the page out from under a human mid-prompt! Defer until Enter or click!
        if (writing()) {
          state.pendingHmrReload = true;
          badge.textContent = "UPDATE ↻";
          badge.classList.add("pending");
          badge.title = "Matrix update waiting — auto-applies after you send, or click now (your draft is safely saved!)";
          showVersion();
          reloadWhenQuiet();
        } else {
          badge.textContent = "HMR ↻";
          reloadPage();
        }
      }
    }
  };
}

function initControls() {
  const setTheme = (theme) => {
    state.theme = theme;
    if (state.theme === "day") document.documentElement.setAttribute("data-theme", "day");
    else document.documentElement.removeAttribute("data-theme");
    $("btn-theme").textContent = state.theme === "night" ? "Day" : "Night";
  };
  try { if (localStorage.getItem("void.theme") === "night") setTheme("night"); } catch {}
  $("btn-theme")?.addEventListener("click", () => {
    setTheme(state.theme === "night" ? "day" : "night");
    try { localStorage.setItem("void.theme", state.theme); } catch {} // the page opens in it next time (phone-app.js)
  });

  // Clickable deferred HMR pill
  $("hmr-badge").addEventListener("click", () => {
    if (state.pendingHmrReload) {
      reloadPage(true);
    }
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
          ${a.paired ? "Automagik ID linked" : "Automagik ID unlinked"}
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
    out.hidden = true;
    if (await window.VoidPeople?.invite().catch(() => false)) return; // for one person, at the private address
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

function initShortcuts() {
  function isTypingContext(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || el.isContentEditable) return true;
    if (el.closest(".term-mount, .xterm")) return true;
    return false;
  }

  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || $("profile-panel")?.matches?.(":popover-open") || e.ctrlKey || e.metaKey || e.altKey || isTypingContext(document.activeElement) || e.key !== "/") return;
    e.preventDefault();
    $("cs-input")?.focus();
  });
}

initControls();
initShortcuts();
// Its first news says who is here and who looks, once. Every script that hears it has to be there before it comes.
addEventListener("DOMContentLoaded", connectMatrixSse);

// Reattach a live terminal after reload.
const reopenHc = sessionStorage.getItem("void_reopen_hc");
if (reopenHc) {
  sessionStorage.removeItem("void_reopen_hc");
  setTimeout(() => { if (!state.openTermHcId) openHcTerminal(reopenHc, reopenHc); }, 180);
}

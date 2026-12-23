// Rooms, conversations and live terminals.
const state = {
  room: "void",
  actors: new Map(),
  activity: new Map(),
  messages: [],
  connection: "loading",
  activeConv: null,
  viewer: null,
  operator: null,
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

window.VoidViewer = () => state.viewer;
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
  $("author-label").textContent = signedIn ? account.name : "My profile";
  $("author-account").textContent = mode === "assisted" ? "Via Desktop Assistant" : "Automagik ID";
  $("profile-name").textContent = signedIn ? account.name : "My profile";
  $("profile-source").textContent = signedIn ? (account.email || "") :
    "Activate Automagik ID to see your profile and photo.";
  $("logout").hidden = !signedIn;
  $("pair-account").textContent = signedIn ? account.name+" · Automagik ID" : "Sign in with Automagik ID to access your profile.";
  const details = $("profile-details");
  details.replaceChildren();
  if (signedIn) {
    const role = {owner:"Owner", collaborator:"Collaborator", guest:"Guest"}[account.role] || account.role;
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
    $("composer-dock").querySelector(".send-notice").textContent = "The account changed. Save your draft and reload.";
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
    if (d.room) state.room = d.room;
    if (d.activeConv && [d.activeConv.a,d.activeConv.b].includes(viewerId())) state.activeConv = d.activeConv;
    state.convSlider = Boolean(d.convSlider && state.activeConv);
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
function changeDestination(room, conversation) {
  const input = $("composer-input");
  const key = (r, c, author) => "matrix.draft:" + JSON.stringify([r, c?.thread || null, viewerKey(),author]);
  const before = key(state.room, state.activeConv,state.operator);
  const after = key(room, conversation,state.operator);
  if (before === after) return true;
  const notice = $("composer-dock").querySelector(".send-notice");
  if (input.readOnly || state.recording) {
    if (state.recording) notice.textContent = "Stop recording before switching conversations.";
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
    notice.textContent = "Could not save your draft in this tab.";
    return false;
  }
  if (room !== state.room && $("room-stream")) $("room-stream").textContent = "";
  state.room = room;
  state.activeConv = conversation;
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
  refreshConversation();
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

function unfocusConversation() {
  if (!changeDestination(state.room, null)) return;
  closeRightSlider();
  fetch("/api/matrix/unfocus", { method: "POST" }).catch(() => {});
}

function roomLabel() {
  return "#" + state.room;
}

function presenceLabel(actor) {
  return actor.harness === "herdr-daily" ? actor.name + " · Daily" : actor.name;
}

function remoteSeat(actor) {
  return Boolean(actor?.hc_id?.includes("/"));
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
  updateConversationPopover();
  updateAttention();
  if (seats.length) activityExpiry = setTimeout(()=>applyActivity([]), 8000);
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
      ? "Matrix only"
      : innerWidth <= 1120 ? "Message…" : `Message to ${presenceLabel(partner)}…`;
  } else if (window.VoidCopilot?.get?.()) {
    const c = window.VoidCopilot.get();
    chip.textContent = c.name;
    chip.title = `Copilot: ${c.name} (click to switch)`;
    chip.classList.remove("dm");
    $("composer-input").placeholder = `Talk to ${c.name}…`;
  } else {
    chip.textContent = roomLabel();
    chip.title = "Room · " + roomLabel();
    chip.classList.remove("dm");
    $("composer-input").placeholder = `Write in ${roomLabel()} or mention an agent…`;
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
  if (message.thread === "room:" + state.room) {
    showRoomNotice((message.sender_name || message.sender_id) + " · " + message.text);
  }
}

function refreshConversation() {
  updateAttention();
  updateConversationPopover();
  updateTargetChip();
}

function getConversationPartnerId() {
  if (!state.activeConv) return null;
  return state.activeConv.a === viewerId() ? state.activeConv.b : state.activeConv.a;
}

const deliveryLabels = {
  pending: "Message saved · sending to the session…",
  queued: "Queued · a terminal draft may delay delivery. Please don’t resend.",
  unconfirmed: "Delivery unconfirmed · check the session before resending.",
  delivered: "Delivered to the session · the reply will appear here",
  replied: "Replied in this conversation",
  failed: "Terminal delivery failed",
  timeout: "No reply yet",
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
  const seat = !partner.hc_id ? "No terminal" : remote ? "Remote terminal" : "Local terminal · "+partner.hc_id;
  $("conv-id").textContent = [roomLabel(), seat].join(" · ");
  const expBtn = $("btn-expand-term");
  expBtn.hidden = remote || !partner.hc_id;
  expBtn.title = expBtn.hidden ? "" : `Open terminal (${partner.hc_id})`;
  let notice = $("remote-seat-info");
  if (!notice) {
    notice = document.createElement("div");
    notice.id = "remote-seat-info";
    $("conv-feed").before(notice);
  }
  notice.hidden = !!partner.hc_id && !remote;
  notice.textContent = remote
    ? "Read messages in Matrix. They aren’t sent to the remote terminal."
    : "Messages stay in Matrix. They aren’t sent to this terminal.";

  const thread = state.activeConv.thread;
  const selected = JSON.stringify([state.room,thread]);
  if (selected !== historyKey && !checkingHistory) {
    historyKey = selected;
    checkConversation();
  }
  const msgs = state.messages.filter(m => m.room === state.room && m.thread === thread).slice(-50);
  const feed = $("conv-feed");
  feed.setAttribute("role", "log");
  feed.setAttribute("aria-label", "Conversation");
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
    const author = m.assisted_by ? m.assisted_by+" · assisted by "+m.sender_name : m.sender_name;
    meta.textContent = [author, m.account_source === "local" ? "local" : m.account_source === "automagik" ? "Automagik ID" : "", m.time].filter(Boolean).join(" · ");
    div.append(meta, m.text);
    if (deliveryLabels[m.delivery]) {
      const receipt = document.createElement("div");
      receipt.className = "msg-receipt";
      receipt.dataset.delivery = m.delivery;
      receipt.textContent = remote && m.delivery === "failed" && m.target_agent === partner.id
        ? "Saved in Matrix · no automatic delivery"
        : (m.delivery === "timeout" && m.delivered_at ? "Delivered · " : "") + deliveryLabels[m.delivery];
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
  feed.scrollTop = follow ? feed.scrollHeight : previousTop;
}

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

// Message composer, dictation and mentions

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
  async function sendDraft() {
    const text = input.value.trim();
    if (!text || input.readOnly || state.accountChanged) return;
    if (!state.viewer || !state.operator) {
      notice.textContent = "Waiting for connection…";
      return;
    }
    const room = state.room;
    const dm = state.activeConv?.thread;
    const hasMention = /(?:^|\s)@[a-zA-Z0-9_-]+/.test(text);
    const thread = dm || (hasMention ? null : `room:${room}`);
    input.readOnly = true;
    $("btn-send").disabled = true;
    notice.textContent = "Sending…";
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
        notice.textContent = "The account or conversation changed. Your draft was saved. Reload the page.";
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
      refreshConversation();
      saveSafeBuffer();
    } catch {
      notice.textContent = "Send unconfirmed. Check the conversation before trying again.";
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
    if (notice.textContent.startsWith("Stop recording")) notice.textContent = "";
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
    } else if (op === "toggle_25d") {
      const depth = window.VoidSpatial25D;
      depth.setEnabled(typeof p.enabled === "boolean" ? p.enabled : !depth.isEnabled());
      result = { spatial_25d: depth.isEnabled() };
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
      refreshConversation();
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
      state.connection = "live";
      loadViewer(data.viewer);
      refreshConversation();
    } else if (data.type === "actor" && data.actor) {
      state.actors.set(data.actor.id, data.actor);
      refreshConversation();
    } else if (data.type === "activity") {
      applyActivity(data.seats);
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
      refreshConversation();
      if (data.message) onSpeech(data.message);
    } else if (data.type === "hmr") {
      const badge = $("hmr-badge");
      if (data.cssOnly) {
        badge.textContent = "HMR ↻";
        const link = $("matrix-css");
        link.href = `/matrix/matrix.css?t=${data.ts}`;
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

function initControls() {
  $("btn-theme")?.addEventListener("click", () => {
    state.theme = state.theme === "night" ? "day" : "night";
    if (state.theme === "day") document.documentElement.setAttribute("data-theme", "day");
    else document.documentElement.removeAttribute("data-theme");
    $("btn-theme").textContent = state.theme === "night" ? "Day" : "Night";
  });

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

function initConversationShortcuts() {
  function isTypingContext(el) {
    if (!el) return false;
    const tag = el.tagName;
    if (tag === "TEXTAREA" || tag === "INPUT" || tag === "SELECT" || el.isContentEditable) return true;
    if (el.closest(".term-mount, .xterm")) return true;
    return false;
  }

  window.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing || $("profile-panel")?.matches?.(":popover-open") || e.ctrlKey || e.metaKey || e.altKey) return;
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
    } else if (e.key === "Escape" && document.activeElement === $("composer-input")) {
      $("composer-input").blur();
    }
  });
}

initComposer();
initControls();
initConversationShortcuts();
connectMatrixSse();

// Reattach a live terminal after reload.
const reopenHc = sessionStorage.getItem("void_reopen_hc");
if (reopenHc) {
  sessionStorage.removeItem("void_reopen_hc");
  if (!initialDm) setTimeout(() => { if (!state.convSlider && !state.openTermHcId) openHcTerminal(reopenHc, reopenHc); }, 180);
}

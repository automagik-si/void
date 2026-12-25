/**
 * The Workbench (`Ctrl+Shift+B`): the terminals that are running now, beside the chat.
 *
 * - Its tabs are the copilot's terminal and those of live purposes. They come and go with them.
 * - Below them, in a group of their own, the owner's other running `hc` terminals, by label, with a filter.
 *   None is attached until picked. The bridge gives the list and the terminals to the signed-in owner only.
 * - It takes only free space: the chat moves over (workbench.css), and what is still in the way is cut off the panel.
 * - Dock left / right, the whole width above the chat, drag to resize, two panes at once.
 */
(() => {
  // ---- Pure: which terminals, and where the panel goes ----
  const LIVE = new Set(["starting", "working", "waiting"]);
  const EMPTY = "No terminal is running now.";
  const PICK = "Pick a terminal above.";
  const NOT_OWNER = "Only the owner can open terminals.";
  const NO_MATCH = "No terminal matches.";
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  /** The terminals to show: [{ id, title }], the copilot's first, each purpose by its title. */
  function running(copilot, purposes, gone = new Set()) {
    const list = [];
    const add = (id, title) => { if (id && !gone.has(id) && !list.some((t) => t.id === id)) list.push({ id, title }); };
    add(copilot?.hc_id, copilot?.name || "Copilot");
    for (const p of purposes || []) if (LIVE.has(p?.status)) add(p.hc_id, String(p.title || p.goal || "").replace(/\s+/g, " ").trim() || "Purpose");
    return list;
  }

  /** The other running terminals: those of `terminals` ([{ id, label }]) that have no tab in `shown`, by label. */
  function others(terminals, shown, gone = new Set()) {
    const taken = new Set([...shown.map((t) => t.id), ...gone]);
    const list = [];
    for (const t of terminals || []) {
      if (!t?.id || taken.has(t.id)) continue;
      taken.add(t.id);
      list.push({ id: t.id, title: t.label || t.id, other: true });
    }
    return list.sort((a, b) => a.title.localeCompare(b.title) || a.id.localeCompare(b.id));
  }

  /** Those with every word typed in their label or id. */
  function matching(terms, typed) {
    const words = String(typed || "").toLowerCase().split(/\s+/).filter(Boolean);
    return terms.filter((t) => words.every((w) => `${t.title} ${t.id}`.toLowerCase().includes(w)));
  }

  /**
   * Where the panel wants to be, and the room it leaves for the chat. "side": next to each other. "stack": the panel
   * above, the chat below, on a phone held upright or at full width.
   */
  function plan(view, { dock = "left", width = null } = {}) {
    const top = 72;
    if (dock === "full" || (view.w < 780 && view.h >= 480)) {
      const m = view.w < 780 ? 8 : 16;
      return { mode: "stack", panel: { left: m, top, right: view.w - m, bottom: view.h - m } };
    }
    const m = 16, w = clamp(width ?? Math.min(640, view.w * 0.48), 240, Math.max(240, view.w - 3 * m - 320));
    const left = dock === "right" ? view.w - m - w : m;
    const room = view.w - w - 3 * m, from = dock === "right" ? m : 2 * m + w;
    return {
      mode: "side",
      panel: { left, top, right: left + w, bottom: view.h - m },
      chat: { middle: from + room / 2, width: room },
    };
  }

  /** The largest part of the panel that touches none of `taken`. */
  function cut(panel, taken, gap = 12) {
    let r = { ...panel };
    const area = (a) => Math.max(0, a.right - a.left) * Math.max(0, a.bottom - a.top);
    for (const b of taken) {
      if (b.left >= r.right || b.right <= r.left || b.top >= r.bottom || b.bottom <= r.top) continue;
      r = [
        { ...r, bottom: b.top - gap }, { ...r, top: b.bottom + gap },
        { ...r, right: b.left - gap }, { ...r, left: b.right + gap },
      ].reduce((best, a) => (area(a) > area(best) ? a : best));
    }
    return { left: r.left, top: r.top, right: Math.max(r.left, r.right), bottom: Math.max(r.top, r.bottom) };
  }

  window.VoidWorkbenchCore = { EMPTY, PICK, NOT_OWNER, NO_MATCH, running, others, matching, plan, cut };
  if (typeof document === "undefined") return;

  const FONT_STACK = '"JetBrainsMono Nerd Font", "MesloLGS NF", "FiraCode Nerd Font", "IBM Plex Mono", "Ubuntu Sans Mono", monospace';

  let root = null;
  let tabsEl = null;
  let panesEl = null;
  let emptyEl = null;
  let groupEl = null;
  let filterEl = null;
  let othersEl = null;
  let noMatchEl = null;
  let splitBtn = null;
  let splitMode = true;
  let dockMode = "left"; // left | right | full
  let userWidth = null;
  let activeId = null;
  let wanted = null; // asked for before the list that has it was here
  let drawn = "";
  let purposes = [];
  let hcTerminals = []; // every running one, as the bridge last told the owner
  let notOwner = false; // the bridge refused this person
  let asking = false;
  const gone = new Set(); // terminals that turned out to be closed, whatever the list says
  const sessions = new Map(); // id -> { id, title, term, fit, ws, mountEl, paneEl, ro }

  // Words from agents only ever go in as text.
  function make(tag, className, text = "", title = "") {
    const e = document.createElement(tag);
    e.className = className;
    if (text) e.textContent = text;
    if (title) e.title = title;
    if (tag === "button") e.type = "button";
    return e;
  }
  const isOpen = () => Boolean(root && !root.hidden);
  const list = () => (notOwner ? [] : running(window.VoidCopilot?.get?.(), purposes, gone));
  const all = () => {
    const main = list();
    return [...main, ...others(hcTerminals, main, gone)];
  };

  function ensureUi() {
    if (root) return;
    root = make("section", "");
    root.id = "void-workbench";
    root.hidden = true;
    root.setAttribute("aria-label", "Workbench");
    const bar = make("div", "wb-bar"), controls = make("div", "wb-controls");
    tabsEl = make("div", "wb-tabs");
    panesEl = make("div", "wb-panes");
    emptyEl = make("p", "wb-empty", EMPTY);
    emptyEl.setAttribute("role", "status");
    splitBtn = make("button", "wb-btn on", "Split", "Show two terminals at once");
    const sideBtn = make("button", "wb-btn wb-side", "⇄", "Dock left / right");
    const fullBtn = make("button", "wb-btn wb-full", "⤢", "Use the whole width above the chat");
    const closeBtn = make("button", "wb-btn", "×", "Close (Ctrl+Shift+B)");
    const handle = make("div", "wb-resize-handle");
    groupEl = make("div", "wb-others");
    groupEl.hidden = true;
    groupEl.setAttribute("role", "group");
    groupEl.setAttribute("aria-label", "Other terminals");
    const head = make("div", "wb-others-head");
    filterEl = make("input", "wb-filter");
    filterEl.type = "search";
    filterEl.placeholder = "Type to filter";
    filterEl.setAttribute("aria-label", "Filter the other terminals");
    filterEl.addEventListener("input", showOthers);
    filterEl.addEventListener("keydown", (e) => {
      if (e.key !== "Enter") return;
      const [first] = matching(all().filter((t) => t.other), filterEl.value);
      if (first) openTab(first.id);
    });
    head.append(make("span", "wb-others-name", "Other terminals"), filterEl);
    othersEl = make("div", "wb-others-list");
    noMatchEl = make("p", "wb-no-match", NO_MATCH);
    groupEl.append(head, othersEl, noMatchEl);
    controls.append(splitBtn, sideBtn, fullBtn, closeBtn);
    bar.append(tabsEl, controls);
    root.append(bar, groupEl, emptyEl, panesEl, handle);
    document.body.append(root);

    splitBtn.onclick = () => {
      splitMode = !splitMode;
      splitBtn.classList.toggle("on", splitMode);
      showPanes();
    };
    sideBtn.onclick = () => { dockMode = dockMode === "left" ? "right" : "left"; layout(); };
    fullBtn.onclick = () => { dockMode = dockMode === "full" ? "left" : "full"; layout(); };
    closeBtn.onclick = closeWorkbench;

    let resizing = false;
    handle.addEventListener("pointerdown", (e) => {
      resizing = true;
      handle.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    handle.addEventListener("pointermove", (e) => {
      if (!resizing) return;
      userWidth = dockMode === "right" ? window.innerWidth - e.clientX - 16 : e.clientX - 16;
      layout();
    });
    for (const end of ["pointerup", "pointercancel"]) handle.addEventListener(end, () => { resizing = false; });

    window.addEventListener("resize", layout);
    new MutationObserver(layout).observe(document.body, { attributeFilter: ["class"] });
    // A terminal opened from a card takes the same place, so only one of the two is there.
    const sheet = document.getElementById("term-sheet");
    if (sheet) new MutationObserver(() => { if (!sheet.hidden) closeWorkbench(); }).observe(sheet, { attributeFilter: ["hidden"] });

    const topActions = document.querySelector(".top-actions");
    if (topActions) {
      const btn = make("button", "quiet-pill", "Workbench", "The terminals running now (Ctrl+Shift+B)");
      btn.id = "btn-workbench";
      btn.onclick = () => toggleWorkbench();
      topActions.prepend(btn);
    }
  }

  // ---- Its place ----
  let strip = null;
  const chatSize = new ResizeObserver(() => layout());
  function layout() {
    if (!root) return;
    const body = document.body;
    if (root.hidden) { delete body.dataset.workbench; return; }
    const now = document.getElementById("copilot-strip"); // made by copilot.js when there is a chat
    if (now && now !== strip) { strip = now; chatSize.observe(strip); }

    const p = plan({ w: window.innerWidth, h: window.innerHeight }, { dock: dockMode, width: userWidth });
    if (p.chat) {
      body.style.setProperty("--wb-chat-middle", `${p.chat.middle}px`);
      body.style.setProperty("--wb-chat-width", `${p.chat.width}px`);
    }
    if (body.dataset.workbench !== p.mode) body.dataset.workbench = p.mode;
    root.classList.toggle("dock-right", dockMode === "right");
    root.classList.toggle("stacked", p.mode === "stack");

    // Measured after the chat moved over: whatever it is really covering stays free.
    const taken = [strip]
      .filter((e) => e && !e.hidden).map((e) => e.getBoundingClientRect()).filter((r) => r.width && r.height);
    const r = cut(p.panel, taken);
    Object.assign(root.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.right - r.left}px`, height: `${r.bottom - r.top}px` });
    root.classList.toggle("no-room", r.bottom - r.top < 40 || r.right - r.left < 80);
    showPanes();
  }

  function attachPty(sess) {
    if (typeof Terminal === "undefined" || typeof FitAddon === "undefined") {
      sess.mountEl.textContent = "xterm.js not loaded";
      return;
    }
    const term = new Terminal({
      cursorBlink: true,
      fontFamily: FONT_STACK,
      fontSize: 13,
      lineHeight: 1.24,
      scrollback: 5000,
      theme: {
        background: "#0b0d12",
        foreground: "#ebe6da",
        cursor: "#d9b45a",
        selectionBackground: "rgba(106, 210, 248, 0.28)",
      },
      ...(!sess.id && { cursorBlink: false, cursorInactiveStyle: "none", disableStdin: true }),
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(sess.mountEl);

    // Native Ctrl+Shift+C copy & Ctrl+Shift+V paste inside xterm (zero focus traps!)
    term.attachCustomKeyEventHandler((ev) => {
      if (!sess.id && !(ev.ctrlKey && ev.shiftKey)) { // nobody reads what is typed: the keys move through it, and Tab leaves
        const pages = { PageUp: -1, PageDown: 1 }[ev.key], lines = { ArrowUp: -1, ArrowDown: 1 }[ev.key];
        if (ev.type !== "keydown" || !(pages || lines || ev.key === "Home" || ev.key === "End")) return false;
        if (pages) term.scrollPages(pages); else if (lines) term.scrollLines(lines); else if (ev.key === "Home") term.scrollToTop(); else term.scrollToBottom();
        ev.preventDefault();
        return false;
      }
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyC") {
        const sel = term.getSelection();
        if (sel) navigator.clipboard?.writeText(sel).catch(() => {});
        return false;
      }
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyV") {
        navigator.clipboard?.readText().then((t) => {
          if (t && sess.ws?.readyState === WebSocket.OPEN) sess.ws.send(t);
        }).catch(() => {});
        return false;
      }
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyB") return false; // the page's own listener answers it
      return true;
    });

    const fitAndResize = () => {
      if (!sess.mountEl.offsetParent) return; // not on screen
      try {
        fit.fit();
        if (sess.ws?.readyState === WebSocket.OPEN) {
          sess.ws.send(JSON.stringify({ type: "resize", cols: term.cols, rows: term.rows }));
        }
      } catch {}
    };

    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const connectWs = () => {
      const cols = term.cols || 96;
      const rows = term.rows || 24;
      const ws = new WebSocket(`${proto}//${location.host}/ws/hc/${encodeURIComponent(sess.id)}?cols=${cols}&rows=${rows}`);
      ws.binaryType = "arraybuffer";
      let openedAt = 0;
      ws.onopen = () => { openedAt = Date.now(); setTimeout(fitAndResize, 60); };
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") term.write(ev.data);
        else term.write(new Uint8Array(ev.data));
      };
      ws.onclose = () => {
        if (sess.closed) return;
        // Opened and shut at once, again and again: that terminal is gone. Never opened: Void is restarting.
        if (openedAt) sess.fails = Date.now() - openedAt < 2000 ? (sess.fails || 0) + 1 : 0;
        if (sess.fails >= 3 && sess.onGone) { sess.onGone(); return; }
        setTimeout(() => { if (!sess.closed) connectWs(); }, 1500);
      };
      sess.ws = ws;
    };

    term.onData((data) => {
      if (sess.ws?.readyState === WebSocket.OPEN) sess.ws.send(data);
    });

    // xterm follows a wheel and not a finger. What a program shows on a screen of its own moves only when the program is told.
    let finger = null, rest = 0;
    sess.mountEl.addEventListener("touchstart", (e) => { finger = e.touches.length === 1 ? e.touches[0].clientY : null; rest = 0; }, { passive: true });
    sess.mountEl.addEventListener("touchmove", (e) => {
      if (finger === null || !sess.mountEl.clientHeight) return;
      e.preventDefault();
      const { clientX, clientY } = e.touches[0], row = sess.mountEl.clientHeight / term.rows;
      rest += finger - clientY;
      finger = clientY;
      const lines = Math.trunc(rest / row);
      if (!lines) return;
      rest -= lines * row;
      if (term.buffer.active.type === "normal" && term.modes.mouseTrackingMode === "none") term.scrollLines(lines);
      else for (let i = 0; i < Math.abs(lines); i++) term.element.querySelector(".xterm-screen").dispatchEvent(new WheelEvent("wheel", { deltaY: Math.sign(lines), deltaMode: 1, clientX, clientY, bubbles: true, cancelable: true }));
    }, { passive: false });

    let settle = 0; // the chat grows while it is written: one resize at its end, not one for each line
    const ro = new ResizeObserver(() => { clearTimeout(settle); settle = setTimeout(fitAndResize, 80); });
    ro.observe(sess.mountEl);

    sess.term = term;
    sess.fit = fit;
    sess.ro = ro;
    sess.fitAndResize = fitAndResize;
    if (sess.id) connectWs(); else fitAndResize();
  }

  function detachPty(sess) {
    sess.closed = true;
    try { sess.ro?.disconnect(); } catch {}
    try { sess.ws?.close(); } catch {}
    try { sess.term?.dispose(); } catch {}
  }

  /** By finger a terminal is watched first: the keyboard would cover half of it. A press in it brings the keyboard. */
  const byFinger = matchMedia("(pointer: coarse)");
  const hold = (sess) => ({ focus: () => { if (!byFinger.matches) sess.term?.focus(); }, toEnd: () => sess.term?.scrollToBottom(), close: () => detachPty(sess) });
  /** A live terminal inside any element, such as the chat. */
  function mountTerminal(mountEl, hcId) {
    const sess = { id: hcId, mountEl };
    attachPty(sess);
    return hold(sess);
  }

  /** The same terminal with no program in it: the page prints on `term`, and nobody can type. */
  function mountScreen(mountEl, label) {
    const sess = { mountEl };
    attachPty(sess);
    sess.term.write("\x1b[?25l"); // no cursor
    sess.term.textarea.readOnly = true;
    sess.term.textarea.setAttribute("aria-label", label);
    return { term: sess.term, ...hold(sess) };
  }

  // ---- Tabs and panes ----
  function tab(t) {
    const b = make("button", `wb-tab${t.id === activeId ? " active" : ""}`, t.title, t.other ? `${t.title} (${t.id})` : t.title);
    b.setAttribute("aria-pressed", String(t.id === activeId));
    b.onclick = () => openTab(t.id);
    return b;
  }

  function showOthers() {
    const rest = all().filter((t) => t.other);
    const found = matching(rest, filterEl.value);
    othersEl.replaceChildren(...found.map(tab));
    noMatchEl.hidden = found.length > 0;
    groupEl.hidden = !rest.length;
  }

  /** Makes the tabs match what is running. */
  function sync() {
    if (!isOpen()) return;
    const terms = all(), main = terms.filter((t) => !t.other);
    if (terms.some((t) => t.id === wanted)) { activeId = wanted; wanted = null; }
    // Another terminal is attached only when picked: attaching resizes it under whoever is using it.
    if (!terms.some((t) => t.id === activeId)) activeId = main[0]?.id || null;
    const look = JSON.stringify([terms, activeId, notOwner]);
    if (look !== drawn) {
      for (const sess of [...sessions.values()]) if (!terms.some((t) => t.id === sess.id)) drop(sess);
      drawn = look;
      tabsEl.replaceChildren(...main.map(tab));
      showOthers();
      emptyEl.textContent = notOwner ? NOT_OWNER : terms.length ? PICK : EMPTY;
      emptyEl.hidden = Boolean(activeId);
      panesEl.hidden = !activeId;
      splitBtn.hidden = !activeId || !main.some((t) => t.id !== activeId);
    }
    layout();
  }

  function showPanes() {
    const terms = all();
    const active = terms.find((t) => t.id === activeId);
    // The second pane is the copilot's or a purpose's, never one nobody picked.
    const other = active && splitMode && root.offsetHeight >= 360 ? terms.find((t) => !t.other && t !== active) : null;
    const shown = terms.filter((t) => t === active || t === other);
    for (const t of shown) if (!sessions.has(t.id)) attach(t);
    for (const sess of sessions.values()) { sess.paneEl.hidden = !shown.some((t) => t.id === sess.id); sess.paneEl.classList.toggle("picked", sess.id === activeId); }
    panesEl.classList.toggle("split-2", shown.length > 1);
  }

  function attach({ id, title }) {
    const paneEl = make("div", "wb-pane"), head = make("div", "wb-pane-head"), mountEl = make("div", "wb-term-mount");
    head.append(make("span", "wb-pane-name", title, title), make("span", "wb-pane-id", id));
    paneEl.append(head, mountEl);
    panesEl.append(paneEl);
    const sess = { id, title, paneEl, mountEl, onGone: () => { gone.add(id); sync(); } };
    sessions.set(id, sess);
    attachPty(sess);
  }

  function drop(sess) {
    detachPty(sess);
    sess.paneEl.remove();
    sessions.delete(sess.id);
  }

  /** Opens the Workbench on this terminal, if it is running. */
  function openTab(id) {
    wanted = id;
    if (isOpen()) sync();
    else openWorkbench();
    focusActive();
  }

  function focusActive() {
    if (window.innerWidth < 780) return; // it would bring up the keyboard over half the phone
    setTimeout(() => { if (isOpen()) sessions.get(activeId)?.term?.focus(); }, 60);
  }

  function openWorkbench() {
    ensureUi();
    gone.clear();
    const sheet = document.getElementById("term-sheet");
    if (sheet && !sheet.hidden && typeof closeHcTerminal === "function") {
      const id = state.openTermHcId;
      closeHcTerminal(true);
      if (all().some((t) => t.id === id)) activeId = id; // it goes on here
    }
    root.hidden = false;
    sync();
    focusActive();
    loadPurposes();
    loadTerminals();
  }

  function closeWorkbench() {
    if (!isOpen()) return;
    root.hidden = true;
    wanted = null;
    for (const sess of [...sessions.values()]) drop(sess); // the programs keep running
    drawn = "";
    layout();
  }

  function toggleWorkbench() {
    if (isOpen()) closeWorkbench();
    else openWorkbench();
  }

  // ---- What is running ----
  async function loadPurposes() {
    try {
      const d = await (await fetch("/api/purposes", { cache: "no-store" })).json();
      if (d.ok && Array.isArray(d.purposes)) { purposes = d.purposes; sync(); }
    } catch {} // The next event brings them.
  }
  async function loadTerminals() {
    if (asking) return;
    asking = true;
    try {
      const res = await fetch("/api/hc/terminals", { cache: "no-store" });
      if (res.status === 401 || res.status === 403) { notOwner = true; hcTerminals = []; sync(); return; }
      const d = await res.json();
      // When hc does not answer, what is open stays open.
      if (d.ok && Array.isArray(d.terminals)) { notOwner = false; hcTerminals = d.terminals; sync(); }
    } catch {
    } finally {
      asking = false;
    }
  }
  window.addEventListener("void-sse-event", (e) => {
    const d = e.detail;
    if (d?.type === "purposes" && Array.isArray(d.purposes)) { purposes = d.purposes; sync(); }
    else if (d?.type === "init") { loadPurposes(); loadTerminals(); }
    else if (d?.type === "activity" && isOpen()) loadTerminals(); // the bridge sends it every few seconds
    else if (d?.type === "copilot_state") setTimeout(sync); // once copilot.js has read it
  });
  window.addEventListener("void-chat", sync);

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === "KeyB") {
      e.preventDefault();
      toggleWorkbench();
    }
  });

  function init() {
    ensureUi();
    loadPurposes();
    loadTerminals();
    window.VoidWorkbench = { mountTerminal, mountScreen, openTab, toggleWorkbench, running: list };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

/**
 * Void Dockable Multi-Tab Split Workbench (`Ctrl+Shift+B`)
 *
 * Lets you develop Void from INSIDE Void:
 * - Dock Left / Right / Fullscreen, drag-resizable width
 * - Split 2-pane mode (e.g. primary Agent Terminal on top + live Rust `void-engine-logs` below!)
 * - Crisp Nerd/Mono typography, exact ResizeObserver FitAddon (zero clipped bottom rows),
 *   Ctrl+Shift+C / Ctrl+Shift+V clipboard copy/paste, and clean Esc/click focus release.
 */
(() => {
  const FONT_STACK = '"JetBrainsMono Nerd Font", "MesloLGS NF", "FiraCode Nerd Font", "IBM Plex Mono", "Ubuntu Sans Mono", monospace';
  const STORAGE_KEY = "void.workbench.v1";

  let root = null;
  let tabsEl = null;
  let panesEl = null;
  let splitMode = true;
  let dockMode = "left"; // left | right | full
  let activePrimaryId = null;
  let secondaryId = "void-engine-logs";
  const sessions = new Map(); // id -> { id, title, term, fit, ws, mountEl, paneEl, ro }

  function ensureUi() {
    if (root) return;
    root = document.createElement("section");
    root.id = "void-workbench";
    root.hidden = true;
    root.setAttribute("aria-label", "Void Dockable Workbench");
    root.innerHTML = `
      <div class="wb-bar">
        <div class="wb-tabs" id="wb-tabs"></div>
        <div class="wb-controls">
          <button class="wb-btn on" id="wb-split" title="Split 2 panes (Agent + Rust Engine Logs)">Split</button>
          <button class="wb-btn" id="wb-side" title="Dock Left / Right">⇄</button>
          <button class="wb-btn" id="wb-full" title="Toggle Fullscreen">⤢</button>
          <button class="wb-btn" id="wb-close" title="Close Workbench (Ctrl+Shift+B)">×</button>
        </div>
      </div>
      <div class="wb-panes" id="wb-panes"></div>
      <div class="wb-resize-handle" id="wb-resize"></div>
    `;
    document.body.appendChild(root);
    tabsEl = root.querySelector("#wb-tabs");
    panesEl = root.querySelector("#wb-panes");

    root.querySelector("#wb-split").onclick = () => {
      splitMode = !splitMode;
      root.querySelector("#wb-split").classList.toggle("on", splitMode);
      syncPaneVisibility();
    };
    root.querySelector("#wb-side").onclick = () => {
      dockMode = dockMode === "left" ? "right" : "left";
      applyDockClass();
    };
    root.querySelector("#wb-full").onclick = () => {
      dockMode = dockMode === "full" ? "left" : "full";
      applyDockClass();
    };
    root.querySelector("#wb-close").onclick = () => closeWorkbench();

    // The chat moves over instead of hiding behind the panel (see workbench.css).
    const makeRoom = () => {
      const width = root.hidden || dockMode === "full" ? 0 : root.offsetWidth;
      document.body.style.setProperty("--wb-space", `${width}px`);
      document.body.dataset.workbench = width ? dockMode : "";
    };
    new ResizeObserver(makeRoom).observe(root);
    new MutationObserver(makeRoom).observe(root, { attributeFilter: ["hidden", "class"] });

    // Drag-resize width cleanly
    const handle = root.querySelector("#wb-resize");
    let resizing = false;
    handle.addEventListener("pointerdown", (e) => {
      resizing = true;
      handle.setPointerCapture(e.pointerId);
      e.stopPropagation();
    });
    handle.addEventListener("pointermove", (e) => {
      if (!resizing) return;
      const w = dockMode === "right" ? window.innerWidth - e.clientX - 16 : e.clientX - 16;
      const clamped = Math.max(360, Math.min(window.innerWidth - 180, w));
      root.style.width = `${clamped}px`;
      fitAllVisible();
    });
    handle.addEventListener("pointerup", () => { resizing = false; fitAllVisible(); });

    // Topbar launch button
    const topActions = document.querySelector(".top-actions");
    if (topActions && !document.getElementById("btn-workbench")) {
      const btn = document.createElement("button");
      btn.id = "btn-workbench";
      btn.type = "button";
      btn.className = "quiet-pill";
      btn.textContent = "Workbench";
      btn.title = "Dockable Multi-Tab Terminal + Rust Engine Logs (Ctrl+Shift+B)";
      btn.onclick = () => toggleWorkbench();
      topActions.prepend(btn);
    }
  }

  function applyDockClass() {
    root.classList.toggle("dock-right", dockMode === "right");
    root.classList.toggle("dock-full", dockMode === "full");
    fitAllVisible();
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
    });
    const fit = new FitAddon.FitAddon();
    term.loadAddon(fit);
    term.open(sess.mountEl);

    // Native Ctrl+Shift+C copy & Ctrl+Shift+V paste inside xterm (zero focus traps!)
    term.attachCustomKeyEventHandler((ev) => {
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
      if (ev.type === "keydown" && ev.ctrlKey && ev.shiftKey && ev.code === "KeyB") {
        toggleWorkbench();
        return false;
      }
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
      ws.onopen = () => { setTimeout(fitAndResize, 60); };
      ws.onmessage = (ev) => {
        if (typeof ev.data === "string") term.write(ev.data);
        else term.write(new Uint8Array(ev.data));
      };
      ws.onclose = () => {
        if (sess.closed) return;
        if (sess.reconnects) { setTimeout(() => { if (!sess.closed) connectWs(); }, 1500); return; }
        term.write("\r\n\x1b[90m[detached · click tab to reconnect]\x1b[0m\r\n");
      };
      sess.ws = ws;
    };

    term.onData((data) => {
      if (sess.ws?.readyState === WebSocket.OPEN) sess.ws.send(data);
    });

    const ro = new ResizeObserver(() => fitAndResize());
    ro.observe(sess.mountEl);

    sess.term = term;
    sess.fit = fit;
    sess.ro = ro;
    sess.fitAndResize = fitAndResize;
    connectWs();
  }

  function detachPty(sess) {
    sess.closed = true;
    try { sess.ro?.disconnect(); } catch {}
    try { sess.ws?.close(); } catch {}
    try { sess.term?.dispose(); } catch {}
  }

  /** A live terminal inside any element, such as the chat. */
  function mountTerminal(mountEl, hcId) {
    const sess = { id: hcId, mountEl, reconnects: true };
    attachPty(sess);
    return { focus: () => sess.term?.focus(), close: () => detachPty(sess) };
  }

  function openTab(hcId, title = hcId, { role = "primary" } = {}) {
    ensureUi();
    if (!hcId) return;
    if (!sessions.has(hcId)) {
      const paneEl = document.createElement("div");
      paneEl.className = "wb-pane";
      paneEl.innerHTML = `
        <div class="wb-pane-head">
          <span>● ${title} (${hcId})</span>
          <span>Ctrl+Shift+C/V · hc attach</span>
        </div>
        <div class="wb-term-mount"></div>
      `;
      panesEl.appendChild(paneEl);
      const sess = { id: hcId, title, paneEl, mountEl: paneEl.querySelector(".wb-term-mount") };
      sessions.set(hcId, sess);
      attachPty(sess);
    }
    if (role === "secondary") secondaryId = hcId;
    else activePrimaryId = hcId;
    root.hidden = false;
    renderTabs();
    syncPaneVisibility();
    setTimeout(() => {
      const primary = sessions.get(activePrimaryId);
      primary?.term?.focus();
    }, 60);
  }

  function closeTab(hcId) {
    const sess = sessions.get(hcId);
    if (!sess) return;
    detachPty(sess);
    sess.paneEl.remove();
    sessions.delete(hcId);
    if (activePrimaryId === hcId) {
      activePrimaryId = [...sessions.keys()].find((k) => k !== secondaryId) || [...sessions.keys()][0] || null;
    }
    if (!sessions.size) closeWorkbench();
    else {
      renderTabs();
      syncPaneVisibility();
    }
  }

  function renderTabs() {
    tabsEl.innerHTML = "";
    for (const sess of sessions.values()) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "wb-tab" + (sess.id === activePrimaryId || (splitMode && sess.id === secondaryId) ? " active" : "");
      b.innerHTML = `<span>${sess.title}</span><span class="wb-x" title="Detach tab">×</span>`;
      b.onclick = (e) => {
        if (e.target.classList.contains("wb-x")) { closeTab(sess.id); return; }
        activePrimaryId = sess.id;
        renderTabs();
        syncPaneVisibility();
        sess.term?.focus();
      };
      tabsEl.appendChild(b);
    }
  }

  function syncPaneVisibility() {
    let shown = 0;
    for (const sess of sessions.values()) {
      const show = sess.id === activePrimaryId || (splitMode && sess.id === secondaryId && sess.id !== activePrimaryId);
      sess.paneEl.hidden = !show;
      if (show) shown++;
    }
    panesEl.classList.toggle("split-2", shown > 1);
    fitAllVisible();
  }

  function fitAllVisible() {
    requestAnimationFrame(() => {
      for (const sess of sessions.values()) sess.fitAndResize?.();
    });
  }

  function openDefaultWorkbench() {
    ensureUi();
    // Auto-pair the user's primary agent terminal + live Rust MMO engine logs side-by-side!
    const actors = typeof state !== "undefined" && state.actors ? Array.from(state.actors.values()) : [];
    const primaryActor = actors.find((a) => a.id === "antigravity" && a.hc_id) || actors.find((a) => a.hc_id && !String(a.hc_id).includes("/"));
    if (primaryActor?.hc_id) openTab(primaryActor.hc_id, primaryActor.name || primaryActor.id, { role: "primary" });
    openTab("void-engine-logs", "Rust Engine · void-kernel", { role: primaryActor ? "secondary" : "primary" });
  }

  function closeWorkbench() {
    if (root) root.hidden = true;
    try { localStorage.setItem(STORAGE_KEY, "0"); } catch {}
  }

  function toggleWorkbench() {
    ensureUi();
    if (root.hidden) {
      if (!sessions.size) openDefaultWorkbench();
      else {
        root.hidden = false;
        syncPaneVisibility();
      }
      try { localStorage.setItem(STORAGE_KEY, "1"); } catch {}
    } else {
      closeWorkbench();
    }
  }

  window.addEventListener("keydown", (e) => {
    if (e.ctrlKey && e.shiftKey && e.code === "KeyB") {
      e.preventDefault();
      toggleWorkbench();
    }
  });

  function init() {
    ensureUi();
    window.VoidWorkbench = { mountTerminal, openTab, closeTab, toggleWorkbench, openDefaultWorkbench };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

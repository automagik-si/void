/**
 * Void Game-Like 4-Ship Onboarding + Real Preflight + Inline Auth + Futuristic Chat Strip
 *
 * Beat 1 (`select`)     : 4 3D ships cruise upward in formation (Alex, Antigravity, Claude, Codex).
 * Beat 2 (`preflight`)  : Real host checks (hc, CLI binary, credentials, Rust World Engine).
 *                         If not logged in, opens an embedded live login terminal right in the strip!
 * Beat 3 (`connecting`) : Spawns a fresh `hc` session pre-paired with Void MCP + copilot identity + skills.
 * Beat 4 (`connected`)  : Futuristic chat strip reveals the chat bar + streams the copilot's live first hello!
 */
(() => {
  let options = [];
  let session = null;     // live paired copilot session from /api/copilot
  let phase = "select";   // "select" | "preflight" | "login" | "connecting" | "connected"
  let chosen = null;      // currently selected copilot option during preflight/login
  let preflightRes = null;
  let loginTerm = null;   // { term, ws, fit, hcId }
  let statusPoller = null;
  let inlinePromptHcId = null;
  let hitsEl = null;
  let stripEl = null;
  let joinFeedEl = null;
  let rafId = 0;

  function showServerJoin(evt) {
    if (!joinFeedEl) {
      joinFeedEl = document.createElement("div");
      joinFeedEl.id = "void-join-feed";
      joinFeedEl.setAttribute("aria-live", "polite");
      document.body.appendChild(joinFeedEl);
    }
    const toast = document.createElement("div");
    toast.className = "void-join-toast";
    toast.style.setProperty("--jt-color", evt.color || "#6AD2F8");
    const verb = evt.is_copilot ? "boarded your ship" : "joined the Void";
    toast.innerHTML = `<span class="jt-dot"></span><span>${esc(evt.name || evt.actor_id)} ${verb}</span><span class="jt-meta">MCP</span>`;
    joinFeedEl.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("leaving");
      setTimeout(() => toast.remove(), 380);
    }, 4500);
  }

  function esc(s) {
    return String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function ensureMounts() {
    if (!hitsEl) {
      hitsEl = document.createElement("div");
      hitsEl.id = "hangar-hits";
      document.body.appendChild(hitsEl);
    }
    if (!stripEl) {
      stripEl = document.createElement("section");
      stripEl.id = "copilot-strip";
      stripEl.setAttribute("aria-label", "Ship Copilot");
      document.body.appendChild(stripEl);
    }
  }

  function disposeLoginTerm() {
    if (statusPoller) { clearInterval(statusPoller); statusPoller = null; }
    inlinePromptHcId = null;
    if (!loginTerm) return;
    try { loginTerm.ws?.close(); } catch {}
    try { loginTerm.term?.dispose(); } catch {}
    loginTerm = null;
  }

  function attachEmbeddedTerm(mountEl, hcId) {
    if (!mountEl || !window.Terminal || !hcId) return;
    if (loginTerm?.hcId === hcId) return;
    if (loginTerm) {
      try { loginTerm.ws?.close(); } catch {}
      try { loginTerm.term?.dispose(); } catch {}
      loginTerm = null;
    }
    const term = new window.Terminal({
      cursorBlink: true,
      fontSize: 12.5,
      fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
      theme: { background: "#0d0e14", foreground: "#e8eef8" },
    });
    const fit = window.FitAddon ? new window.FitAddon.FitAddon() : null;
    if (fit) term.loadAddon(fit);
    term.open(mountEl);
    setTimeout(() => { fit?.fit(); term.focus(); }, 60);
    const proto = location.protocol === "https:" ? "wss:" : "ws:";
    const ws = new WebSocket(`${proto}//${location.host}/ws/term/${encodeURIComponent(hcId)}`);
    ws.onmessage = (ev) => term.write(ev.data);
    term.onData((data) => { if (ws.readyState === 1) ws.send(data); });
    loginTerm = { term, ws, fit, hcId };
  }

  function startConnectingPoll(sess) {
    if (statusPoller) clearInterval(statusPoller);
    if (!sess?.hc_id || sess.status === "connected") return;
    statusPoller = setInterval(async () => {
      if (phase !== "connecting" || !session?.hc_id) {
        clearInterval(statusPoller);
        statusPoller = null;
        return;
      }
      try {
        const d = await (await fetch("/api/copilot/status", { cache: "no-store" })).json();
        if (d.session && (d.session.status === "connected" || (d.session.messages || []).length > 0)) {
          clearInterval(statusPoller);
          statusPoller = null;
          disposeLoginTerm();
          session = d.session;
          renderStripSession(session);
          setTimeout(() => document.getElementById("cs-input")?.focus(), 80);
          return;
        }
        const box = stripEl?.querySelector("#cs-blocked-box");
        if (d.hc?.blocked && box) {
          if (box.hidden) {
            box.hidden = false;
            box.innerHTML = `
              <div class="cs-login-bar"><span>${esc(session.name)} needs confirmation (e.g. Trust Workspace) — confirm below:</span></div>
              <div class="cs-login-term" id="cs-blocked-term"></div>
            `;
            inlinePromptHcId = session.hc_id;
            attachEmbeddedTerm(box.querySelector("#cs-blocked-term"), session.hc_id);
          }
        } else if (!d.hc?.blocked && box && !box.hidden) {
          box.hidden = true;
          inlinePromptHcId = null;
          if (loginTerm) {
            try { loginTerm.ws?.close(); } catch {}
            try { loginTerm.term?.dispose(); } catch {}
            loginTerm = null;
          }
        }
      } catch {}
    }, 1100);
  }

  function syncHangarHits() {
    if (phase !== "select" || !hitsEl || !window.VoidHangarScreen) return;
    for (const btn of hitsEl.querySelectorAll(".hangar-hit")) {
      const info = window.VoidHangarScreen[btn.dataset.ship];
      if (!info || !info.visible) {
        btn.style.display = "none";
        continue;
      }
      btn.style.display = "";
      btn.style.left = `${info.sx.toFixed(1)}px`;
      btn.style.top = `${(info.sy + info.scale * 0.55).toFixed(1)}px`;
    }
  }

  function startHitLoop() {
    cancelAnimationFrame(rafId);
    const loop = () => {
      syncHangarHits();
      if (phase === "select") rafId = requestAnimationFrame(loop);
    };
    rafId = requestAnimationFrame(loop);
  }

  function setHangarState(patch) {
    window.__voidHangarWanted = { ...(window.__voidHangarWanted || {}), ...patch };
    window.VoidFleet?.setHangar(patch);
  }

  function renderSelect() {
    ensureMounts();
    disposeLoginTerm();
    phase = "select";
    chosen = null;
    preflightRes = null;
    document.body.classList.add("cruise-up");
    document.body.classList.remove("copilot-strip-active");
    setHangarState({ mode: "select", selected: null, hovered: null });

    hitsEl.hidden = false;
    hitsEl.innerHTML = options.map((o) => `
      <button type="button" class="hangar-hit" data-ship="${esc(o.id)}" style="--hh-color:${esc(o.color)}">
        <span class="hh-tag"><span class="hh-dot"></span>${esc(o.name)}</span>
        <span class="hh-sub">${esc(o.subtitle)}</span>
      </button>
    `).join("");

    hitsEl.querySelectorAll(".hangar-hit").forEach((btn) => {
      const id = btn.dataset.ship;
      btn.onpointerenter = () => window.VoidFleet?.setHangar({ hovered: id });
      btn.onpointerleave = () => window.VoidFleet?.setHangar({ hovered: null });
      btn.onclick = () => selectShip(id);
    });

    stripEl.hidden = false;
    stripEl.innerHTML = `
      <div class="cs-prompt-caption">
        <h2>No one flies alone.</h2>
        <p>Choose a ship &amp; copilot to board.</p>
      </div>
    `;
    startHitLoop();
  }

  async function selectShip(id) {
    const spec = options.find((o) => o.id === id);
    if (!spec) return;
    chosen = spec;
    phase = "preflight";
    hitsEl.hidden = true;
    document.body.classList.add("cruise-up", "copilot-strip-active");
    setHangarState({ mode: "hero", selected: spec.id, hovered: null });

    renderPreflightLoading(spec);

    try {
      const r = await fetch("/api/copilot/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: spec.id }),
      });
      preflightRes = await r.json();
      if (!preflightRes.ok) {
        renderPreflightError(spec, preflightRes.error || "Preflight failed");
        return;
      }
      if (preflightRes.ready) {
        renderPreflightReady(spec, preflightRes);
        setTimeout(() => launchChosen(spec), 650);
      } else {
        renderPreflightNeedsAction(spec, preflightRes);
      }
    } catch (err) {
      renderPreflightError(spec, err?.message || "Connection error");
    }
  }

  function renderPreflightLoading(spec) {
    stripEl.innerHTML = `
      <div class="cs-shell" style="--cs-accent:${esc(spec.color)}">
        <div class="cs-bar-head">
          <div class="cs-who">
            <span class="cs-pulse booting"></span>
            <span class="cs-name">${esc(spec.name)}</span>
            <span class="cs-status">Checking hc, CLI, credentials &amp; engine…</span>
          </div>
          <div class="cs-actions">
            <button type="button" class="cs-mini-btn" id="cs-back">Back</button>
          </div>
        </div>
      </div>
    `;
    stripEl.querySelector("#cs-back").onclick = () => renderSelect();
  }

  function renderChecksHtml(checks = []) {
    return `
      <div class="cs-checks">
        ${checks.map((c) => `
          <span class="cs-check" data-ok="${c.ok}">
            <span class="ck-ico">${c.ok ? "✓" : "×"}</span>
            <span>${esc(c.label)}</span>
            <span class="ck-detail">${esc(c.detail)}</span>
          </span>
        `).join("")}
      </div>
    `;
  }

  function renderPreflightReady(spec, pf) {
    stripEl.innerHTML = `
      <div class="cs-shell" style="--cs-accent:${esc(spec.color)}">
        <div class="cs-bar-head">
          <div class="cs-who">
            <span class="cs-pulse booting"></span>
            <span class="cs-name">${esc(spec.name)}</span>
            <span class="cs-status">All systems green · boarding fresh session…</span>
          </div>
        </div>
        ${renderChecksHtml(pf.checks)}
      </div>
    `;
  }

  function renderPreflightNeedsAction(spec, pf) {
    stripEl.innerHTML = `
      <div class="cs-shell" style="--cs-accent:${esc(spec.color)}">
        <div class="cs-bar-head">
          <div class="cs-who">
            <span class="cs-pulse"></span>
            <span class="cs-name">${esc(spec.name)}</span>
            <span class="cs-status">${pf.needs_login ? "Sign in required" : "Setup required"}</span>
          </div>
          <div class="cs-actions">
            ${pf.needs_login ? `<button type="button" class="cs-mini-btn primary" id="cs-login-now">Sign in here</button>` : ""}
            <button type="button" class="cs-mini-btn" id="cs-recheck">Re-check</button>
            <button type="button" class="cs-mini-btn" id="cs-back">Switch</button>
          </div>
        </div>
        ${renderChecksHtml(pf.checks)}
        <div class="cs-login-box" id="cs-login-box" hidden></div>
      </div>
    `;
    stripEl.querySelector("#cs-back").onclick = () => renderSelect();
    stripEl.querySelector("#cs-recheck").onclick = () => selectShip(spec.id);
    const loginBtn = stripEl.querySelector("#cs-login-now");
    if (loginBtn) {
      loginBtn.onclick = () => openInlineLogin(spec);
    }
  }

  function renderPreflightError(spec, msg) {
    stripEl.innerHTML = `
      <div class="cs-shell" style="--cs-accent:${esc(spec.color)}">
        <div class="cs-bar-head">
          <div class="cs-who">
            <span class="cs-pulse"></span>
            <span class="cs-name">${esc(spec.name)}</span>
            <span class="cs-status">${esc(msg)}</span>
          </div>
          <div class="cs-actions">
            <button type="button" class="cs-mini-btn" id="cs-retry">Retry</button>
            <button type="button" class="cs-mini-btn" id="cs-back">Back</button>
          </div>
        </div>
      </div>
    `;
    stripEl.querySelector("#cs-retry").onclick = () => selectShip(spec.id);
    stripEl.querySelector("#cs-back").onclick = () => renderSelect();
  }

  async function openInlineLogin(spec) {
    phase = "login";
    const box = stripEl.querySelector("#cs-login-box");
    if (!box) return;
    box.hidden = false;
    box.innerHTML = `<div class="cs-login-bar"><span>Starting <code>${esc(preflightRes?.login_cmd || "login")}</code>…</span></div>`;
    const r = await (await fetch("/api/copilot/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: spec.id }),
    })).json();
    if (!r.ok || !r.hc_id) {
      box.innerHTML = `<div class="cs-login-bar"><span>Could not start login: ${esc(r.error || "failed")}</span></div>`;
      return;
    }
    box.innerHTML = `
      <div class="cs-login-term" id="cs-login-term"></div>
      <div class="cs-login-bar">
        <span>Complete sign-in above, then continue.</span>
        <button type="button" class="cs-mini-btn primary" id="cs-login-done">Verify &amp; Board →</button>
      </div>
    `;
    box.querySelector("#cs-login-done").onclick = () => {
      disposeLoginTerm();
      selectShip(spec.id);
    };
    const mount = box.querySelector("#cs-login-term");
    if (window.Terminal) {
      disposeLoginTerm();
      const term = new window.Terminal({
        cursorBlink: true,
        fontSize: 12.5,
        fontFamily: '"IBM Plex Mono", ui-monospace, monospace',
        theme: { background: "#0d0e14", foreground: "#e8eef8" },
      });
      const fit = window.FitAddon ? new window.FitAddon.FitAddon() : null;
      if (fit) term.loadAddon(fit);
      term.open(mount);
      setTimeout(() => fit?.fit(), 50);
      const proto = location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${proto}//${location.host}/ws/term/${encodeURIComponent(r.hc_id)}`);
      ws.onmessage = (ev) => term.write(ev.data);
      term.onData((data) => { if (ws.readyState === 1) ws.send(data); });
      loginTerm = { term, ws, fit, hcId: r.hc_id };
    }
  }

  async function launchChosen(spec) {
    phase = "connecting";
    renderStripSession({
      id: spec.id,
      name: spec.name,
      color: spec.color,
      status: "connecting",
      messages: [],
    });
    try {
      const r = await fetch("/api/copilot/launch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: spec.id }),
      });
      const d = await r.json();
      if (!d.ok || !d.session) {
        renderPreflightError(spec, d.error || "Launch failed");
        return;
      }
      session = d.session;
      phase = session.status === "connected" ? "connected" : "connecting";
      renderStripSession(session);
    } catch (err) {
      renderPreflightError(spec, err?.message || "Launch error");
    }
  }

  function renderStripSession(sess) {
    ensureMounts();
    hitsEl.hidden = true;
    stripEl.hidden = false;
    document.body.classList.add("cruise-up", "copilot-strip-active");
    setHangarState({ mode: "hero", selected: sess.id, hovered: null });

    const msgs = Array.isArray(sess.messages) ? sess.messages : [];
    const connected = sess.status === "connected" || msgs.length > 0;
    phase = connected ? "connected" : "connecting";
    if (connected) disposeLoginTerm();

    stripEl.innerHTML = `
      <div class="cs-shell ${connected ? "connected" : ""}" style="--cs-accent:${esc(sess.color || "#6ad2f8")}">
        <div class="cs-bar-head">
          <div class="cs-who">
            <span class="cs-pulse ${connected ? "" : "booting"}"></span>
            <span class="cs-name">${esc(sess.name)}</span>
            <span class="cs-status">${connected ? "Connected · Void MCP paired" : "Pre-pairing Void MCP &amp; skills · waiting for first hello…"}</span>
          </div>
          <div class="cs-actions">
            ${sess.hc_id ? `<button type="button" class="cs-mini-btn" id="cs-term" title="View live session">&gt;_</button>` : ""}
            <button type="button" class="cs-mini-btn" id="cs-switch">Switch</button>
          </div>
        </div>
        ${!connected ? `<div class="cs-login-box" id="cs-blocked-box" hidden></div>` : ""}
        ${msgs.length ? `
          <div class="cs-messages" id="cs-messages">
            ${msgs.map((m) => `
              <div class="cs-msg ${esc(m.from)}">
                <div class="cs-msg-author">${esc(m.author || (m.from === "copilot" ? sess.name : "You"))}</div>
                <div>${esc(m.text)}</div>
              </div>
            `).join("")}
          </div>
        ` : ""}
        ${connected ? `
          <form class="cs-input-row" id="cs-form">
            <span class="cs-glyph">&gt;</span>
            <input id="cs-input" type="text" placeholder="Reply to ${esc(sess.name)}…" autocomplete="off" />
            <button type="submit" aria-label="Send">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
            </button>
          </form>
        ` : ""}
      </div>
    `;

    const msgBox = stripEl.querySelector("#cs-messages");
    if (msgBox) msgBox.scrollTop = msgBox.scrollHeight;

    const termBtn = stripEl.querySelector("#cs-term");
    if (termBtn) {
      termBtn.onclick = () => {
        if (window.VoidWorkbench) window.VoidWorkbench.openTab(sess.hc_id, `${sess.name} · Copilot`, { role: "primary" });
        else if (typeof openHcTerminal === "function") openHcTerminal(sess.hc_id, `${sess.name} · Copilot`);
      };
    }
    stripEl.querySelector("#cs-switch").onclick = async () => {
      await fetch("/api/copilot", { method: "DELETE" });
      session = null;
      renderSelect();
    };
    if (!connected && sess.hc_id) startConnectingPoll(sess);
    const form = stripEl.querySelector("#cs-form");
    if (form) {
      form.onsubmit = async (e) => {
        e.preventDefault();
        const inp = stripEl.querySelector("#cs-input");
        const text = inp.value.trim();
        if (!text) return;
        inp.value = "";
        await fetch("/api/copilot/message", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ text }),
        });
      };
    }
  }

  async function boot() {
    ensureMounts();
    try {
      const d = await (await fetch("/api/copilot", { cache: "no-store" })).json();
      if (d.ok) {
        options = d.options || [];
        session = d.paired || null;
        if (session) renderStripSession(session);
        else renderSelect();
      }
    } catch {}
  }

  window.addEventListener("void-sse-event", (e) => {
    const d = e.detail;
    if (!d) return;
    if (d.type === "server_join") {
      showServerJoin(d);
    } else if (d.type === "copilot_state") {
      session = d.session || null;
      if (session) renderStripSession(session);
      else renderSelect();
    } else if (d.type === "copilot_message" && d.session) {
      session = d.session;
      renderStripSession(session);
      setTimeout(() => document.getElementById("cs-input")?.focus(), 80);
    }
  });

  function init() {
    document.body.classList.add("cruise-up");
    boot();
    window.VoidCopilot = {
      get: () => session,
      select: selectShip,
      reset: async () => {
        await fetch("/api/copilot", { method: "DELETE" });
        session = null;
        renderSelect();
      },
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

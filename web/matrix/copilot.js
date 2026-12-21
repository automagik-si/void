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
  let spaces = [];
  let activeSpace = null;
  let vibes = [];
  let spaceDrawerOpen = false;
  let selectedVibe = "clean";
  let appliedTokens = [];
  let phase = "select";   // "select" | "preflight" | "login" | "connecting" | "connected"
  let chosen = null;      // currently selected copilot option during preflight/login
  let preflightRes = null;
  let loginTerm = null;   // { term, ws, fit, hcId }
  let statusPoller = null;
  let inlinePromptHcId = null;
  let hitsEl = null;
  let stripEl = null;
  let skyChatEl = null;
  let spacePillEl = null;
  let joinFeedEl = null;
  let rafId = 0;

  function applySpaceTheme(space) {
    const root = document.documentElement;
    for (const k of appliedTokens) root.style.removeProperty(k);
    appliedTokens = [];
    const tokens = space?.tokens && typeof space.tokens === "object" ? space.tokens : {};
    const keys = Object.keys(tokens).filter((k) => k.startsWith("--"));
    for (const k of keys) {
      root.style.setProperty(k, String(tokens[k]));
      appliedTokens.push(k);
    }
    if (keys.length) {
      root.setAttribute("data-space-styled", "1");
      if (tokens["--space-mode"] === "dark") root.removeAttribute("data-theme");
    } else {
      root.removeAttribute("data-space-styled");
    }
    if (spacePillEl) {
      if (space) {
        spacePillEl.hidden = false;
        spacePillEl.textContent = `✦ ${space.name}`;
        spacePillEl.title = `${space.name} · ${space.folder}`;
      } else {
        spacePillEl.hidden = true;
      }
    }
  }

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
    if (!skyChatEl) {
      skyChatEl = document.createElement("div");
      skyChatEl.id = "void-sky-chat";
      skyChatEl.setAttribute("aria-live", "polite");
      skyChatEl.hidden = true;
      document.body.appendChild(skyChatEl);
    }
    if (!spacePillEl) {
      const brand = document.querySelector(".topbar .brand");
      if (brand) {
        spacePillEl = document.createElement("button");
        spacePillEl.id = "void-space-pill";
        spacePillEl.type = "button";
        spacePillEl.hidden = true;
        spacePillEl.onclick = () => {
          spaceDrawerOpen = !spaceDrawerOpen;
          if (session) renderStripSession(session);
        };
        brand.appendChild(spacePillEl);
      }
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
    if (skyChatEl) { skyChatEl.hidden = true; skyChatEl.innerHTML = ""; }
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

    // Print the conversation transcript directly in the open Void sky (outside the chat bar!)
    if (skyChatEl) {
      if (msgs.length) {
        skyChatEl.hidden = false;
        skyChatEl.style.setProperty("--vsc-accent", sess.color || "#6ad2f8");
        skyChatEl.innerHTML = msgs.slice(-8).map((m) => `
          <div class="vsc-line ${esc(m.from)}">
            <span class="vsc-author">${esc(m.author || (m.from === "copilot" ? sess.name : "You"))}</span>
            <span class="vsc-text">${esc(m.text)}</span>
          </div>
        `).join("");
        skyChatEl.scrollTop = skyChatEl.scrollHeight;
      } else {
        skyChatEl.hidden = true;
        skyChatEl.innerHTML = "";
      }
    }

    const needsFirstSpace = connected && !activeSpace;

    stripEl.innerHTML = `
      <div class="cs-shell ${connected ? "connected" : ""}" style="--cs-accent:${esc(sess.color || "#6ad2f8")}">
        <div class="cs-bar-head">
          <div class="cs-who">
            <span class="cs-pulse ${connected ? "" : "booting"}"></span>
            <span class="cs-name">${esc(sess.name)}</span>
            <span class="cs-status">${connected ? (activeSpace ? `In ${esc(activeSpace.name)}` : "Connected · Void MCP paired") : "Pre-pairing Void MCP &amp; skills · waiting for first hello…"}</span>
          </div>
          <div class="cs-actions">
            ${connected ? `<button type="button" class="cs-mini-btn ${needsFirstSpace ? "primary" : ""}" id="cs-create-space">${activeSpace ? "+ Space" : "✦ Create first space"}</button>` : ""}
            ${sess.hc_id ? `<button type="button" class="cs-mini-btn" id="cs-term" title="View live session">&gt;_</button>` : ""}
            <button type="button" class="cs-mini-btn" id="cs-switch">Switch</button>
          </div>
        </div>
        ${!connected ? `<div class="cs-login-box" id="cs-blocked-box" hidden></div>` : ""}
        ${spaceDrawerOpen ? `
          <form class="cs-space-form" id="cs-space-form">
            <div class="cs-space-row">
              <input id="cs-space-name" placeholder="Name your space (e.g. Home, Studio, Midnight Gospel)…" required autocomplete="off" />
              <input id="cs-space-folder" placeholder="Folder (optional · default ~/.void/spaces/<name>)" autocomplete="off" />
            </div>
            <div class="cs-space-row">
              ${(vibes.length ? vibes : [
                { id: "clean", label: "Clean Sky" },
                { id: "midnight-gospel", label: "Midnight Gospel" },
                { id: "obsidian", label: "Dark Studio" },
                { id: "workspace", label: "Slack / Workspace" },
              ]).map((v) => `
                <button type="button" class="cs-vibe-pill ${selectedVibe === v.id ? "active" : ""}" data-vibe="${esc(v.id)}">${esc(v.label)}</button>
              `).join("")}
              <button type="submit" class="cs-mini-btn primary" style="margin-left:auto">Create &amp; Land →</button>
            </div>
          </form>
        ` : ""}
        ${connected ? `
          <form class="cs-input-row" id="cs-form">
            <span class="cs-glyph">&gt;</span>
            <input id="cs-input" type="text" placeholder="${activeSpace ? `Talk to ${esc(sess.name)} in ${esc(activeSpace.name)}…` : `Talk to ${esc(sess.name)} — or ask them to create your first space…`}" autocomplete="off" />
            <button type="submit" aria-label="Send">
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
            </button>
          </form>
        ` : ""}
      </div>
    `;

    const createSpaceBtn = stripEl.querySelector("#cs-create-space");
    if (createSpaceBtn) {
      createSpaceBtn.onclick = () => {
        spaceDrawerOpen = !spaceDrawerOpen;
        renderStripSession(sess);
        if (spaceDrawerOpen) setTimeout(() => stripEl.querySelector("#cs-space-name")?.focus(), 40);
      };
    }
    stripEl.querySelectorAll("[data-vibe]").forEach((btn) => {
      btn.onclick = () => {
        selectedVibe = btn.dataset.vibe;
        stripEl.querySelectorAll("[data-vibe]").forEach((b) => b.classList.toggle("active", b.dataset.vibe === selectedVibe));
      };
    });
    const spaceForm = stripEl.querySelector("#cs-space-form");
    if (spaceForm) {
      spaceForm.onsubmit = async (e) => {
        e.preventDefault();
        const name = stripEl.querySelector("#cs-space-name")?.value.trim();
        const folder = stripEl.querySelector("#cs-space-folder")?.value.trim() || "";
        if (!name) return;
        const r = await (await fetch("/api/spaces", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name, vibe: selectedVibe, folder }),
        })).json();
        if (r.ok && r.space) {
          activeSpace = r.space;
          spaces = r.spaces || spaces;
          spaceDrawerOpen = false;
          applySpaceTheme(activeSpace);
          showServerJoin({ name: `Space "${activeSpace.name}"`, color: sess.color, is_copilot: false });
          renderStripSession(sess);
        }
      };
    }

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
      const [copRes, spRes] = await Promise.all([
        fetch("/api/copilot", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/spaces", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      if (spRes.ok) {
        spaces = spRes.spaces || [];
        activeSpace = spRes.active || null;
        vibes = spRes.vibes || [];
        applySpaceTheme(activeSpace);
      }
      if (copRes.ok) {
        options = copRes.options || [];
        session = copRes.paired || null;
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
    } else if (d.type === "space_created" || d.type === "space_active") {
      activeSpace = d.space || activeSpace;
      spaces = d.spaces || spaces;
      spaceDrawerOpen = false;
      applySpaceTheme(activeSpace);
      if (d.type === "space_created" && d.space) {
        showServerJoin({ name: `Space "${d.space.name}"`, color: session?.color || "#6AD2F8", is_copilot: false });
      }
      if (session) renderStripSession(session);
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

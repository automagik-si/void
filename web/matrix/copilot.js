/**
 * Void Minimal Onboarding & Open-Sky Copilot Chat
 *
 * - Beat 1: 4 3D ships cruise upward in V-formation -> click one to board.
 * - Beat 2: Real preflight (`hc`, CLI, auth, Rust engine); inline login if needed.
 * - Beat 3: Fresh pre-paired `hc` session joins via Void MCP -> game-style join toast.
 * - Beat 4: Dialogue prints cleanly in the open sky above ONE iconic blinking `> _`
 *           monochrome Unfold chat bar — pre-selected and focused, zero extra buttons.
 */
(() => {
  let options = [];
  let session = null;
  let activity = null;
  let traceOpen = false;
  let elapsedTimer = null;
  let activeSpace = null;
  let plugins = [];
  let appliedTokens = [];
  let phase = "select";
  let preflightRes = null;
  let loginTerm = null;
  let statusPoller = null;
  let hitsEl = null;
  let stripEl = null;
  let spacePillEl = null;
  let joinFeedEl = null;
  let rafId = 0;
  let currentAudio = null;

  function pluginCap(id, cap) {
    const p = plugins.find((x) => x.id === id);
    if (!p) return true; // default until loaded
    if (!p.enabled) return false;
    return cap ? Boolean(p.capabilities?.[cap]) : true;
  }

  async function togglePluginCap(id, cap = null) {
    try {
      const r = await (await fetch("/api/plugins/toggle", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cap ? { id, capability: cap } : { id }),
      })).json();
      if (r.ok && Array.isArray(r.plugins)) {
        plugins = r.plugins;
        renderProfilePlugins();
        if (session) renderSession(session);
      }
    } catch {}
  }

  function renderProfilePlugins() {
    const box = document.getElementById("profile-plugins");
    if (!box) return;
    if (!plugins.length) { box.hidden = true; return; }
    box.hidden = false;
    box.innerHTML = `<div class="pp-title">Plugins</div>` + plugins.map((p) => {
      const caps = Object.entries(p.capabilities || {});
      return `
        <div class="pp-row">
          <span>${esc(p.name)}</span>
          <button type="button" class="pp-toggle" data-pid="${esc(p.id)}" data-on="${p.enabled}">${p.enabled ? "ON" : "OFF"}</button>
        </div>
        ${p.enabled ? caps.map(([ck, val]) => `
          <div class="pp-row sub">
            <span>${esc(p.capabilityLabels?.[ck] || ck)}</span>
            <button type="button" class="pp-toggle" data-pid="${esc(p.id)}" data-cap="${esc(ck)}" data-on="${val}">${val ? "ON" : "OFF"}</button>
          </div>
        `).join("") : ""}
      `;
    }).join("");
    box.querySelectorAll(".pp-toggle").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        togglePluginCap(btn.dataset.pid, btn.dataset.cap || null);
      };
    });
  }

  function playVoiceClip(evt) {
    if (!evt?.url || !pluginCap("alexandria-voice", "tts")) return;
    try {
      if (currentAudio) { currentAudio.pause(); currentAudio = null; }
      const audio = new Audio(evt.url);
      currentAudio = audio;
      audio.play().catch(() => {});
    } catch {}
  }

  // Live Alexandria (`alex-stt` + `alex-voice`) streaming voice typing & hands-free voice state
  let voiceRec = null; // { mode: "stt"|"duplex", stream, ctx, src, proc, samples, sampleRate, prefix, timer, inFlight, hasSpeech, lastSpeechAt }

  function encodePcm16Wav(chunks, srcRate, targetRate = 16000) {
    let totalLen = 0;
    for (const c of chunks) totalLen += c.length;
    if (!totalLen) return null;
    const merged = new Float32Array(totalLen);
    let off = 0;
    for (const c of chunks) { merged.set(c, off); off += c.length; }

    // Linear downsample to 16kHz mono for fast, crisp Alexandria `alex-stt`
    const ratio = srcRate / targetRate;
    const outLen = Math.max(1, Math.floor(merged.length / ratio));
    const pcm = new Int16Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const idx = Math.min(merged.length - 1, Math.floor(i * ratio));
      const s = Math.max(-1, Math.min(1, merged[idx]));
      pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }

    const buf = new ArrayBuffer(44 + pcm.byteLength);
    const v = new DataView(buf);
    const writeStr = (pos, str) => { for (let i = 0; i < str.length; i++) v.setUint8(pos + i, str.charCodeAt(i)); };
    writeStr(0, "RIFF");
    v.setUint32(4, 36 + pcm.byteLength, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); // PCM
    v.setUint16(22, 1, true); // mono
    v.setUint32(24, targetRate, true);
    v.setUint32(28, targetRate * 2, true);
    v.setUint16(32, 2, true);
    v.setUint16(34, 16, true);
    writeStr(36, "data");
    v.setUint32(40, pcm.byteLength, true);
    new Int16Array(buf, 44).set(pcm);
    return new Uint8Array(buf);
  }

  async function flushAlexandriaTranscript(rec, isFinal = false) {
    if (!rec || rec.inFlight || !rec.samples.length) return;
    if (!isFinal && !rec.hasSpeech) return;
    rec.inFlight = true;
    const snap = rec.samples.slice();
    try {
      const wav = encodePcm16Wav(snap, rec.sampleRate, 16000);
      if (!wav || wav.byteLength < 1600) return;
      const r = await fetch("/api/voice/transcribe", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wav,
      });
      if (!r.ok) return;
      const d = await r.json();
      if (d.ok && typeof d.text === "string" && d.text.trim()) {
        const inp = stripEl?.querySelector("#cs-input");
        const form = stripEl?.querySelector("#cs-form");
        if (inp) {
          const joined = [rec.prefix, d.text.trim()].filter(Boolean).join(" ");
          inp.value = joined;
          form?.classList.toggle("has-text", Boolean(joined));
          inp.focus();
          inp.setSelectionRange(joined.length, joined.length);
        }
      }
    } catch {} finally {
      rec.inFlight = false;
    }
  }

  async function stopVoiceTyping(flushFinal = true) {
    const rec = voiceRec;
    if (!rec) return;
    voiceRec = null;
    clearInterval(rec.timer);
    try { rec.proc.disconnect(); } catch {}
    try { rec.src.disconnect(); } catch {}
    try { rec.stream.getTracks().forEach((t) => t.stop()); } catch {}
    try { rec.ctx.close(); } catch {}
    for (const sel of ["#cs-mic-btn", "#cs-voice-btn"]) {
      const b = stripEl?.querySelector(sel);
      if (b) {
        b.classList.remove("recording", "voice-live");
        b.style.removeProperty("--mic-level");
      }
    }
    if (flushFinal && rec.hasSpeech) {
      rec.inFlight = false;
      if (rec.mode === "duplex") {
        await flushAlexandriaDuplex(rec);
      } else {
        await flushAlexandriaTranscript(rec, true);
      }
    }
  }

  async function flushAlexandriaDuplex(rec) {
    if (!rec || rec.inFlight || !rec.samples.length || !rec.hasSpeech) return;
    rec.inFlight = true;
    const snap = rec.samples.splice(0, rec.samples.length);
    rec.hasSpeech = false;
    try {
      const wav = encodePcm16Wav(snap, rec.sampleRate, 16000);
      if (!wav || wav.byteLength < 2400) return;
      await fetch("/api/voice/converse", {
        method: "POST",
        headers: { "Content-Type": "audio/wav" },
        body: wav,
      });
    } catch {} finally {
      rec.inFlight = false;
    }
  }

  async function toggleVoiceTyping(mode = "stt") {
    if (voiceRec) {
      const sameMode = voiceRec.mode === mode;
      await stopVoiceTyping(true);
      if (sameMode) return;
    }
    if (mode === "stt" && !pluginCap("alexandria-voice", "stt")) return;
    if (mode === "duplex" && !pluginCap("alexandria-voice", "voice")) return;
    if (!navigator.mediaDevices?.getUserMedia) return;
    const btnSel = mode === "duplex" ? "#cs-voice-btn" : "#cs-mic-btn";
    const btn = stripEl?.querySelector(btnSel);
    const inp = stripEl?.querySelector("#cs-input");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const rec = {
        mode,
        stream,
        ctx,
        src,
        proc,
        sampleRate: ctx.sampleRate || 48000,
        samples: [],
        prefix: (inp?.value || "").trim(),
        inFlight: false,
        hasSpeech: false,
        lastSpeechAt: 0,
        timer: null,
      };
      proc.onaudioprocess = (ev) => {
        if (voiceRec !== rec) return;
        const ch = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(ch.length);
        copy.set(ch);
        rec.samples.push(copy);
        const maxChunks = Math.ceil((rec.sampleRate * 30) / 4096);
        if (rec.samples.length > maxChunks) rec.samples.shift();
        let sum = 0;
        for (let i = 0; i < ch.length; i += 8) sum += ch[i] * ch[i];
        const rms = Math.sqrt(sum / (ch.length / 8));
        if (rms > 0.014) {
          rec.hasSpeech = true;
          rec.lastSpeechAt = Date.now();
        }
        const b = stripEl?.querySelector(btnSel);
        if (b) b.style.setProperty("--mic-level", Math.min(1, rms * 10).toFixed(2));
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      if (mode === "duplex") {
        // Hands-free turn detection: 1.2s of silence after speech -> auto-send to alex-voice + speak reply!
        rec.timer = setInterval(() => {
          if (rec.hasSpeech && !rec.inFlight && Date.now() - rec.lastSpeechAt >= 1200) {
            flushAlexandriaDuplex(rec);
          }
        }, 300);
        btn?.classList.add("voice-live");
      } else {
        rec.timer = setInterval(() => flushAlexandriaTranscript(rec, false), 1050);
        btn?.classList.add("recording");
      }
      voiceRec = rec;
    } catch (err) {
      showServerJoin({ name: `Mic unavailable (${err?.name || "denied"})`, color: "#e1495c", is_copilot: false });
    }
  }

  function esc(s) {
    return String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function setHangarState(patch) {
    window.__voidHangarWanted = { ...(window.__voidHangarWanted || {}), ...patch };
    window.VoidFleet?.setHangar(patch);
  }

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
      spacePillEl.hidden = !space;
      if (space) spacePillEl.textContent = space.name;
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
    toast.style.setProperty("--jt-color", evt.color || "#24D7B2");
    const verb = evt.is_copilot ? "boarded your ship" : "joined the Void";
    toast.innerHTML = `<span class="jt-dot"></span><span>${esc(evt.name || evt.actor_id)} ${verb}</span>`;
    joinFeedEl.appendChild(toast);
    setTimeout(() => {
      toast.classList.add("leaving");
      setTimeout(() => toast.remove(), 380);
    }, 4200);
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
      stripEl.setAttribute("aria-label", "Void Copilot");
      document.body.appendChild(stripEl);
    }
    if (!spacePillEl) {
      const brand = document.querySelector(".topbar .brand");
      if (brand) {
        spacePillEl = document.createElement("span");
        spacePillEl.id = "void-space-pill";
        spacePillEl.hidden = true;
        brand.appendChild(spacePillEl);
      }
    }
  }

  function disposeLoginTerm() {
    if (statusPoller) { clearInterval(statusPoller); statusPoller = null; }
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

  function syncHangarHits() {
    if (phase !== "select" || !hitsEl || !window.VoidHangarScreen) return;
    for (const btn of hitsEl.querySelectorAll(".hangar-hit")) {
      const info = window.VoidHangarScreen[btn.dataset.ship];
      if (!info || !info.visible) { btn.style.display = "none"; continue; }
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

  function renderSelect() {
    ensureMounts();
    disposeLoginTerm();
    phase = "select";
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
      btn.onpointerenter = () => setHangarState({ hovered: id });
      btn.onpointerleave = () => setHangarState({ hovered: null });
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
    phase = "preflight";
    hitsEl.hidden = true;
    document.body.classList.add("cruise-up", "copilot-strip-active");
    setHangarState({ mode: "hero", selected: spec.id, hovered: null });

    stripEl.innerHTML = `
      <div class="cs-status-pill" style="--cs-dot:${esc(spec.color)}">
        <span class="cs-pulse"></span>
        <span>Checking ${esc(spec.name)}…</span>
      </div>
    `;

    try {
      const pf = await (await fetch("/api/copilot/preflight", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: spec.id }),
      })).json();
      preflightRes = pf;
      if (pf.ok && pf.ready) {
        launchChosen(spec);
      } else {
        renderNeedsSetup(spec, pf);
      }
    } catch {
      renderSelect();
    }
  }

  function renderNeedsSetup(spec, pf) {
    stripEl.innerHTML = `
      <div class="cs-card">
        <div class="cs-card-head">
          <span>${esc(spec.name)} · ${pf.needs_login ? "Sign in to continue" : "Setup required"}</span>
          <div style="display:flex;gap:6px">
            ${pf.needs_login ? `<button type="button" class="cs-mini-btn primary" id="cs-login">Sign in</button>` : ""}
            <button type="button" class="cs-mini-btn" id="cs-retry">Re-check</button>
            <button type="button" class="cs-mini-btn" id="cs-back">Back</button>
          </div>
        </div>
        <div class="cs-checks">
          ${(pf.checks || []).map((c) => `
            <span class="cs-check" data-ok="${c.ok}"><span class="ck-ico">${c.ok ? "✓" : "×"}</span>${esc(c.label)}</span>
          `).join("")}
        </div>
        <div id="cs-login-slot" hidden></div>
      </div>
    `;
    stripEl.querySelector("#cs-back").onclick = () => renderSelect();
    stripEl.querySelector("#cs-retry").onclick = () => selectShip(spec.id);
    const loginBtn = stripEl.querySelector("#cs-login");
    if (loginBtn) {
      loginBtn.onclick = async () => {
        const slot = stripEl.querySelector("#cs-login-slot");
        slot.hidden = false;
        const r = await (await fetch("/api/copilot/login", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: spec.id }),
        })).json();
        if (!r.ok || !r.hc_id) return;
        slot.innerHTML = `<div class="cs-login-term" id="cs-login-term"></div>`;
        attachEmbeddedTerm(slot.querySelector("#cs-login-term"), r.hc_id);
      };
    }
  }

  async function launchChosen(spec) {
    phase = "connecting";
    renderSession({ id: spec.id, name: spec.name, color: spec.color, status: "connecting", messages: [] });
    const d = await (await fetch("/api/copilot/launch", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: spec.id }),
    })).json().catch(() => ({}));
    if (!d.ok || !d.session) { renderSelect(); return; }
    session = d.session;
    renderSession(session);
  }

  function startConnectingPoll(sess) {
    if (statusPoller) clearInterval(statusPoller);
    if (!sess?.hc_id || sess.status === "connected") return;
    statusPoller = setInterval(async () => {
      if (phase !== "connecting" || !session?.hc_id) {
        clearInterval(statusPoller); statusPoller = null; return;
      }
      try {
        const d = await (await fetch("/api/copilot/status", { cache: "no-store" })).json();
        if (d.session && (d.session.status === "connected" || (d.session.messages || []).length > 0)) {
          disposeLoginTerm();
          session = d.session;
          renderSession(session);
          return;
        }
        const slot = stripEl?.querySelector("#cs-blocked-slot");
        if (d.hc?.blocked && slot && slot.hidden) {
          slot.hidden = false;
          slot.innerHTML = `
            <div class="cs-card">
              <div class="cs-card-head"><span>Confirm ${esc(session.name)} workspace access</span></div>
              <div class="cs-login-term" id="cs-blocked-term"></div>
            </div>
          `;
          attachEmbeddedTerm(slot.querySelector("#cs-blocked-term"), session.hc_id);
        }
      } catch {}
    }, 1000);
  }

  function fmtElapsed(ms) {
    const s = Math.max(0, ms) / 1000;
    return s < 10 ? `${s.toFixed(1)}s` : `${Math.round(s)}s`;
  }

  function stopElapsedTicker() {
    if (elapsedTimer) { clearInterval(elapsedTimer); elapsedTimer = null; }
  }

  function syncElapsedTicker() {
    const working = activity?.state === "working" && Boolean(activity?.started_at);
    if (!working) { stopElapsedTicker(); return; }
    if (elapsedTimer) return;
    elapsedTimer = setInterval(() => {
      const el = stripEl?.querySelector("#cw-elapsed");
      if (!el || activity?.state !== "working" || !activity?.started_at) {
        stopElapsedTicker();
        return;
      }
      el.textContent = fmtElapsed(Date.now() - activity.started_at);
    }, 100);
  }

  function renderLiveActivity() {
    const working = activity?.state === "working";
    const errored = activity?.state === "error";
    setHangarState({ working });
    syncElapsedTicker();

    if (!working && !errored) {
      traceOpen = false;
    }

    // 1. Live streaming reply preview inside open sky (only while words are actively streaming)
    const sky = stripEl?.querySelector("#cs-sky-chat");
    if (sky) {
      let streamLine = sky.querySelector("#vsc-streaming");
      const preview = working ? String(activity?.streaming_text || "").trim() : "";
      if (preview) {
        if (!streamLine) {
          streamLine = document.createElement("div");
          streamLine.id = "vsc-streaming";
          streamLine.className = "vsc-line copilot streaming";
          sky.appendChild(streamLine);
        }
        streamLine.innerHTML = `
          <span class="vsc-author">${esc(session?.name || "Copilot")}</span>
          <span class="vsc-text">${esc(preview)}</span>
        `;
        sky.scrollTop = sky.scrollHeight;
      } else if (streamLine) {
        streamLine.remove();
      }
    }

    // 2. Minimal 1-line live whisper + expandable trace drawer (vanishes completely when idle!)
    const slot = stripEl?.querySelector("#cs-live-slot");
    if (!slot) return;
    if (!working && !errored) {
      slot.hidden = true;
      slot.innerHTML = "";
      return;
    }

    const accent = session?.color || "#24D7B2";
    const elapsed = activity?.started_at ? fmtElapsed(Date.now() - activity.started_at) : "0.0s";
    const steps = Array.isArray(activity?.steps) ? activity.steps : [];
    const label = activity?.label || (working ? "Thinking…" : "Turn failed");
    const tokens = activity?.usage?.total_tokens || 0;

    slot.hidden = false;
    slot.innerHTML = `
      ${traceOpen && steps.length ? `
        <div class="cs-trace" id="cs-trace">
          <div class="ct-steps">
            ${steps.map((st) => `
              <div class="ct-step" data-state="${esc(st.state)}">
                <span class="ct-ico">${st.state === "active" ? "●" : st.state === "error" ? "×" : "✓"}</span>
                <span class="ct-name">${esc(st.name)}</span>
                ${st.detail ? `<span class="ct-detail">${esc(st.detail)}</span>` : ""}
                <span class="ct-dur">${st.duration_ms != null ? fmtElapsed(st.duration_ms) : (st.state === "active" && st.started_at ? fmtElapsed(Date.now() - st.started_at) : "")}</span>
              </div>
            `).join("")}
          </div>
          <div class="ct-foot">
            <span class="ct-meta">${steps.length} ${steps.length === 1 ? "step" : "steps"}${tokens ? ` · ${tokens.toLocaleString()} tok` : ""}</span>
            ${working ? `<button type="button" class="ct-stop" id="ct-stop">Stop</button>` : `<button type="button" class="ct-stop" id="ct-dismiss">Dismiss</button>`}
          </div>
        </div>
      ` : ""}
      <button type="button" class="cs-whisper ${errored ? "error" : ""}" id="cs-whisper" style="--cw-dot:${esc(accent)}" aria-expanded="${traceOpen}">
        <span class="cw-dot"></span>
        <span class="cw-label">${esc(label)}</span>
        ${working ? `<span class="cw-time" id="cw-elapsed">${elapsed}</span>` : ""}
        ${steps.length ? `<span class="cw-chev">${traceOpen ? "▾" : "▸"}</span>` : ""}
      </button>
    `;

    const whisperBtn = slot.querySelector("#cs-whisper");
    if (whisperBtn) {
      whisperBtn.onclick = () => {
        if (errored && !steps.length) {
          activity = null;
          renderLiveActivity();
          return;
        }
        traceOpen = !traceOpen;
        renderLiveActivity();
      };
    }
    const stopBtn = slot.querySelector("#ct-stop");
    if (stopBtn) {
      stopBtn.onclick = (e) => {
        e.stopPropagation();
        fetch("/api/copilot/cancel", { method: "POST" }).catch(() => {});
      };
    }
    const dismissBtn = slot.querySelector("#ct-dismiss");
    if (dismissBtn) {
      dismissBtn.onclick = (e) => {
        e.stopPropagation();
        activity = null;
        traceOpen = false;
        renderLiveActivity();
      };
    }
  }

  function focusChatBar() {
    const inp = stripEl?.querySelector("#cs-input");
    if (inp && document.activeElement !== inp) inp.focus();
  }

  function renderSession(sess) {
    ensureMounts();
    hitsEl.hidden = true;
    stripEl.hidden = false;
    document.body.classList.add("cruise-up", "copilot-strip-active");
    setHangarState({ mode: "hero", selected: sess.id, hovered: null });

    const msgs = Array.isArray(sess.messages) ? sess.messages : [];
    const connected = sess.status === "connected" || msgs.length > 0;
    phase = connected ? "connected" : "connecting";
    if (connected) disposeLoginTerm();

    const draft = stripEl.querySelector("#cs-input")?.value || "";

    if (!connected) {
      stripEl.innerHTML = `
        <div id="cs-blocked-slot" hidden></div>
        <div class="cs-status-pill" style="--cs-dot:${esc(sess.color || "#24D7B2")}">
          <span class="cs-pulse"></span>
          <span>${esc(sess.name)} boarding…</span>
        </div>
      `;
      startConnectingPoll(sess);
      return;
    }

    const sttOn = pluginCap("alexandria-voice", "stt");
    const voiceOn = pluginCap("alexandria-voice", "voice") && sttOn;

    stripEl.innerHTML = `
      <div class="cs-sky-chat" id="cs-sky-chat" ${msgs.length ? "" : "data-empty=\"1\""}>
        ${msgs.slice(-8).map((m) => `
          <div class="vsc-line ${esc(m.from)}">
            <span class="vsc-author">${esc(m.author || (m.from === "copilot" ? sess.name : "You"))}</span>
            <span class="vsc-text">${esc(m.text)}</span>
          </div>
        `).join("")}
      </div>
      <div class="cs-live-slot" id="cs-live-slot" hidden></div>
      <form class="cs-unfold-bar" id="cs-form">
        <input id="cs-input" type="text" autofocus placeholder="${activeSpace ? `Talk to ${esc(sess.name)}…` : `Say anything to ${esc(sess.name)}…`}" autocomplete="off" />
        ${sttOn ? `
          <button type="button" class="cs-mic-btn ${voiceRec?.mode === "stt" ? "recording" : ""}" id="cs-mic-btn" title="Voice typing · alex-stt (Alt+V)" aria-label="Voice typing">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
          </button>
        ` : ""}
        ${voiceOn ? `
          <button type="button" class="cs-mic-btn ${voiceRec?.mode === "duplex" ? "voice-live" : ""}" id="cs-voice-btn" title="Hands-free voice · alex-voice" aria-label="Hands-free voice">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v0M8 8v8M12 5v14M16 8v8M20 12v0"/></svg>
          </button>
        ` : ""}
        <button type="submit" class="cs-send-btn" aria-label="Send">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
        </button>
      </form>
    `;

    const sky = stripEl.querySelector("#cs-sky-chat");
    if (sky) sky.scrollTop = sky.scrollHeight;

    const form = stripEl.querySelector("#cs-form");
    const inp = stripEl.querySelector("#cs-input");
    const micBtn = stripEl.querySelector("#cs-mic-btn");
    const voiceBtn = stripEl.querySelector("#cs-voice-btn");
    if (micBtn) micBtn.onclick = () => toggleVoiceTyping("stt");
    if (voiceBtn) voiceBtn.onclick = () => toggleVoiceTyping("duplex");
    if (draft) inp.value = draft;
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (voiceRec) await stopVoiceTyping(false);
      const text = inp.value.trim();
      if (!text) return;
      inp.value = "";
      await fetch("/api/copilot/message", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text }),
      });
    };
    requestAnimationFrame(focusChatBar);
    setTimeout(focusChatBar, 120);
    renderLiveActivity();
  }

  async function boot() {
    ensureMounts();
    try {
      const [copRes, spRes, plRes] = await Promise.all([
        fetch("/api/copilot", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/spaces", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/plugins", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      if (plRes.ok && Array.isArray(plRes.plugins)) {
        plugins = plRes.plugins;
        renderProfilePlugins();
      }
      if (spRes.ok) {
        activeSpace = spRes.active || null;
        applySpaceTheme(activeSpace);
      }
      if (copRes.ok) {
        options = copRes.options || [];
        session = copRes.paired || null;
        activity = copRes.activity || null;
        if (session) renderSession(session);
        else renderSelect();
      }
    } catch {}
  }

  window.addEventListener("void-sse-event", (e) => {
    const d = e.detail;
    if (!d) return;
    if (d.type === "server_join") {
      showServerJoin(d);
    } else if (d.type === "copilot_activity") {
      activity = d.activity || null;
      renderLiveActivity();
    } else if (d.type === "plugins_updated" && Array.isArray(d.plugins)) {
      plugins = d.plugins;
      renderProfilePlugins();
      if (session) renderSession(session);
    } else if (d.type === "voice_audio") {
      playVoiceClip(d);
    } else if (d.type === "space_created" || d.type === "space_active") {
      activeSpace = d.space || activeSpace;
      applySpaceTheme(activeSpace);
      if (d.type === "space_created" && d.space) {
        showServerJoin({ name: `Space "${d.space.name}"`, color: "#24D7B2", is_copilot: false });
      }
      if (session) renderSession(session);
    } else if (d.type === "copilot_state") {
      session = d.session || null;
      if (session) renderSession(session);
      else renderSelect();
    } else if (d.type === "copilot_message" && d.session) {
      session = d.session;
      renderSession(session);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "v" && phase === "connected") {
      e.preventDefault();
      toggleVoiceTyping();
    } else if (e.key === "Escape" && voiceRec) {
      e.preventDefault();
      stopVoiceTyping(true);
    }
  });

  function init() {
    document.body.classList.add("cruise-up");
    boot();
    window.VoidCopilot = {
      get: () => session,
      getActivity: () => activity,
      select: selectShip,
      getPlugins: () => plugins,
      togglePlugin: togglePluginCap,
      reset: async () => {
        await fetch("/api/copilot", { method: "DELETE" });
        session = null;
        activity = null;
        traceOpen = false;
        setHangarState({ working: false });
        renderSelect();
      },
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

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
  let guest = false; // signed in, and not the owner: no copilot, only the chat of this Void
  let activity = null;
  let traceOpen = false;
  let elapsedTimer = null;
  let activeSpace = null;
  let plugins = [];
  let voiceConfig = { language: "pt", voice: "alex-ptbr", stream_tts: true };
  let liveCall = null; // { client, levelTimer, brainActive, speaking, steps, startedAt, streamingText }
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

  // The conversation and the canvas are drawn by web/app (Streamdown + json-render), inside this element.
  const VIEW_KEY = "void.chat.view";
  let terminalView = false;
  try { terminalView = localStorage.getItem(VIEW_KEY) === "terminal"; } catch {}
  let chatTerm = null; // { hcId, el, focus, close }: the terminal shown in place of the chat
  const chatEl = document.createElement("div");
  chatEl.id = "cs-sky-chat";
  chatEl.className = "cs-sky-chat";
  const headEl = document.createElement("div"); // the tabs (web/app/src/unit.tsx)
  headEl.className = "cs-head";
  const termEl = document.createElement("div"); // the terminal of another tab (web/app/src/tab-terminal.tsx)
  termEl.className = "cs-tab-term";
  const lineEl = document.createElement("div"); // all that is left of the conversation while the chat is small (web/app/src/fold.tsx)
  const asksEl = document.createElement("div"); // what waits for the person's yes: right above the line they type in
  asksEl.className = "cs-asks";

  const stuckLabel = () => (activity?.state === "error" ? activity.label || "Turn failed" : activity?.phase === "blocked" ? activity.label : "");

  function publishChat() {
    window.VoidChatState = (session || guest) && phase === "connected" ? {
      host: chatEl,
      head: headEl,
      line: lineEl,
      term: termEl,
      asks: asksEl,
      guest,
      name: session?.name || "Copilot",
      color: session?.color,
      messages: session?.messages || [],
      streaming: activity?.state === "working" ? String(activity.streaming_text || "").trim() : "",
      doing: activity?.state === "working" ? "Working…" : "",
      stuck: stuckLabel(),
    } : null;
    document.body.classList.toggle("chat-open", Boolean(window.VoidChatState));
    window.dispatchEvent(new Event("void-chat"));
    syncTerminalView();
  }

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

  async function toggleVoiceLanguage() {
    const nextLang = voiceConfig.language === "en" ? "pt" : "en";
    try {
      const r = await (await fetch("/api/voice/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ language: nextLang }),
      })).json();
      if (r.ok && r.config) {
        voiceConfig = r.config;
        renderProfilePlugins();
        if (liveCall) {
          stopLiveVoice();
          showServerJoin({ name: `Voice switched to ${voiceConfig.language.toUpperCase()} — click wave to reconnect`, color: "#24D7B2", is_copilot: false });
        }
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
        ${p.id === "alexandria-voice" && p.enabled ? `
          <div class="pp-row sub">
            <span>Voice &amp; Language</span>
            <button type="button" class="pp-toggle" id="pp-voice-lang" data-on="true">${voiceConfig.language === "en" ? "EN · alex-en" : "PT-BR · alex-ptbr"}</button>
          </div>
        ` : ""}
      `;
    }).join("");
    box.querySelectorAll(".pp-toggle[data-pid]").forEach((btn) => {
      btn.onclick = (e) => {
        e.stopPropagation();
        togglePluginCap(btn.dataset.pid, btn.dataset.cap || null);
      };
    });
    const langBtn = box.querySelector("#pp-voice-lang");
    if (langBtn) {
      langBtn.onclick = (e) => {
        e.stopPropagation();
        toggleVoiceLanguage();
      };
    }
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
      if (d.ok && !rec.gone && typeof d.text === "string" && d.text.trim()) {
        const inp = stripEl?.querySelector("#cs-input");
        const form = stripEl?.querySelector("#cs-form");
        if (inp) {
          const joined = [rec.prefix, d.text.trim()].filter(Boolean).join(" ");
          inp.value = joined;
          inp.dispatchEvent(new Event("input", { bubbles: true }));
          form?.classList.toggle("has-text", Boolean(joined));
          if (!byFinger.matches) inp.focus();
          inp.setSelectionRange(joined.length, joined.length);
        }
      }
    } catch {} finally {
      rec.inFlight = false;
    }
  }

  function appendLocalSkyMessage(from, author, text) {
    const clean = String(text || "").trim();
    if (!clean) return;
    const msg = {
      id: `lv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
      from,
      author,
      text: clean,
      ts: new Date().toISOString(),
    };
    if (session) {
      session.messages = [...(session.messages || []), msg].slice(-60);
    }
    publishChat();
  }

  function syncLiveVoiceActivity(label, phaseName = "listening") {
    if (!liveCall) return;
    activity = {
      copilot_id: "alex",
      transport: "studio.voice.v2",
      state: "working",
      phase: phaseName,
      label,
      started_at: liveCall.startedAt || Date.now(),
      streaming_text: liveCall.streamingText || "",
      steps: liveCall.steps.slice(-24),
      usage: null,
    };
    renderLiveActivity();
  }

  function stopLiveVoice() {
    const lc = liveCall;
    if (!lc) return;
    liveCall = null;
    clearInterval(lc.levelTimer);
    try { lc.client.close(); } catch {}
    const btn = stripEl?.querySelector("#cs-voice-btn");
    if (btn) {
      btn.classList.remove("voice-live");
      btn.style.removeProperty("--mic-level");
    }
    activity = null;
    traceOpen = false;
    renderLiveActivity();
  }

  async function toggleLiveVoice() {
    if (liveCall) {
      stopLiveVoice();
      return;
    }
    if (!pluginCap("alexandria-voice", "voice")) return;
    if (voiceRec) await stopVoiceTyping(false);

    const btn = stripEl?.querySelector("#cs-voice-btn");
    const langTag = voiceConfig.language === "en" ? "EN" : "PT-BR";

    try {
      const { LiveVoice } = await import("/matrix/alex-live-voice.js");
      const history = (session?.messages || []).slice(-12).map((m) => ({
        role: m.from === "human" ? "user" : "assistant",
        content: String(m.text || ""),
      }));

      const state = {
        client: null,
        levelTimer: null,
        brainActive: false,
        speaking: false,
        startedAt: Date.now(),
        streamingText: "",
        steps: [],
      };
      liveCall = state;
      btn?.classList.add("voice-live");
      syncLiveVoiceActivity(`Connecting Alex Voice (${langTag})…`, "connecting");

      const client = new LiveVoice(
        {
          ready() {
            if (liveCall !== state) return;
            client.start(true, false);
          },
          started() {
            if (liveCall !== state) return;
            state.startedAt = Date.now();
            syncLiveVoiceActivity(`Alex listening · ${langTag}`, "listening");
            state.levelTimer = setInterval(() => {
              if (liveCall !== state) return;
              const b = stripEl?.querySelector("#cs-voice-btn");
              if (b) b.style.setProperty("--mic-level", Math.min(1, (client.level || 0) * 1.4).toFixed(2));
            }, 45);
          },
          failure(message) {
            if (liveCall !== state) return;
            stopLiveVoice();
            showServerJoin({ name: message || "Alex Voice disconnected", color: "#e1495c", is_copilot: false });
          },
          playback(text) {
            if (liveCall !== state) return;
            state.speaking = Boolean(text);
            if (text) {
              syncLiveVoiceActivity(`Alex speaking · interrupt anytime`, "responding");
            } else if (!state.brainActive) {
              syncLiveVoiceActivity(`Alex listening · ${langTag}`, "listening");
            }
          },
          words(text) {
            if (liveCall !== state) return;
            appendLocalSkyMessage("human", session?.owner_name || "You", text);
            state.startedAt = Date.now();
            state.steps = [{
              id: `lv_heard_${Date.now().toString(36)}`,
              kind: "thinking",
              name: "Heard speech",
              detail: text.slice(0, 52),
              state: "done",
              started_at: Date.now(),
              duration_ms: 0,
            }];
            syncLiveVoiceActivity("Alex thinking…", "thinking");
          },
          mouthReply(text, meta) {
            if (liveCall !== state) return;
            appendLocalSkyMessage("copilot", "Alex", text);
            if (!meta?.ack && !state.brainActive) {
              state.streamingText = "";
            }
          },
          mouthSilence() {
            if (liveCall !== state) return;
            if (!state.brainActive && !state.speaking) {
              syncLiveVoiceActivity(`Alex listening · ${langTag}`, "listening");
            }
          },
          brainStarted(jobId, prompt) {
            if (liveCall !== state) return;
            state.brainActive = true;
            state.startedAt = Date.now();
            state.streamingText = "";
            state.steps.push({
              id: `br_${jobId}`,
              kind: "thinking",
              name: "Alex Hands working",
              detail: String(prompt || "").slice(0, 60),
              state: "active",
              started_at: Date.now(),
              duration_ms: null,
            });
            syncLiveVoiceActivity("Alex Hands working…", "tool");
          },
          brainTool(jobId, name, status) {
            if (liveCall !== state) return;
            const pretty = String(name || "tool").replaceAll("_", " ");
            if (status === "running") {
              state.steps.push({
                id: `bt_${jobId}_${name}_${state.steps.length}`,
                kind: "tool",
                name: `Running ${pretty}`,
                detail: "",
                state: "active",
                started_at: Date.now(),
                duration_ms: null,
              });
              syncLiveVoiceActivity(`Running ${pretty}`, "tool");
            } else {
              const last = [...state.steps].reverse().find((s) => s.kind === "tool" && s.state === "active");
              if (last) {
                last.state = status === "error" ? "error" : "done";
                last.duration_ms = Date.now() - last.started_at;
              }
              syncLiveVoiceActivity("Alex Hands working…", "thinking");
            }
          },
          brainDelta(_jobId, delta) {
            if (liveCall !== state || !delta) return;
            state.streamingText += delta;
            syncLiveVoiceActivity("Alex Hands finishing…", "responding");
          },
          brainDone(jobId, status) {
            if (liveCall !== state) return;
            state.brainActive = false;
            state.streamingText = "";
            const br = state.steps.find((s) => s.id === `br_${jobId}`);
            if (br) {
              br.state = status === "failed" ? "error" : "done";
              br.duration_ms = Date.now() - br.started_at;
            }
            if (!state.speaking) {
              syncLiveVoiceActivity(`Alex listening · ${langTag}`, "listening");
            }
          },
          event() {},
        },
        false,
        { mode: "studio.voice.v2", history },
      );
      state.client = client;
    } catch (err) {
      stopLiveVoice();
      showServerJoin({ name: `Alex Voice failed (${err?.message || "error"})`, color: "#e1495c", is_copilot: false });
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
    const b = stripEl?.querySelector("#cs-mic-btn");
    if (b) {
      b.classList.remove("recording");
      b.style.removeProperty("--mic-level");
    }
    if (flushFinal && rec.hasSpeech) {
      rec.inFlight = false;
      await flushAlexandriaTranscript(rec, true);
    }
  }

  // The chat turned to somebody else: what was dictated so far stays with whom it was for.
  addEventListener("void-aim", () => {
    if (!voiceRec) return;
    voiceRec.gone = true;
    void stopVoiceTyping(false);
  });

  async function toggleVoiceTyping(mode = "stt") {
    if (mode === "duplex") {
      await toggleLiveVoice();
      return;
    }
    if (liveCall) stopLiveVoice();
    if (voiceRec) {
      await stopVoiceTyping(true);
      return;
    }
    if (!pluginCap("alexandria-voice", "stt")) return;
    if (!navigator.mediaDevices?.getUserMedia) return;
    const btn = stripEl?.querySelector("#cs-mic-btn");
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
        mode: "stt",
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
        const b = stripEl?.querySelector("#cs-mic-btn");
        if (b) b.style.setProperty("--mic-level", Math.min(1, rms * 10).toFixed(2));
      };
      src.connect(proc);
      proc.connect(ctx.destination);
      rec.timer = setInterval(() => flushAlexandriaTranscript(rec, false), 1050);
      btn?.classList.add("recording");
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
    const visible = ["select", "hero"].includes(window.__voidHangarWanted.mode);
    document.body.classList.toggle("hangar-open", visible);
    if (visible && !rafId) rafId = requestAnimationFrame(drawHangar);
    if (!visible && rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  }

  function applySpaceTheme(space, spaces = []) {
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
      spacePillEl.hidden = !space || spaces.length < 2; // One space needs no name to tell it apart.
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
    const verb = typeof evt.verb === "string"
      ? evt.verb
      : (evt.is_copilot ? "boarded your ship" : "joined the Void");
    toast.innerHTML = `<span class="jt-dot"></span><span>${esc(evt.name || evt.actor_id)}${verb ? ` ${esc(verb)}` : ""}</span>`;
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
    const ws = new WebSocket(`${proto}//${location.host}/ws/hc/${encodeURIComponent(hcId)}?cols=${term.cols}&rows=${term.rows}`);
    ws.binaryType = "arraybuffer";
    ws.onmessage = (ev) => term.write(typeof ev.data === "string" ? ev.data : new Uint8Array(ev.data));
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

  function drawHangar(now) {
    window.VoidSpatial25D?.drawBackground(now);
    window.VoidFleet?.draw();
    syncHangarHits();
    rafId = requestAnimationFrame(drawHangar);
  }

  function renderSelect() {
    ensureMounts();
    disposeLoginTerm();
    stopElapsedTicker();
    if (liveCall) stopLiveVoice();
    activity = null;
    traceOpen = false;
    phase = "select";
    preflightRes = null;
    publishChat();
    setHangarState({ mode: "select", selected: null, hovered: null, working: false });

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
  }

  async function selectShip(id) {
    const spec = options.find((o) => o.id === id);
    if (!spec) return;
    phase = "preflight";
    hitsEl.hidden = true;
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
    window.__voidBoarded = spec.id; // dock.js flies the chosen ship to its place once it is ready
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

    publishChat();

    // One quiet line; what the copilot did, and its terminal, are inside for whoever wants the details.
    const slot = stripEl?.querySelector("#cs-live-slot");
    if (!slot) return;
    // Redrawing under a pressed button would lose the click.
    if (slot.matches(":active")) {
      addEventListener("pointerup", () => setTimeout(renderLiveActivity), { once: true });
      return;
    }

    if (!working && !errored && !session?.hc_id && !activity?.steps?.length) {
      slot.hidden = true;
      slot.innerHTML = "";
      return;
    }

    const accent = session?.color || "#24D7B2";
    const elapsed = activity?.started_at ? fmtElapsed(Date.now() - activity.started_at) : "0.0s";
    const steps = Array.isArray(activity?.steps) ? activity.steps : [];
    const label = stuckLabel() || (working ? "Working…" : "Details"); // which commands, only inside
    const tokens = activity?.usage?.total_tokens || 0;

    slot.hidden = false;
    slot.innerHTML = `
      ${traceOpen ? `
        <div class="cs-trace" id="cs-trace">
          ${steps.length ? `<div class="ct-steps">
            ${steps.map((st) => `
              <div class="ct-step" data-state="${esc(st.state)}">
                <span class="ct-ico">${st.state === "active" ? "●" : st.state === "error" ? "×" : "✓"}</span>
                <span class="ct-name">${esc(st.name)}</span>
                ${st.detail ? `<span class="ct-detail">${esc(st.detail)}</span>` : ""}
                <span class="ct-dur">${st.duration_ms != null ? fmtElapsed(st.duration_ms) : (st.state === "active" && st.started_at ? fmtElapsed(Date.now() - st.started_at) : "")}</span>
              </div>
            `).join("")}
          </div>` : ""}
          <div class="ct-foot">
            <span class="ct-meta">${steps.length ? `${steps.length} ${steps.length === 1 ? "step" : "steps"}` : ""}${tokens ? ` · ${tokens.toLocaleString()} tok` : ""}</span>
            <span class="ct-actions">
              ${session?.hc_id ? `<button type="button" class="ct-stop" id="ct-term" title="hc attach ${esc(session.term_name || session.hc_id)}">Terminal</button>` : ""}
              ${working ? `<button type="button" class="ct-stop" id="ct-stop">Stop</button>` : ""}
              ${errored ? `<button type="button" class="ct-stop" id="ct-dismiss">Dismiss</button>` : ""}
            </span>
          </div>
        </div>
      ` : ""}
      <button type="button" class="cs-whisper ${errored ? "error" : working ? "" : "idle"}" id="cs-whisper" style="--cw-dot:${esc(accent)}" aria-expanded="${traceOpen}">
        <span class="cw-dot"></span>
        <span class="cw-label">${esc(label)}</span>
        ${working ? `<span class="cw-time" id="cw-elapsed">${elapsed}</span>` : ""}
        <span class="cw-chev">${traceOpen ? "▾" : "▸"}</span>
      </button>
    `;

    const whisperBtn = slot.querySelector("#cs-whisper");
    if (whisperBtn) {
      whisperBtn.onclick = () => {
        if (activity?.phase === "blocked") {
          setTerminalView(true);
          return;
        }
        traceOpen = !traceOpen;
        renderLiveActivity();
      };
    }
    const termBtn = slot.querySelector("#ct-term");
    if (termBtn) termBtn.onclick = () => setTerminalView(true);
    const stopBtn = slot.querySelector("#ct-stop");
    if (stopBtn) {
      stopBtn.onclick = (e) => {
        e.stopPropagation();
        if (liveCall) { stopLiveVoice(); return; }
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

  // The copilot is a real program in a real terminal: this puts that terminal in the chat's place.
  function setTerminalView(on) {
    terminalView = on;
    if (on) window.VoidUnit.home(); // it is in Claude's own tab, open
    try { localStorage.setItem(VIEW_KEY, on ? "terminal" : "chat"); } catch {}
    syncTerminalView();
    setTimeout(() => { // once it is on screen, unless the click that closed it went to another field
      if (on || document.activeElement === document.body) focusChatBar();
    }, 60);
  }

  // This terminal is in Claude's own tab. Another tab can have one, too, which looks after itself.
  const inTerminal = () => stripEl.dataset.terminal === "claude" && document.body.classList.contains("chat-terminal");
  window.addEventListener("void-aim", () => { syncTerminalView(); if (inTerminal()) chatTerm.focus(); });
  window.addEventListener("void-terminal", syncTerminalView);
  // A small chat keeps its terminal running out of sight. The press that opens it goes on there.
  window.addEventListener("void-chat-fold", (e) => {
    syncTerminalView();
    if (e.detail.first || !inTerminal()) return;
    chatTerm.toEnd();
    chatTerm.focus();
  });

  function syncTerminalView() {
    const hcId = terminalView && phase === "connected" && window.VoidWorkbench ? session?.hc_id : null;
    const shown = window.VoidUnit?.atHome() !== false ? hcId && "claude" : phase === "connected" && !guest && window.VoidUnit.terminal() && "tab";
    stripEl.dataset.terminal = shown || "";
    document.body.classList.toggle("chat-terminal", Boolean(shown) && !stripEl.classList.contains("small"));
    if (chatTerm && (chatTerm.hcId !== hcId || !chatTerm.el.isConnected)) {
      chatTerm.close();
      chatTerm.el.remove();
      chatTerm = null;
    }
    if (!hcId || chatTerm) return;
    const el = document.createElement("div");
    el.className = "cs-term";
    el.innerHTML = `<button type="button" class="cs-term-back" title="Back to the chat">Chat</button><div class="cs-term-mount"></div>`;
    el.querySelector("button").onclick = () => setTerminalView(false);
    stripEl.append(el);
    if (window.VoidViewer?.()?.role !== "owner") el.append(Object.assign(document.createElement("p"), { className: "cs-term-note", textContent: "You can only watch here. To write to it, press Chat." }));
    chatTerm = { hcId, el, ...window.VoidWorkbench.mountTerminal(el.querySelector(".cs-term-mount"), hcId) };
  }

  const byFinger = matchMedia("(pointer: coarse)"); // there the keyboard comes only when somebody asks for it, and stays while they write
  function focusChatBar() {
    if (byFinger.matches) return;
    if (document.body.classList.contains("chat-terminal")) { if (inTerminal()) chatTerm.focus(); return; }
    const inp = stripEl?.querySelector("#cs-input");
    if (!inp || document.activeElement === inp) return;
    stripEl.dataset.quiet = ""; // nobody pressed it: a small chat stays small
    inp.focus();
    delete stripEl.dataset.quiet;
  }

  function renderSession(sess) {
    ensureMounts();
    hitsEl.hidden = true;
    stripEl.hidden = false;

    const msgs = Array.isArray(sess.messages) ? sess.messages : [];
    const connected = guest || sess.status === "connected" || msgs.length > 0;
    phase = connected ? "connected" : "connecting";
    if (connected) disposeLoginTerm();
    setHangarState({ mode: connected ? "off" : "hero", selected: sess.id, hovered: null });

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
    const voiceOn = !guest && window.VoidViewer?.()?.role === "owner" && pluginCap("alexandria-voice", "voice") && sttOn;

    // Rebuild the input only when it looks different, so a new message never moves the cursor.
    const look = JSON.stringify([sess.id, sttOn, voiceOn, Boolean(activeSpace)]);
    if (stripEl.querySelector("#cs-form")?.dataset.look === look) {
      renderLiveActivity();
      return;
    }
    const draft = stripEl.querySelector("#cs-input")?.value || "";

    // Only the line to write in is made again. A conversation that leaves the page for a moment comes back at its top.
    const stay = [headEl, chatEl, lineEl, termEl, asksEl, chatTerm?.el];
    for (const el of [...stripEl.children]) if (!stay.includes(el)) el.remove();
    if (chatEl.parentElement !== stripEl) stripEl.prepend(headEl, chatEl, lineEl, termEl);
    lineEl.insertAdjacentHTML("afterend", `
      <div class="cs-live-slot" id="cs-live-slot" hidden></div>
      <form class="cs-unfold-bar" id="cs-form">
        <input id="cs-input" type="text" ${byFinger.matches ? "" : "autofocus"} enterkeyhint="send" autocomplete="off" />
        ${sttOn ? `
          <button type="button" class="cs-mic-btn ${voiceRec?.mode === "stt" ? "recording" : ""}" id="cs-mic-btn" title="Voice typing · alex-stt (Alt+V)" aria-label="Voice typing">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
          </button>
        ` : ""}
        ${voiceOn ? `
          <button type="button" class="cs-mic-btn ${liveCall ? "voice-live" : ""}" id="cs-voice-btn" title="Alex Live Voice · Hands + Mouth + Ears (studio.voice.v2)" aria-label="Alex Live Voice">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v0M8 8v8M12 5v14M16 8v8M20 12v0"/></svg>
          </button>
        ` : ""}
        <button type="submit" class="cs-send-btn" aria-label="Send">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
        </button>
      </form>
    `);
    stripEl.querySelector("#cs-form").before(asksEl);

    const form = stripEl.querySelector("#cs-form");
    const inp = stripEl.querySelector("#cs-input");
    const micBtn = stripEl.querySelector("#cs-mic-btn");
    const voiceBtn = stripEl.querySelector("#cs-voice-btn");
    if (micBtn) micBtn.onclick = () => toggleVoiceTyping("stt");
    if (voiceBtn) voiceBtn.onclick = () => toggleLiveVoice();
    if (draft) inp.value = draft;
    form.dataset.look = look;
    form.onmousedown = (e) => { if (byFinger.matches && e.target.closest(".cs-send-btn")) e.preventDefault(); }; // the field keeps the keyboard
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (voiceRec) await stopVoiceTyping(false);
      const text = inp.value.trim();
      if (!text) return;
      inp.value = "";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      const toCopilot = window.VoidUnit.aim().to === "claude";
      if (toCopilot && liveCall?.client) {
        appendLocalSkyMessage("human", session?.owner_name || "You", text);
        liveCall.client.sendUtterance(text);
        return;
      }
      // A slash command answers in the terminal, not in the chat.
      if (toCopilot && /^\/[a-z]/i.test(text)) setTerminalView(true);
      await window.VoidUnit.deliver(text);
    };
    requestAnimationFrame(focusChatBar);
    setTimeout(focusChatBar, 120);
    renderLiveActivity();
  }

  function renderWhoever() {
    if (session || guest) renderSession(session || {});
    else renderSelect();
  }

  async function boot() {
    ensureMounts();
    try {
      const [copRes, spRes, plRes, vcRes] = await Promise.all([
        fetch("/api/copilot", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/spaces", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/plugins", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
        fetch("/api/voice/config", { cache: "no-store" }).then((r) => r.json()).catch(() => ({})),
      ]);
      if (vcRes.ok && vcRes.config) voiceConfig = vcRes.config;
      if (plRes.ok && Array.isArray(plRes.plugins)) {
        plugins = plRes.plugins;
        renderProfilePlugins();
      }
      if (spRes.ok) {
        activeSpace = spRes.active || null;
        applySpaceTheme(activeSpace, spRes.spaces);
      }
      if (copRes.ok) {
        options = copRes.options || [];
        session = copRes.paired || null;
        activity = copRes.activity || null;
        guest = Boolean(copRes.guest);
        renderWhoever();
      }
    } catch {}
  }

  window.addEventListener("void-sse-event", (e) => {
    const d = e.detail;
    if (!d) return;
    if (d.type === "init") {
      fetch("/api/copilot", { cache: "no-store" })
        .then((r) => r.json())
        .then((res) => {
          if (!res?.ok) return;
          options = res.options || options;
          session = res.paired || null;
          activity = res.activity || null;
          guest = Boolean(res.guest);
          renderWhoever();
        })
        .catch(() => {});
    } else if (d.type === "server_join") {
      showServerJoin(d);
    } else if (d.type === "copilot_activity") {
      activity = d.activity || null;
      renderLiveActivity();
    } else if (d.type === "plugins_updated" && Array.isArray(d.plugins)) {
      plugins = d.plugins;
      renderProfilePlugins();
      if (session) renderSession(session);
    } else if (d.type === "voice_config_updated" && d.config) {
      voiceConfig = d.config;
      renderProfilePlugins();
    } else if (d.type === "voice_audio") {
      playVoiceClip(d);
    } else if (d.type === "space_created" || d.type === "space_active") {
      activeSpace = d.space || activeSpace;
      applySpaceTheme(activeSpace, d.spaces);
      if (d.type === "space_created" && d.space) {
        showServerJoin({ name: `Space "${d.space.name}"`, color: "#24D7B2", is_copilot: false });
      }
      if (session) renderSession(session);
    } else if (d.type === "copilot_state") {
      session = d.session || null;
      if (session) {
        renderSession(session);
      } else {
        renderSelect();
        if (d.ejected) {
          showServerJoin({
            name: d.ejected.name || d.ejected.copilot_id,
            verb: "ejected — choose your next ship",
            color: d.ejected.color || "#AC8AFF",
            is_copilot: false,
          });
        }
      }
    } else if (d.type === "copilot_message" && d.session) {
      session = d.session;
      renderSession(session);
    }
  });

  window.addEventListener("keydown", (e) => {
    if (e.altKey && e.key.toLowerCase() === "v" && phase === "connected") {
      e.preventDefault();
      toggleVoiceTyping();
    } else if (e.key === "Escape" && liveCall) {
      e.preventDefault();
      stopLiveVoice();
    } else if (e.key === "Escape" && voiceRec) {
      e.preventDefault();
      stopVoiceTyping(true);
    }
  });

  function init() {
    boot();
    window.VoidCopilot = {
      get: () => session,
      getActivity: () => activity,
      /** Whether what the copilot does now is for who sits here: they were the last to ask it something. */
      forMe: () => { const by = session?.messages?.findLast((m) => m.from === "human")?.author_id, me = window.VoidViewer?.()?.id; return !by || !me || by === me; },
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

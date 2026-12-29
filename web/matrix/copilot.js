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
  let voiceStatus = null; // what the speech service of this Void has, from /api/voice/config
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
  const filesEl = document.createElement("div"); // what goes along with the words (web/app/src/attach.tsx)
  filesEl.className = "cs-files";

  const stuckLabel = () => (activity?.state === "error" ? activity.label || "Turn failed" : activity?.phase === "blocked" ? activity.label : "");

  function publishChat() {
    window.VoidChatState = (session || guest) && phase === "connected" ? {
      host: chatEl,
      head: headEl,
      line: lineEl,
      term: termEl,
      asks: asksEl,
      files: filesEl,
      guest,
      talk: session?.asks, // an admin's page: whom they ask, in a talk of their own. The owner's words with the copilot never come here.
      name: session?.name || "Copilot",
      color: session?.color,
      messages: session?.messages || [],
      streaming: activity?.state === "working" ? String(activity.streaming_text || "").trim() : "",
      breaks: activity?.state === "working" ? activity.breaks || [] : [],
      doing: activity?.state === "working" ? "Working…" : "",
      since: activity?.state === "working" ? activity.started_at : null,
      stuck: stuckLabel(),
      renews: session?.renewal?.note !== undefined, // it has handed over, and its next session comes on board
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

  /** Whether this browser gives a microphone, and Void has what hears it. */
  const canHear = (cap) => Boolean(navigator.mediaDevices?.getUserMedia) && voiceStatus?.configured !== false && pluginCap("alexandria-voice", cap);

  /** Talking needs the voice program on the computer Void runs on, too. */
  const canTalk = () => canHear("stt") && canHear("voice") && voiceStatus?.alex_serve_ready !== false;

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
          stopLiveVoice("The voice speaks the other language now. Press the button to talk again.");
        }
      }
    } catch {}
  }

  function renderProfilePlugins() {
    const box = document.getElementById("profile-plugins");
    if (!box) return;
    if (!plugins.length) { box.hidden = true; return; }
    box.hidden = false;
    const open = box.querySelector("details")?.open ?? false;
    box.innerHTML = `<details${open ? " open" : ""}><summary class="pp-title">Plugins</summary><div class="pp-list">` + plugins.map((p) => {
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
    }).join("") + "</div></details>";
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
      audio.play().catch((err) => {
        if (err.name === "AbortError") return; // the next one took its place
        sayVoice(err.name === "NotAllowedError" ? "The browser held back a spoken reply. Its words are in the chat. Press anywhere on this page, and the next one is heard." : "A spoken reply could not be played. Its words are in the chat.");
      });
    } catch {}
  }

  // Voice typing. While a sentence is spoken, the speech service is asked for its words so far, again and again: they stand in the
  // field in a lighter tone until the sentence is over (a rest, or LONGEST) and its words are sure. One request at a time, and in
  // between Void waits half as long as the last one took, so that others get their turn. Pieces under SHORTEST are not taken for
  // a sentence: of those the service loses words. After an answer that took longer than SLOW ms it asks for whole sentences only, until
  // one comes quickly again: a busy service gets no more work than the sound itself. Silence stays here. A sound is thrown away as soon as its words are sure.
  const BLOCK_S = 0.1, REST = 5, FRESH = 8, SHORTEST = 40, LONGEST = 90, BEFORE = 3, SILENCE = 15, SLOW = 3000; // blocks of BLOCK_S: FRESH is how much is new before it asks again, BEFORE what goes along from before the voice, SILENCE ends a short one, too
  const newPiece = () => ({ blocks: [], levels: [], heard: 0, stands: 0, words: "" }); // `heard`: how many of its blocks `words` are of; `stands`: for how many some words are in the field
  let voiceRec = null; // the one that listens: { stream, ctx, tap, rate, hops, piece, queue, total, settled, unsure, heard, room, waves, loudest, writing, askedAt, restUntil, slow, misses, trouble, failed, soundAt, voiceAt, wordless, words, aim, after, next, ending, timer, awake }
  let keptRec = null; // the last one that ended, while its words are still being written, or wait for one press to try again
  let aims = 0; // how often the chat turned to somebody else
  let asking = Promise.resolve(); // the request that is on its way
  let micAsked = ""; // "asked" while the browser asks for the microphone, "off" when it is not wanted any more
  let allWritten = 0; // until when the button shows that all of it is there
  let voiceNote = "";

  /** One plain sentence right above the field: what is wrong, and what to do. */
  function sayVoice(text = "") {
    if (voiceNote === text) return;
    voiceNote = text;
    showVoiceNote();
  }
  function showVoiceNote() {
    const el = stripEl?.querySelector("#cs-voice-note");
    if (!el) return;
    el.hidden = !voiceNote;
    el.textContent = voiceNote;
  }

  /** A device that can is felt when it begins and ends to listen. */
  const buzz = (...ms) => navigator.vibrate?.(ms);

  // ---- The button says the rest: whether it listens, how loud the voice is, and how much of the sound has become words ----
  const RING = `<svg class="cs-ring" viewBox="0 0 44 44" aria-hidden="true"><circle cx="22" cy="22" r="20"/><circle class="cs-done" cx="22" cy="22" r="20" pathLength="100"/></svg>`, WAVES = `<span class="cs-waves" aria-hidden="true"><i></i><i></i><i></i><i></i><i></i></span>`;
  const MIC_SAYS = { "": "Voice typing", asked: "The microphone starts", on: "Stop voice typing", writing: "Writing what you said", done: "All is written", failed: "Try again to write what you said" };

  /** How much of what was recorded has become words, or is silence. Nothing here is guessed. */
  function written() {
    let total = 0, done = 0;
    for (const rec of new Set([keptRec, voiceRec])) if (rec) {
      total += rec.total;
      done += rec.settled;
      for (const piece of [...rec.queue, rec.piece]) {
        const limit = piece.limit ?? voiceLimit(rec);
        let n = Math.max(piece.heard, piece.stands);
        while (n < piece.levels.length && piece.levels[n] <= limit) n++;
        done += n;
        if (n < piece.levels.length) break;
      }
    }
    return total ? done / total : 0;
  }
  function showMic() {
    const btn = stripEl?.querySelector("#cs-mic-btn");
    if (!btn) return;
    const state = micAsked === "asked" ? "asked" : voiceRec && !voiceRec.ending ? "on" : keptRec?.failed ? "failed" : voiceRec || keptRec ? "writing" : Date.now() < allWritten ? "done" : "";
    btn.style.setProperty("--done", state === "done" ? 1 : written().toFixed(3));
    if (btn.dataset.voice === state) return;
    btn.dataset.voice = state;
    btn.setAttribute("aria-label", MIC_SAYS[state]);
    if (state !== "on") for (const i of [0, 1, 2]) btn.style.removeProperty(`--w${i}`);
  }
  /** The bars of a button that listens: the last three moments of real sound, from the middle outwards. They rest below what counts as a voice, and are full at the loudest this voice was lately. */
  function moveWaves(btn, of, level) {
    const limit = voiceLimit(of);
    of.loudest = Math.max(level, (of.loudest || 0) * 0.995, limit * 3);
    of.waves = [Math.max(0, Math.log(level / limit) / Math.log(of.loudest / limit)) ** 1.5, ...(of.waves || [0, 0])].slice(0, 3);
    of.waves.forEach((w, i) => btn?.style.setProperty(`--w${i}`, w.toFixed(2)));
  }
  /** The quietest lately; it learns when the room gets louder. A microphone that only just starts is quieter than any room. */
  function learnRoom(of, level) {
    if (of.heard || level > 0.0001) of.heard = (of.heard || 0) + 1;
    of.room = Math.max(0.0001, of.heard > 3 ? Math.min(level, of.room * 1.02) : level);
  }
  const loudness = (sound) => { let sum = 0; for (const v of sound) sum += (v / 32768) ** 2; return Math.sqrt(sum / sound.length); };

  /** A phone whose screen goes dark ends what listens. */
  const keepAwake = () => navigator.wakeLock?.request("screen").catch(() => null);

  const micTrouble = (err) => ({
    NotAllowedError: "This page may not use the microphone. Allow it in the browser's settings, then press again.",
    NotFoundError: "There is no microphone on this device.",
    NotReadableError: "Another app holds the microphone. Close it, then press again.",
  })[err?.name] || `The microphone does not start (${err?.name || "unknown"}). Load the page again, then press again.`;

  function joined(chunks) {
    const all = new Int16Array(chunks.reduce((n, c) => n + c.length, 0));
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.length; }
    return all;
  }

  function encodePcm16Wav(chunks, srcRate, targetRate = 16000) {
    const merged = joined(chunks), ratio = srcRate / targetRate;
    const pcm = Int16Array.from({ length: Math.floor(merged.length / ratio) }, (_, i) => merged[Math.floor(i * ratio)]);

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

  /** The chat turned to somebody else since: what was dictated stays with whom it was for. */
  const gone = (rec) => rec.aim !== aims;

  /** Phones differ in how loud a voice arrives, so it is what stands out from the quiet of this room. */
  const voiceLimit = (of) => Math.max(0.0005, of.room * 2);
  /** Whether a voice is in what of `piece` was not heard, or so shortly before that a word may have been cut in two. */
  const isFresh = (rec, piece) => { const limit = piece.limit ?? voiceLimit(rec); return piece.heard < piece.levels.length && piece.levels.some((l, i) => i >= piece.heard - 3 && l > limit); };

  /** Ends the open piece after `count` blocks. What it says is sure once it was heard as a whole. */
  function cutPiece(rec, count) {
    const { piece } = rec, next = newPiece();
    next.blocks = piece.blocks.splice(count);
    next.levels = piece.levels.splice(count);
    next.stands = Math.max(0, piece.stands - count);
    piece.stands = Math.min(piece.stands, count);
    if (piece.heard > count) Object.assign(piece, { heard: 0, within: true }); // its words so far are also of what comes after it
    piece.limit = voiceLimit(rec);
    rec.queue.push(piece);
    rec.piece = next;
  }

  /** `mic` is a few milliseconds of sound; a block of BLOCK_S is what is looked at. */
  function takeSound(rec, mic) {
    rec.hops.push(mic);
    const n = rec.hops.length, whole = n * mic.length >= BLOCK_S * rec.rate;
    if (whole || n === 6) { // twice in a block
      if (!rec.ending && rec.room) moveWaves(stripEl?.querySelector("#cs-mic-btn"), rec, loudness(joined(rec.hops.slice(-6))));
    }
    if (!whole) return;
    const block = joined(rec.hops), level = loudness(block), now = Date.now(), { piece } = rec;
    rec.hops = [];
    if (level > 0) rec.soundAt = now;
    learnRoom(rec, level);
    if (level > voiceLimit(rec)) rec.voiceAt = now;
    rec.total++;
    piece.blocks.push(block);
    piece.levels.push(level);
    const limit = voiceLimit(rec), first = piece.levels.findIndex((l) => l > limit), length = piece.blocks.length - first;
    if (first < 0) {
      if (piece.blocks.length > 30 && piece.heard) cutPiece(rec, piece.blocks.length);
      else if (piece.blocks.length > 30) { piece.blocks.shift(); piece.levels.shift(); rec.settled++; } // silence
    } else if (length >= LONGEST) {
      let at = first + (length >> 1);
      for (let i = at; i < piece.levels.length; i++) if (piece.levels[i] < piece.levels[at]) at = i;
      cutPiece(rec, at + 1);
    } else if (piece.levels.slice(length >= SHORTEST ? -REST : -SILENCE).every((l) => l <= limit)) cutPiece(rec, piece.blocks.length - 2); // the next word may begin in what stays
    void writeOn(rec);
    showMic();
  }

  /** Puts words at the end of the field, instead of those that were not sure yet. `unsure` ones stand in a lighter tone. */
  function putWords(rec, sure, unsure = "") {
    const inp = stripEl?.querySelector("#cs-input"), old = rec.unsure;
    if (!inp) return;
    const all = inp.value.replace(/[^\S\n]+$/, ""), untouched = all.endsWith(old);
    if (!untouched) { // somebody changed them by hand: that stays, and only what was said since is added
      if (!sure) return;
      sure = sure.split(" ").slice(old.split(" ").length).join(" ");
    }
    const here = document.activeElement === inp && inp.selectionStart < inp.value.length ? [inp.selectionStart, inp.selectionEnd] : null;
    const before = untouched ? all.slice(0, all.length - old.length).replace(/[^\S\n]+$/, "") : all, said = [sure, unsure].filter(Boolean).join(" ");
    inp.value = before + (before && said && !before.endsWith("\n") ? " " : "") + said; // a line that was begun stays one
    rec.unsure = unsure;
    inp.dispatchEvent(new Event("input", { bubbles: true }));
    inp.setSelectionRange(...(here || [inp.value.length, inp.value.length]));
    if (!here) inp.scrollTop = inp.scrollHeight; // the newest words are in sight
    showTone();
  }
  /** A field has one colour. So while words are unsure, the same text is drawn over it in two. */
  function showTone() {
    const inp = stripEl?.querySelector("#cs-input"), el = stripEl?.querySelector("#cs-tone"), unsure = [keptRec, voiceRec].find((r) => r?.unsure)?.unsure;
    if (!inp || !el) return;
    el.hidden = !unsure || !inp.value.endsWith(unsure);
    if (el.hidden) return;
    const { font, lineHeight, padding, letterSpacing } = getComputedStyle(inp);
    Object.assign(el.style, { font, lineHeight, padding, letterSpacing, whiteSpace: "pre-wrap", left: `${inp.offsetLeft}px`, top: `${inp.offsetTop}px`, width: `${inp.clientWidth}px`, height: `${inp.clientHeight}px` });
    el.replaceChildren(inp.value.slice(0, -unsure.length), Object.assign(document.createElement("span"), { textContent: unsure }));
    el.scrollLeft = inp.scrollLeft; el.scrollTop = inp.scrollTop;
  }

  /** What the service answers to the first `count` blocks of a piece, after everything that was asked before. */
  async function hear(rec, piece, count) {
    const limit = piece.limit ?? voiceLimit(rec), from = Math.max(0, piece.levels.findIndex((l) => l > limit) - BEFORE), body = encodePcm16Wav(piece.blocks.slice(from, count), rec.rate);
    const res = await (asking = asking.then(() => fetch("/api/voice/transcribe", {
      method: "POST",
      headers: { "Content-Type": "audio/wav" },
      body,
      signal: AbortSignal.timeout(100_000), // after the bridge's own
    })).catch(() => null)), said = await res?.json().catch(() => null);
    return { ok: Boolean(said?.ok), text: String(said?.text || "").trim().replace(/\s+/g, " "), status: res?.status };
  }

  /** Writes on: first the pieces that are over, then what is there of the open one. It ends when there is nothing new, or no answer. */
  function writeOn(rec) {
    return rec.writing ||= (async () => {
      await rec.after; // what was said before stands before
      while (!gone(rec) && !rec.failed) {
        const over = rec.queue[0], piece = over || rec.piece, count = piece.blocks.length;
        if (!isFresh(rec, piece)) {
          if (!over) break;
          rec.queue.shift();
          rec.settled += count;
          rec.wordless = piece.words ? 0 : rec.wordless + (piece.heard ? count * BLOCK_S : 0);
          if (piece.words) putWords(rec, piece.words, piece.within ? rec.unsure.split(" ").slice(piece.words.split(" ").length).join(" ") : "");
          else if (rec.unsure && !piece.within) putWords(rec, "");
          continue;
        }
        if (!over && (count - piece.heard < FRESH || rec.ending || rec.slow)) break;
        if (performance.now() < rec.restUntil && !rec.ending && (!over || rec.misses)) break;
        const from = performance.now();
        rec.askedAt = Date.now();
        const { ok, text, status } = await hear(rec, piece, count);
        rec.askedAt = 0;
        const took = performance.now() - from;
        rec.restUntil = performance.now() + (ok ? took / 2 : 2000);
        rec.slow = took > SLOW;
        if (gone(rec)) break;
        if (!ok) {
          rec.misses++;
          rec.trouble = !status ? "Void does not answer." : status === 401 ? "You are signed out." : status === 403 ? "Voice typing is turned off in this Void." : `The speech service does not answer (${status}).`;
          break;
        }
        rec.misses = 0;
        if (text) rec.words = true;
        piece.stands = Math.min(count, piece.blocks.length);
        if (count <= piece.blocks.length) Object.assign(piece, { heard: count, words: text });
        else { // it was cut shorter meanwhile
          piece.within = true;
          (rec.queue[rec.queue.indexOf(piece) + 1] || rec.piece).stands = count - piece.blocks.length;
        }
        if (piece !== rec.queue[0] || isFresh(rec, piece)) putWords(rec, "", text);
        showMic();
      }
    })().finally(() => { rec.writing = null; showMic(); });
  }

  const noteOf = (rec) => {
    const now = Date.now(), askedAt = keptRec?.askedAt || rec.askedAt;
    if (rec.failed) return `${rec.failed} Press the button to try again.`;
    if (rec.misses > 1) return `${rec.trouble} What you say is kept.`;
    if (!rec.ending && now - rec.soundAt > 2500) return "The microphone gives no sound. Close other apps that use it, then press it again.";
    if (askedAt && now - askedAt > 6000) return "Still writing…";
    if (!rec.ending && now - rec.voiceAt > (rec.words ? 20_000 : 5000)) return "No voice to hear. Speak closer to the microphone.";
    return rec.wordless > 5 ? "There is sound, but no words in it. Speak closer to the microphone." : "";
  };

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

  function showTalk() {
    const btn = stripEl?.querySelector("#cs-voice-btn"), state = !liveCall ? "" : liveCall.levelTimer ? "on" : "asked";
    if (!btn) return;
    btn.dataset.voice = state;
    btn.setAttribute("aria-label", { "": "Talk by voice", asked: "Getting ready to talk", on: "Stop talking" }[state]);
    if (!state) for (const i of [0, 1, 2]) btn.style.removeProperty(`--w${i}`);
  }

  function stopLiveVoice(why = "") {
    const lc = liveCall;
    if (!lc) return;
    liveCall = null;
    buzz(12, 70, 12);
    sayVoice(why || (keptRec ? noteOf(keptRec) : ""));
    lc.awake?.then((lock) => lock?.release());
    clearInterval(lc.levelTimer);
    try { lc.client.close(); } catch {}
    showTalk();
    activity = null;
    traceOpen = false;
    renderLiveActivity();
  }

  async function toggleLiveVoice() {
    if (liveCall) {
      stopLiveVoice();
      return;
    }
    if (!canTalk()) return;
    const state = {
      client: null,
      awake: null,
      levelTimer: null,
      brainActive: false,
      speaking: false,
      startedAt: Date.now(),
      streamingText: "",
      steps: [],
    };
    liveCall = state;
    showTalk();
    buzz(18);
    const written = await stopVoiceTyping();
    if (liveCall !== state) return;
    if (!written) return stopLiveVoice(); // the line about it stands
    sayVoice("Getting ready to talk…");
    const langTag = voiceConfig.language === "en" ? "EN" : "PT-BR";

    try {
      const { LiveVoice } = await import("/matrix/alex-live-voice.js");
      const history = (session?.messages || []).slice(-12).map((m) => ({
        role: m.from === "human" ? "user" : "assistant",
        content: String(m.text || ""),
      }));

      if (liveCall !== state) return;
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
            state.awake = keepAwake();
            sayVoice("Listening. Just speak.");
            syncLiveVoiceActivity(`Alex listening · ${langTag}`, "listening");
            state.levelTimer = setInterval(() => {
              if (liveCall !== state) return;
              learnRoom(state, client.level || 0);
              moveWaves(stripEl?.querySelector("#cs-voice-btn"), state, client.level || 0); // the voice of whoever speaks
            }, 50);
            showTalk();
          },
          failure(message, cause) {
            if (liveCall !== state) return;
            stopLiveVoice(cause ? micTrouble(cause) : message);
          },
          turnFailed(code) {
            if (liveCall !== state) return;
            sayVoice(code === "tts_failed" ? "The voice that speaks does not come. It sleeps when nobody uses it and takes about four minutes to wake. The answer is in the chat." : code === "asr_failed" ? "That could not be heard. Please say it again." : "No answer came. Please say it again.");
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
            sayVoice();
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
      if (liveCall === state) stopLiveVoice(`Talking does not start (${err?.message || "unknown"}). Load the page again, then press again.`);
    }
  }

  /** Writes what is left of a recording that is over. Gives back whether all of it is in the field; if not, its sound waits for one press. */
  async function finish(rec, why = "") {
    const note = (text) => { if (rec === keptRec && !voiceRec) sayVoice(text); }, waiting = setInterval(() => { note(noteOf(rec)); showMic(); }, 250);
    rec.misses = 0;
    await rec.after;
    while (rec.queue.length && !gone(rec)) {
      await writeOn(rec);
      if (!rec.misses) continue;
      if (rec.misses > 1) { rec.failed = rec.trouble; break; }
      await new Promise((r) => setTimeout(r, 1000)); // once more by itself
    }
    clearInterval(waiting);
    const whole = !gone(rec) && !rec.failed;
    if (gone(rec)) note("");
    else if (whole) note(why || (rec.words ? "" : "No words came out of that. Speak closer to the microphone."));
    else if (rec.next) { // the one after it takes over what is not written
      rec.next.queue.unshift(...rec.queue);
      rec.next.total += rec.queue.reduce((n, p) => n + p.blocks.length, 0);
    } else note(noteOf(rec));
    if (rec === keptRec && (whole || gone(rec) || rec.next)) keptRec = null;
    if (whole && rec.words && !voiceRec && !keptRec) {
      allWritten = Date.now() + 1000;
      setTimeout(showMic, 1020);
    }
    showTone();
    showMic();
    return whole;
  }

  /** Ends the recording: the microphone is free at once, its last words follow. */
  function stopVoiceTyping(why = "") {
    const rec = voiceRec;
    if (!rec) return Promise.resolve(keptRec && !keptRec.failed ? keptRec.ending : true);
    if (rec.ending) return rec.ending;
    buzz(12, 70, 12);
    clearInterval(rec.timer);
    rec.ending = (async () => {
      if (!gone(rec) && !document.hidden) await new Promise((r) => setTimeout(r, 300)); // the end of the last word is still on its way
      rec.tap.port.onmessage = null;
      for (const t of rec.stream.getTracks()) { t.onended = t.onmute = null; t.stop(); }
      rec.ctx.onstatechange = null;
      void rec.ctx.close();
      void rec.awake?.then((lock) => lock?.release());
      cutPiece(rec, rec.piece.blocks.length);
      voiceRec = null;
      keptRec = rec;
      return finish(rec, why);
    })();
    showMic();
    return rec.ending;
  }

  addEventListener("void-aim", () => {
    aims++;
    if (keptRec?.failed) { keptRec = null; sayVoice(); showMic(); }
    void stopVoiceTyping();
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    void stopVoiceTyping("The recording ended when you left the page.");
    if (byFinger.matches) stopLiveVoice("The talk ended when you left the page.");
  });

  async function toggleVoiceTyping() {
    if (liveCall) stopLiveVoice();
    if (voiceRec && !voiceRec.ending) return void stopVoiceTyping();
    if (micAsked) { // not wanted after all, or wanted again
      micAsked = micAsked === "asked" ? "off" : "asked";
      return showMic();
    }
    if (keptRec?.failed) {
      keptRec.failed = "";
      keptRec.ending = finish(keptRec);
      return showMic();
    }
    if (voiceRec || !canHear("stt")) return;
    micAsked = "asked"; // the button answers at once, the browser may take its time
    showMic();
    buzz(18);
    sayVoice();
    if (!byFinger.matches) stripEl?.querySelector("#cs-input")?.focus();
    let stream = null, ctx = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      if (micAsked === "off") return stream.getTracks().forEach((t) => t.stop());
      ctx = new AudioContext();
      await ctx.audioWorklet.addModule("/voice-capture.js"); // away from the page's own work, which would tear holes in it
      if (micAsked === "off") { stream.getTracks().forEach((t) => t.stop()); return void ctx.close(); }
      const rec = {
        stream, ctx, tap: new AudioWorkletNode(ctx, "alex-voice-capture", { numberOfInputs: 2, outputChannelCount: [1] }), rate: ctx.sampleRate, hops: [],
        piece: newPiece(), queue: [], total: 0, settled: 0, unsure: "", heard: 0, room: 0, waves: null, writing: null, askedAt: 0, restUntil: 0, slow: false, misses: 0, trouble: "", failed: "",
        soundAt: Date.now(), voiceAt: Date.now(), wordless: 0, words: false, aim: aims, after: keptRec?.ending, next: null, ending: null, timer: null,
        awake: keepAwake(),
      };
      rec.tap.port.onmessage = ({ data }) => takeSound(rec, data.mic);
      ctx.createMediaStreamSource(stream).connect(rec.tap);
      rec.tap.connect(ctx.destination); // silent, but without it nothing runs
      const taken = () => void stopVoiceTyping("Another app or a call took the microphone. Press it to go on.");
      for (const t of stream.getTracks()) t.onended = t.onmute = taken;
      let ran = ctx.state === "running";
      ctx.onstatechange = () => { if (ctx.state === "running") ran = true; else if (ran) taken(); };
      void ctx.resume();
      if (keptRec) keptRec.next = rec;
      voiceRec = rec;
      rec.timer = setInterval(() => sayVoice(noteOf(rec)), 250);
    } catch (err) {
      stream?.getTracks().forEach((t) => t.stop());
      void ctx?.close();
      buzz(12, 70, 12);
      sayVoice(micTrouble(err));
    } finally {
      micAsked = "";
      showMic();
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
    try { fit?.fit(); } catch {} // the program is told this size when the line opens
    setTimeout(() => term.focus(), 60);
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
    // Its terminal can open before this answer comes, and then the page knows more than the answer.
    if (session?.paired_at !== d.session.paired_at) session = d.session;
    renderSession(session);
  }

  /**
   * A copilot that was never on board here can have questions of its own first, as a new Claude has. Only the person answers them,
   * so the page shows the terminal, and when it has closed says why. What the program wrote last stays in sight.
   */
  function renderFirstRound(sess) {
    let card = stripEl.querySelector("#cs-first");
    if (card?.dataset.at !== sess.paired_at) {
      disposeLoginTerm();
      stripEl.innerHTML = `
        <div class="cs-card" id="cs-first">
          <div class="cs-card-head">
            <span id="cs-first-say" role="status"></span>
            <button type="button" class="cs-mini-btn primary" id="cs-first-again" hidden>Start again</button>
          </div>
          <div class="cs-login-term" id="cs-first-term" hidden></div>
        </div>
      `;
      card = stripEl.querySelector("#cs-first");
      card.dataset.at = sess.paired_at;
      card.querySelector("#cs-first-again").onclick = () => launchChosen(sess);
    }
    const claude = sess.id === "claude", term = card.querySelector("#cs-first-term"), name = sess.name || "Your copilot";
    card.querySelector("#cs-first-say").textContent = sess.hc_id
      ? claude ? "Claude asks you four things in its terminal. For the last two, choose Yes." : `${name} may ask you something in its terminal first.`
      : claude ? "Claude closed before it was on board. It does that when a question is answered with \u201cNo, exit\u201d." : `${name} closed before it was on board.`;
    card.querySelector("#cs-first-again").hidden = Boolean(sess.hc_id);
    if (!sess.hc_id) return;
    term.hidden = false;
    attachEmbeddedTerm(term, sess.hc_id);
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

  /** `pressed`: the press itself asks for it. A finger still counts as pressing then. */
  function renderLiveActivity(pressed = false) {
    const working = activity?.state === "working";
    const errored = activity?.state === "error";
    setHangarState({ working });
    syncElapsedTicker();

    publishChat();

    // One quiet line; what the copilot did, and its terminal, are inside for whoever wants the details.
    const slot = stripEl?.querySelector("#cs-live-slot");
    if (!slot) return;
    // Redrawing under a pressed button would lose the click.
    if (!pressed && slot.matches(":active")) {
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
        renderLiveActivity(true);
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
        renderLiveActivity(true);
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

  // One key there and back, also from inside the terminal: the key left of the 1.
  window.addEventListener("keydown", (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey || e.shiftKey || (e.code !== "Backquote" && e.key !== "`") || !session?.hc_id || guest) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    setTerminalView(!(terminalView && document.body.classList.contains("chat-terminal")));
  }, true);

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
    el.innerHTML = `<button type="button" class="cs-term-back" title="Back to the canvas (Ctrl+\`)">Back</button><div class="cs-term-mount"></div>`;
    el.querySelector("button").onclick = () => setTerminalView(false);
    stripEl.append(el);
    chatTerm = { hcId, el, ...window.VoidWorkbench.mountTerminal(el.querySelector(".cs-term-mount"), hcId) };
  }

  const phone = matchMedia("(max-width: 780px), (max-height: 500px) and (pointer: coarse)"); // as in small.css
  const byFinger = matchMedia("(pointer: coarse)"); // there the keyboard comes only when somebody asks for it, and stays while they write
  /**
   * Whether this Enter sends what is written, in every field for a message. With a keyboard it does, and Shift+Enter adds a line. Where one writes
   * by finger the keyboard's Enter adds a line and only the button sends: nothing tells a page that a keyboard is plugged in there, so from one it
   * is Ctrl or Cmd with Enter. Never while an input method composes: then Enter chooses its letters.
   */
  window.VoidEnterSends = (e) => e.key === "Enter" && !e.isComposing && e.keyCode !== 229 && (e.ctrlKey || e.metaKey || (!byFinger.matches && !e.shiftKey && !e.altKey));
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
      if (!sess.previous_session_id && (sess.hc_id || sess.closed_at)) {
        renderFirstRound(sess);
        startConnectingPoll(sess);
        return;
      }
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

    const sttOn = canHear("stt");
    const filesOn = !guest && !sess.asks; // only who writes to the copilot itself
    const voiceOn = !guest && window.VoidViewer?.()?.role === "owner" && canTalk();

    // Rebuild the input only when it looks different, so a new message never moves the cursor.
    const look = JSON.stringify([sess.id, sttOn, voiceOn, filesOn, Boolean(activeSpace), Boolean(sess.hc_id)]);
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
      <p class="cs-voice-note" id="cs-voice-note" role="status" hidden></p>
      <form class="cs-unfold-bar" id="cs-form">
        <textarea id="cs-input" rows="1" enterkeyhint="enter" autocomplete="off"></textarea>
        <div class="cs-tone" id="cs-tone" aria-hidden="true" hidden></div>
        ${sess.hc_id ? `
          <button type="button" class="cs-mic-btn" id="cs-term-btn" data-voice="" title="Terminal (Ctrl+\`)" aria-label="Show the terminal" aria-keyshortcuts="Control+Backquote">
            <svg class="cs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 7l5 5-5 5M13 17h6"/></svg>
          </button>
        ` : ""}
        ${filesOn ? `
          <button type="button" class="cs-mic-btn" id="cs-file-btn" data-voice="" title="Attach files" aria-label="Attach files">
            <svg class="cs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5l-8.8 8.8a5.6 5.6 0 0 1-7.9-7.9l9.2-9.2a3.7 3.7 0 0 1 5.3 5.3l-9.2 9.1a1.9 1.9 0 0 1-2.7-2.6l8.3-8.2"/></svg>
          </button>
          <input type="file" id="cs-file" multiple hidden />
        ` : ""}
        ${sttOn ? `
          <button type="button" class="cs-mic-btn" id="cs-mic-btn" title="Voice typing (Alt+V)">
            ${RING}${WAVES}<svg class="cs-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="2" width="6" height="12" rx="3"/><path d="M5 10a7 7 0 0 0 14 0"/><line x1="12" y1="19" x2="12" y2="22"/></svg><svg class="cs-icon cs-again" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 11a8 8 0 1 0-2.3 6.2M20 4v7h-7"/></svg>
          </button>
        ` : ""}
        ${voiceOn ? `
          <button type="button" class="cs-mic-btn" id="cs-voice-btn" title="Talk, and hear the answers">
            ${WAVES}
          </button>
        ` : ""}
        <button type="submit" class="cs-send-btn" aria-label="Send">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
        </button>
      </form>
    `);
    stripEl.querySelector("#cs-form").before(asksEl);

    const form = stripEl.querySelector("#cs-form");
    form.prepend(filesEl);
    const fileBtn = stripEl.querySelector("#cs-file-btn");
    if (fileBtn) fileBtn.onclick = () => stripEl.querySelector("#cs-file").click();
    const inp = stripEl.querySelector("#cs-input");
    const micBtn = stripEl.querySelector("#cs-mic-btn");
    const voiceBtn = stripEl.querySelector("#cs-voice-btn");
    showVoiceNote();
    showMic();
    showTalk();
    inp.oninput = inp.onscroll = showTone;
    const terminalBtn = stripEl.querySelector("#cs-term-btn");
    if (terminalBtn) terminalBtn.onclick = () => setTerminalView(true);
    if (micBtn) micBtn.onclick = () => toggleVoiceTyping();
    if (voiceBtn) voiceBtn.onclick = () => toggleLiveVoice();
    if (draft) inp.value = draft;
    showTone();
    form.dataset.look = look;
    form.onmousedown = (e) => { if (byFinger.matches && e.target.closest(".cs-send-btn")) e.preventDefault(); }; // the field keeps the keyboard
    // On the form, so that the list of names that may be open at the field takes its Enter first (web/app/src/picker.tsx).
    form.onkeydown = (e) => { if (e.target === inp && !e.defaultPrevented && window.VoidEnterSends(e)) { e.preventDefault(); if (!e.repeat) form.requestSubmit(); } };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (!(await stopVoiceTyping())) return;
      const text = inp.value.trim(), files = window.VoidUnit.files();
      if (!text && !files) return;
      keptRec = null;
      sayVoice();
      showMic();
      showTone();
      inp.value = "";
      inp.dispatchEvent(new Event("input", { bubbles: true }));
      const toCopilot = window.VoidUnit.aim().to === "claude";
      if (toCopilot && liveCall?.client && !files) {
        appendLocalSkyMessage("human", session?.owner_name || "You", text);
        liveCall.client.sendUtterance(text);
        return;
      }
      // A slash command answers in the terminal, not in the chat.
      if (toCopilot && !files && !session?.asks && /^\/[a-z]/i.test(text)) setTerminalView(true);
      await window.VoidUnit.deliver(text, true);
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
      if (vcRes.ok) voiceStatus = vcRes.status;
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
    } else if (d.type === "voice_missing") {
      sayVoice(d.message);
    } else if (d.type === "space_created" || d.type === "space_active") {
      activeSpace = d.space || activeSpace;
      applySpaceTheme(activeSpace, d.spaces);
      if (d.type === "space_created" && d.space) {
        showServerJoin({ name: `Space "${d.space.name}"`, color: "#24D7B2", is_copilot: false });
      }
      if (session) renderSession(session);
    } else if (d.type === "copilot_state") {
      session = d.session || null;
      guest = Boolean(d.guest);
      if (session || guest) {
        renderWhoever();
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
      void stopVoiceTyping();
    }
  });

  function init() {
    boot();
    window.VoidCopilot = {
      get: () => session,
      getActivity: () => activity,
      /** Whether what the copilot does is for who sits here: it is the owner's. */
      forMe: () => !session?.asks,
      select: selectShip,
      /** Its terminal, in the place of the chat, or the chat again. */
      terminal: (on = true) => setTerminalView(on),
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

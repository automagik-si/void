/**
 * Void World-Simulator Frontend Layer:
 * 1. Live Station Workspace HUD pills (repo branch, dirty files, collision radar + 1-click Rust kernel fork)
 * 2. Spatial Work Artifact Beacons dropped in the sky beside stations (live SSE synced)
 * 3. Ctrl+K / Cmd+K Instant Spatial Command Palette (stations, ships, terminals, artifacts, Rust forks)
 */
(() => {
  const ART_GLYPHS = { pr: "↗", verdict: "✓", screenshot: "✦", alert: "⚠", fork: "⑂", note: "✎" };
  let stations = [];
  let artifacts = [];
  let ontologyTypes = [];
  let stationLayer = null;
  let artifactLayer = null;
  let inspector = null;
  let palette = null;
  let paletteItems = [];
  let paletteIdx = 0;

  function ensureMounts() {
    const stage = document.getElementById("stage");
    if (!stage) return false;
    if (!stationLayer) {
      stationLayer = document.createElement("div");
      stationLayer.id = "station-hud-layer";
      stage.appendChild(stationLayer);
    }
    if (!artifactLayer) {
      artifactLayer = document.createElement("div");
      artifactLayer.id = "artifacts-layer";
      stage.appendChild(artifactLayer);
    }
    if (!inspector) {
      inspector = document.createElement("aside");
      inspector.id = "world-inspector";
      inspector.hidden = true;
      document.body.appendChild(inspector);
    }
    if (!palette) {
      palette = document.createElement("dialog");
      palette.id = "void-palette";
      palette.innerHTML = `
        <div class="vp-head">
          <span>⌘K</span>
          <input id="vp-input" type="text" placeholder="Jump to station, ship, terminal, artifact, or Rust fork…" autocomplete="off" />
          <kbd>Esc</kbd>
        </div>
        <div class="vp-list" id="vp-list"></div>
      `;
      document.body.appendChild(palette);
      palette.addEventListener("click", (e) => { if (e.target === palette) palette.close(); });
      const inp = palette.querySelector("#vp-input");
      inp.addEventListener("input", () => renderPalette(inp.value));
      inp.addEventListener("keydown", (e) => {
        if (e.key === "ArrowDown") { e.preventDefault(); paletteIdx = Math.min(paletteItems.length - 1, paletteIdx + 1); highlightPalette(); }
        else if (e.key === "ArrowUp") { e.preventDefault(); paletteIdx = Math.max(0, paletteIdx - 1); highlightPalette(); }
        else if (e.key === "Enter" && paletteItems[paletteIdx]) { e.preventDefault(); palette.close(); paletteItems[paletteIdx].run(); }
      });
    }
    return true;
  }

  function esc(s) {
    return String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function renderStationsHud() {
    if (!ensureMounts()) return;
    stationLayer.innerHTML = "";
    for (const st of stations) {
      if (!st.git && !(st.collision_radar?.active_editors > 0)) continue;
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "station-hud-pill";
      pill.style.left = `${st.x}px`;
      pill.style.top = `${st.y + 72}px`;
      const branch = st.git?.branch || "local";
      const dirty = st.git?.dirty_count ?? 0;
      const locks = st.collision_radar?.locked_files?.length || 0;
      pill.innerHTML = `
        <span class="hud-branch">${esc(branch)}</span>
        <span class="${dirty > 0 ? "hud-warn" : "hud-ok"}">${dirty > 0 ? `${dirty} dirty` : "clean"}</span>
        ${locks > 0 ? `<span class="hud-warn">⚠ ${locks} lock</span>` : ""}
      `;
      pill.addEventListener("pointerdown", (e) => e.stopPropagation());
      pill.addEventListener("click", (e) => { e.stopPropagation(); openStationInspector(st); });
      stationLayer.appendChild(pill);
    }
  }

  function renderArtifacts() {
    if (!ensureMounts()) return;
    artifactLayer.innerHTML = "";
    for (const art of artifacts) {
      if (art.resolved) continue;
      const pin = document.createElement("button");
      pin.type = "button";
      pin.className = "artifact-pin";
      pin.dataset.status = art.status || "info";
      pin.style.left = `${art.x}px`;
      pin.style.top = `${art.y}px`;
      pin.innerHTML = `<span class="art-glyph">${ART_GLYPHS[art.kind] || "✎"}</span><span class="art-title">${esc(art.title)}</span>`;
      pin.addEventListener("pointerdown", (e) => e.stopPropagation());
      pin.addEventListener("click", (e) => { e.stopPropagation(); openArtifactInspector(art); });
      artifactLayer.appendChild(pin);
    }
  }

  async function runStationFork(st, decision) {
    const outBox = inspector.querySelector("#wi-fork-out");
    if (outBox) outBox.innerHTML = `<div class="wi-row">Running standalone Rust void-kernel (${esc(decision)})…</div>`;
    try {
      const r = await (await fetch("/api/sim/fork", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ station: st.id, decision, stale: true, tight: false, ci_green: decision !== "merge_pr_blocked" }),
      })).json();
      if (!outBox) return;
      outBox.innerHTML = `
        <div class="wi-row"><strong>${esc(r.engine || "kernel")} · best: ${esc(r.best_action)}</strong> (${r.workspace_context?.dirty_files ?? 0} dirty, ${r.workspace_context?.active_editors ?? 0} editors)</div>
        ${(r.branches || []).map((b) => `<div class="wi-row"><strong>${esc(b.action)}</strong> (loss ${b.outcome?.loss}): ${esc(b.outcome?.note)}</div>`).join("")}
      `;
    } catch (e) {
      if (outBox) outBox.innerHTML = `<div class="wi-row">Fork error: ${esc(e.message)}</div>`;
    }
  }

  function openStationInspector(st) {
    ensureMounts();
    const g = st.git;
    const locks = st.collision_radar?.locked_files || [];
    inspector.innerHTML = `
      <div class="wi-head">
        <div class="wi-title">⬡ ${esc(st.title)}</div>
        <button class="wi-close" id="wi-close">×</button>
      </div>
      <div class="wi-meta">
        ${g ? `${esc(g.repo_name)} @ <strong>${esc(g.branch)}</strong> (${esc(g.head_sha)}) · ${g.dirty_count} dirty` : "No git repo linked"}
        ${g?.last_commit ? `<br>${esc(g.last_commit)}` : ""}
      </div>
      <div class="wi-list">
        <div class="wi-row">Collision Radar: <strong>${esc(st.collision_radar?.risk || "clear")}</strong> · ${st.collision_radar?.active_editors ?? 0} active editor(s)</div>
        ${locks.length ? `<div class="wi-row">Recent edits: ${esc(locks.slice(0, 4).join(", "))}</div>` : ""}
      </div>
      <div class="wi-actions">
        <button class="wi-btn primary" id="wi-fork-restart">⑂ Fork: Restart Bridge</button>
        <button class="wi-btn" id="wi-fork-merge">⑂ Fork: Merge PR</button>
        <button class="wi-btn" id="wi-frame">Frame Station</button>
      </div>
      <div class="wi-list" id="wi-fork-out"></div>
    `;
    inspector.hidden = false;
    inspector.querySelector("#wi-close").onclick = () => { inspector.hidden = true; };
    inspector.querySelector("#wi-fork-restart").onclick = () => runStationFork(st, "restart_bridge");
    inspector.querySelector("#wi-fork-merge").onclick = () => runStationFork(st, "merge_pr");
    inspector.querySelector("#wi-frame").onclick = () => { if (typeof frameOffice === "function") frameOffice(st.id); };
  }

  function openArtifactInspector(art) {
    ensureMounts();
    inspector.innerHTML = `
      <div class="wi-head">
        <div class="wi-title">${ART_GLYPHS[art.kind] || "✎"} ${esc(art.title)}</div>
        <button class="wi-close" id="wi-close">×</button>
      </div>
      <div class="wi-meta">by ${esc(art.author)} · station #${esc(art.station)} · ${esc(art.status)}</div>
      <div class="wi-list">
        ${art.summary ? `<div class="wi-row">${esc(art.summary)}</div>` : ""}
      </div>
      <div class="wi-actions">
        ${art.url ? `<a class="wi-btn primary" href="${esc(art.url)}" target="_blank" rel="noopener">Open Link ↗</a>` : ""}
        <button class="wi-btn" id="wi-resolve">Resolve ✓</button>
      </div>
    `;
    inspector.hidden = false;
    inspector.querySelector("#wi-close").onclick = () => { inspector.hidden = true; };
    inspector.querySelector("#wi-resolve").onclick = async () => {
      await fetch("/api/world/artifacts/resolve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: art.id }),
      });
      inspector.hidden = true;
      refreshArtifacts();
    };
  }

  function fuzzyScore(haystack, query) {
    if (!query) return 1;
    const h = haystack.toLowerCase();
    const tokens = query.toLowerCase().split(/\s+/).filter(Boolean);
    let score = 0;
    for (const tok of tokens) {
      const idx = h.indexOf(tok);
      if (idx >= 0) {
        score += idx === 0 ? 12 : 6;
        continue;
      }
      // Subsequence fuzzy fallback (e.g. "englog" -> "engine logs")
      let hi = 0, matched = 0;
      for (const ch of tok) {
        const f = h.indexOf(ch, hi);
        if (f < 0) return -1;
        hi = f + 1;
        matched += 1;
      }
      score += matched;
    }
    return score;
  }

  function buildPaletteItems(query) {
    const q = String(query || "").trim();
    const items = [];
    // Workbench quick-dock
    items.push({
      label: "▣ Open Dockable Split Workbench (Agent + Rust Engine Logs)",
      tag: "Ctrl+Shift+B",
      keywords: "workbench split terminal side pane rust engine logs",
      run: () => window.VoidWorkbench?.toggleWorkbench(),
    });
    items.push({
      label: ">_ Rust MMO Engine Logs (void-engine-logs)",
      tag: "rust:void-kernel :7788",
      keywords: "rust kernel mmo server engine logs console",
      run: () => {
        if (window.VoidWorkbench) window.VoidWorkbench.openTab("void-engine-logs", "Rust Engine · void-kernel", { role: "secondary" });
        else if (typeof openHcTerminal === "function") openHcTerminal("void-engine-logs", "Rust Engine · void-kernel");
      },
    });
    // Modular Void Plugins (live ON/OFF toggles!)
    for (const p of window.VoidCopilot?.getPlugins?.() || []) {
      items.push({
        label: `⬡ Plugin · ${p.name}`,
        tag: p.enabled ? "ON — click to disable" : "OFF — click to enable",
        keywords: `plugin toggle ${p.id} ${p.name} voice stt tts alexandria`,
        run: () => window.VoidCopilot.togglePlugin(p.id),
      });
      for (const [ck, val] of Object.entries(p.capabilities || {})) {
        const lbl = p.capabilityLabels?.[ck] || ck;
        items.push({
          label: `  ↳ ${p.name} · ${lbl}`,
          tag: p.enabled && val ? "ON" : "OFF",
          keywords: `plugin capability ${p.id} ${ck} ${lbl}`,
          run: () => window.VoidCopilot.togglePlugin(p.id, ck),
        });
      }
    }
    // Live Federated World Nodes & Portals
    for (const entry of window.VoidFederation?.getNodes?.() || []) {
      const id = entry.node.identity;
      const gov = entry.node.constitution || {};
      items.push({
        label: `◉ World Node · ${id.name}`,
        tag: `${gov.model || "solo"} · ${gov.entry_policy || "open"}${entry.isLocal ? " · origin" : ""}`,
        keywords: `node world federation portal governance border ${id.node_id} ${id.name} ${gov.model}`,
        run: () => window.VoidFederation.openNodeInspector(entry),
      });
      if (!entry.isLocal) {
        items.push({
          label: `→ Cross Border · ${id.name}`,
          tag: `${entry.link?.link_kind || "adjacent"} · ${entry.link?.treaty || "collaborator"}`,
          keywords: `cross fly portal jump border ${id.node_id} ${id.name}`,
          run: () => window.VoidFederation.crossToNode(entry),
        });
      }
    }
    // Live Dynamic Ontology types from Rust void-kernel (:7788)
    for (const ot of ontologyTypes) {
      items.push({
        label: `◈ Ontology · ${ot.label} (${ot.kind})`,
        tag: `v${ot.version} · ${(ot.actions || []).join(", ") || "dynamic"}`,
        keywords: `ontology type ${ot.kind} ${ot.label} ${(ot.actions || []).join(" ")}`,
        run: () => {
          ensureMounts();
          inspector.innerHTML = `
            <div class="wi-head"><div class="wi-title">◈ ${esc(ot.label)} (${esc(ot.kind)})</div><button class="wi-close" id="wi-close">×</button></div>
            <div class="wi-meta">Dynamic Ontology v${ot.version} · registered by ${esc(ot.registered_by)}</div>
            <div class="wi-list"><div class="wi-row">Actions: ${esc((ot.actions || []).join(", ") || "none")}</div></div>
          `;
          inspector.hidden = false;
          inspector.querySelector("#wi-close").onclick = () => { inspector.hidden = true; };
        },
      });
    }
    for (const st of stations) {
      const dirtyStr = (st.git?.dirty_files || []).join(" ");
      items.push({
        label: `⬡ Station · ${st.title}`,
        tag: st.git ? `${st.git.branch} · ${st.git.dirty_count} dirty` : st.id,
        keywords: `station ${st.id} ${st.title} ${st.git?.branch || ""} ${dirtyStr}`,
        run: () => { if (typeof frameOffice === "function") frameOffice(st.id); openStationInspector(st); },
      });
    }
    const actors = typeof state !== "undefined" && state.actors ? Array.from(state.actors.values()) : [];
    for (const a of actors) {
      items.push({
        label: `✦ Ship · ${a.name || a.id}`,
        tag: a.hc_id ? `DM / ${a.hc_id}` : a.id,
        keywords: `ship being actor ${a.id} ${a.name || ""} ${a.role || ""} ${a.purpose || ""}`,
        run: () => { if (typeof openRightSlider === "function" && a.kind !== "human") openRightSlider(a.id); },
      });
      if (a.hc_id && !String(a.hc_id).includes("/")) {
        items.push({
          label: `>_ Terminal · ${a.name || a.id} (${a.hc_id})`,
          tag: "workbench tab",
          keywords: `terminal shell attach ${a.hc_id} ${a.name || ""} ${a.id}`,
          run: () => {
            if (window.VoidWorkbench) window.VoidWorkbench.openTab(a.hc_id, a.name || a.id, { role: "primary" });
            else if (typeof openHcTerminal === "function") openHcTerminal(a.hc_id, a.name || a.id);
          },
        });
      }
    }
    for (const art of artifacts) {
      if (art.resolved) continue;
      items.push({
        label: `${ART_GLYPHS[art.kind] || "✎"} Artifact · ${art.title}`,
        tag: art.station,
        keywords: `artifact beacon ${art.kind} ${art.title} ${art.summary || ""} ${art.station}`,
        run: () => openArtifactInspector(art),
      });
    }
    items.push({
      label: "⑂ World Fork Bench · Toggle",
      tag: "rust:void-kernel",
      keywords: "fork counterfactual simulation rust kernel",
      run: () => document.getElementById("btn-fork")?.click(),
    });
    items.push({
      label: "≈ Metal River · Toggle Telemetry",
      tag: "bare metal",
      keywords: "metal cpu gpu ram telemetry",
      run: () => document.getElementById("btn-metal")?.click(),
    });
    if (!q) return items.slice(0, 16);
    return items
      .map((it) => ({ it, s: fuzzyScore(`${it.label} ${it.tag} ${it.keywords || ""}`, q) }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 16)
      .map((x) => x.it);
  }

  function highlightPalette() {
    const rows = palette.querySelectorAll(".vp-item");
    rows.forEach((r, i) => r.classList.toggle("active", i === paletteIdx));
  }

  function renderPalette(query) {
    paletteItems = buildPaletteItems(query);
    paletteIdx = 0;
    const list = palette.querySelector("#vp-list");
    list.innerHTML = "";
    paletteItems.forEach((it, idx) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "vp-item" + (idx === 0 ? " active" : "");
      b.innerHTML = `<span>${esc(it.label)}</span><span class="vp-tag">${esc(it.tag)}</span>`;
      b.onclick = () => { palette.close(); it.run(); };
      list.appendChild(b);
    });
  }

  function openPalette() {
    ensureMounts();
    const inp = palette.querySelector("#vp-input");
    inp.value = "";
    renderPalette("");
    if (!palette.open) palette.showModal();
    inp.focus();
  }

  async function refreshStations() {
    try {
      const d = await (await fetch("/api/world/stations", { cache: "no-store" })).json();
      if (Array.isArray(d.stations)) {
        stations = d.stations;
        renderStationsHud();
      }
    } catch {}
  }

  async function refreshArtifacts() {
    try {
      const d = await (await fetch("/api/world/artifacts", { cache: "no-store" })).json();
      if (Array.isArray(d.artifacts)) {
        artifacts = d.artifacts;
        renderArtifacts();
      }
    } catch {}
  }

  async function refreshOntology() {
    try {
      const d = await (await fetch("/api/kernel/ontology", { cache: "no-store" })).json();
      if (Array.isArray(d.types)) ontologyTypes = d.types;
    } catch {}
  }

  window.addEventListener("keydown", (e) => {
    // Ctrl+K / Cmd+K (desktop) AND Super+Space (bare-metal arca-os cage kiosk!)
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.metaKey && e.code === "Space")) {
      e.preventDefault();
      refreshOntology().finally(openPalette);
    } else if (e.key === "Escape" && inspector && !inspector.hidden) {
      inspector.hidden = true;
    }
  });

  window.addEventListener("void-sse-event", (e) => {
    const data = e.detail;
    if (!data) return;
    if (data.type === "artifact" && data.artifact) {
      artifacts = [...artifacts.filter((a) => a.id !== data.artifact.id), data.artifact];
      renderArtifacts();
    } else if (data.type === "artifact_updated" && data.artifact) {
      artifacts = artifacts.map((a) => (a.id === data.artifact.id ? data.artifact : a));
      renderArtifacts();
    } else if (data.type === "artifact_removed") {
      artifacts = artifacts.filter((a) => a.id !== data.id);
      renderArtifacts();
    }
  });

  function init() {
    if (!ensureMounts()) return;
    refreshStations();
    refreshArtifacts();
    refreshOntology();
    setInterval(() => { if (!document.hidden) { refreshStations(); refreshOntology(); } }, 12000);
    window.VoidWorldLayer = { openPalette, refreshStations, refreshArtifacts, refreshOntology };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

// Ctrl+K / Cmd+K command palette for Workbench, terminals and plugins.
(() => {
  /** The Workbench, and each terminal that is running now. */
  function terminalItems(workbench) {
    if (!workbench) return [];
    return [
      { label: "▣ Workbench", tag: "Ctrl+Shift+B", keywords: "workbench split terminal side pane", run: () => workbench.toggleWorkbench() },
      ...workbench.running().map(({ id, title }) => ({
        label: `>_ Terminal · ${title}`,
        tag: id,
        keywords: "terminal shell attach workbench",
        run: () => workbench.openTab(id),
      })),
    ];
  }
  window.VoidPaletteCore = { terminalItems };
  if (typeof document === "undefined") return;

  let palette = null;
  let paletteItems = [];
  let paletteIdx = 0;

  function ensurePalette() {
    if (palette) return;
    palette = document.createElement("dialog");
    palette.id = "void-palette";
    palette.innerHTML = `
      <div class="vp-head">
        <span>⌘K</span>
        <input id="vp-input" type="text" placeholder="Find Workbench, terminals or plugins…" autocomplete="off" />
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

  function esc(s) {
    return String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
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
      // Subsequence fuzzy fallback (e.g. "wrkbn" -> "workbench")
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
    const items = terminalItems(window.VoidWorkbench);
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
    ensurePalette();
    const inp = palette.querySelector("#vp-input");
    inp.value = "";
    renderPalette("");
    if (!palette.open) palette.showModal();
    inp.focus();
  }

  window.addEventListener("keydown", (e) => {
    // Ctrl+K / Cmd+K (desktop) AND Super+Space (bare-metal arca-os cage kiosk!)
    if (((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") || (e.metaKey && e.code === "Space")) {
      e.preventDefault();
      openPalette();
    }
  });
})();

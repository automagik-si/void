/**
 * Void Per-Space World-Node Federation, Dynamic Space Appearance & Pluggable Lens Engine
 *
 * - 1 Space = 1 Sovereign Rust `void-kernel` World Node.
 * - Zero hardcoded buildings or themes: every space declares its own `appearance` (lens + CSS tokens),
 *   `ontology`, `objects`, `messages`, `beings`, and `constitution` dynamically in Rust `void-kernel`.
 * - Users can switch any space live between:
 *     1. `sky`             — Pure empty sky, your ship cruising (Alex copilot), stitched neighbor borders & dynamic objects
 *     2. `workspace`       — Zero-game Slack-style workspace over the exact same Rust World Node
 *     3. `mission_control` — Live War Room & Mission Control + Full TypeScript `void_script` runner
 */
(() => {
  let mesh = null;
  let activeNodeId = null;
  let activeEndpoint = null;
  let activeLensOverride = null; // null = follow the active Space's own appearance.lens
  let activeChannel = "general";
  let appliedTokenKeys = [];
  let layer = null;
  let toastEl = null;
  let toastTimer = null;
  let crossingBusy = false;

  const DEFAULT_TS_SAMPLE = `// Full TypeScript inside Void's sandboxed world engine (see /api/sdk/void.d.ts)
interface WarRoom { goal: string; progress: number; }
const room: WarRoom = { goal: "Ship RFC #1", progress: 42 };

world.defineType({ kind: "war_room", label: "War Room", actions: ["launch", "report"] });
world.upsertObject({
  id: "war-room-rfc",
  kind: "war_room",
  status: "active",
  data: { title: "RFC War Room", x: 180, y: -120, ...room }
});
world.postMessage({ channel: "war-room", text: \`War Room live: \${room.goal} (\${room.progress}%)\` });
return { spawned: "war-room-rfc", progress: room.progress };`;

  function esc(s) {
    return String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function showToast(text, isDeny = false) {
    if (!toastEl) {
      toastEl = document.createElement("div");
      toastEl.id = "federation-toast";
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = text;
    toastEl.classList.toggle("deny", Boolean(isDeny));
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 3600);
  }

  function ensureMounts() {
    const stage = document.getElementById("stage");
    if (!stage) return false;
    if (!layer) {
      layer = document.createElement("div");
      layer.id = "federation-layer";
      stage.prepend(layer);
    }
    const brand = document.querySelector(".topbar .brand");
    if (brand && !document.getElementById("btn-world-node")) {
      const btn = document.createElement("button");
      btn.id = "btn-world-node";
      btn.type = "button";
      btn.className = "quiet-pill";
      btn.title = "Active World Node · Governance, Peers & Appearance";
      btn.innerHTML = `<span class="node-dot"></span><span id="world-node-label">Space</span>`;
      btn.onclick = () => openNodeInspector(getActiveNodeData());
      brand.appendChild(btn);
    }
    document.querySelectorAll("#lens-switch .lens-btn").forEach((b) => {
      if (b.dataset.bound) return;
      b.dataset.bound = "1";
      b.onclick = () => setLens(b.dataset.lens);
    });
    return true;
  }

  function getAllNodes() {
    if (!mesh?.local) return [];
    const out = [{
      isLocal: true,
      online: true,
      node: mesh.local,
      link: null,
    }];
    for (const pn of mesh.peer_nodes || []) {
      out.push({
        isLocal: false,
        online: Boolean(pn.online),
        node: pn.node || {
          identity: {
            node_id: pn.link.peer_id,
            name: pn.link.name,
            endpoint: pn.link.endpoint,
            origin: pn.link.remote_origin || [1180, 0],
            radius: 560,
          },
          appearance: { lens: "sky", theme_name: "empty", tagline: "", tokens: {} },
          constitution: { model: "unknown", entry_policy: "unknown", stewards: [], quorum_votes: 1 },
          peers: [],
          visitors: [],
          beings: [],
          messages: [],
          objects: [],
          ontology: [],
          proposals: [],
        },
        link: pn.link,
      });
    }
    return out;
  }

  function getActiveNodeData() {
    const all = getAllNodes();
    return all.find((n) => n.node.identity.node_id === activeNodeId) || all[0] || null;
  }

  function currentLens() {
    if (activeLensOverride) return activeLensOverride;
    const active = getActiveNodeData();
    return active?.node?.appearance?.lens || "sky";
  }

  function applySpaceAppearance(entry) {
    const root = document.documentElement;
    for (const k of appliedTokenKeys) root.style.removeProperty(k);
    appliedTokenKeys = [];

    const app = entry?.node?.appearance || { lens: "sky", theme_name: "empty", tokens: {} };
    const tokens = app.tokens && typeof app.tokens === "object" ? app.tokens : {};
    const keys = Object.keys(tokens).filter((k) => k.startsWith("--"));
    for (const k of keys) {
      root.style.setProperty(k, String(tokens[k]));
      appliedTokenKeys.push(k);
    }
    if (keys.length > 0) {
      root.setAttribute("data-space-styled", "1");
      root.setAttribute("data-space-theme", app.theme_name || "custom");
      // Dark cosmic themes automatically clear light day attribute so tokens read cleanly
      if (tokens["--space-mode"] === "dark") root.removeAttribute("data-theme");
      else if (tokens["--space-mode"] === "day") root.setAttribute("data-theme", "day");
    } else {
      root.removeAttribute("data-space-styled");
      root.removeAttribute("data-space-theme");
    }

    const lens = currentLens();
    root.setAttribute("data-lens", lens);
    document.querySelectorAll("#lens-switch .lens-btn").forEach((b) => {
      b.classList.toggle("active", b.dataset.lens === lens);
    });
    renderLensView(entry, lens);
  }

  function setLens(lens) {
    activeLensOverride = lens;
    const active = getActiveNodeData();
    if (active) applySpaceAppearance(active);
  }

  function updateTopbarPill() {
    const lbl = document.getElementById("world-node-label");
    const active = getActiveNodeData();
    if (!lbl || !active) return;
    const id = active.node.identity;
    const app = active.node.appearance || {};
    const gov = active.node.constitution || {};
    const themeTag = app.theme_name && app.theme_name !== "empty" ? ` · ${app.theme_name}` : "";
    lbl.textContent = `${id.name}${themeTag} · ${gov.model || "solo"}`;
  }

  function panCameraTo(x, y) {
    if (typeof state === "undefined" || !state.cam) return;
    const vp = document.getElementById("viewport");
    const vw = vp ? vp.clientWidth : window.innerWidth;
    const vh = vp ? vp.clientHeight : window.innerHeight;
    const z = state.cam.z || 1;
    state.cam.x = vw / 2 - x * z;
    state.cam.y = vh / 2 - y * z;
    if (typeof applyCam === "function") applyCam();
  }

  async function crossToNode(targetEntry, { moveShip = true } = {}) {
    if (!targetEntry || crossingBusy) return;
    const destId = targetEntry.node.identity.node_id;
    const destEp = targetEntry.node.identity.endpoint;
    const destOrigin = targetEntry.node.identity.origin || [0, 0];
    const fromId = activeNodeId || mesh?.local?.identity?.node_id || "node-ship";
    const fromEp = activeEndpoint || mesh?.local?.identity?.endpoint || "";
    crossingBusy = true;
    try {
      const r = await fetch("/api/federation/cross", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          from_node: fromId,
          from_endpoint: fromEp,
          to_node_id: destId,
          to_endpoint: destEp,
          x: destOrigin[0],
          y: destOrigin[1],
        }),
      });
      const data = await r.json().catch(() => ({ ok: false, error: "bad_response" }));
      if (!r.ok || !data.ok) {
        showToast(`Border blocked by ${targetEntry.node.identity.name}: ${data.error || r.status}`, true);
        return false;
      }
      activeNodeId = destId;
      activeEndpoint = destEp;
      activeLensOverride = null; // adopt the new Space's own visual lens!
      if (moveShip) {
        panCameraTo(destOrigin[0], destOrigin[1]);
        if (typeof state !== "undefined" && state.me?.id) {
          fetch("/api/matrix/walk", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              id: state.me.id,
              x: Math.round(destOrigin[0]),
              y: Math.round(destOrigin[1]),
              status: `in ${targetEntry.node.identity.name}`,
            }),
          }).catch(() => {});
        }
      }
      const gov = data.constitution || targetEntry.node.constitution || {};
      const theme = targetEntry.node.appearance?.theme_name || "empty";
      showToast(`Entered ${targetEntry.node.identity.name} (${theme}) · treaty: ${data.visitor?.treaty || "member"} · ${gov.model || "solo"}`);
      await refreshMesh();
      return true;
    } finally {
      crossingBusy = false;
    }
  }

  function renderLensView(entry, lens) {
    const mount = document.getElementById("lens-view");
    if (!mount) return;
    if (!entry || lens === "sky") {
      mount.hidden = true;
      mount.innerHTML = "";
      return;
    }
    mount.hidden = false;
    const allNodes = getAllNodes();
    const id = entry.node.identity;
    const app = entry.node.appearance || {};
    const objs = Array.isArray(entry.node.objects) ? entry.node.objects : [];
    const msgs = Array.isArray(entry.node.messages) ? entry.node.messages : [];
    const onto = Array.isArray(entry.node.ontology) ? entry.node.ontology : [];
    const channels = Array.from(new Set(["general", ...msgs.map((m) => m.channel || "general")]));
    if (!channels.includes(activeChannel)) activeChannel = channels[0];

    if (lens === "workspace") {
      const chanMsgs = msgs.filter((m) => (m.channel || "general") === activeChannel);
      mount.innerHTML = `
        <div class="lens-workspace">
          <aside class="lw-sidebar">
            <div>
              <div class="lw-sec-title">World Nodes (Spaces)</div>
              ${allNodes.map((n) => `
                <button class="lw-item ${n.node.identity.node_id === id.node_id ? "active" : ""}" data-switch-node="${esc(n.node.identity.node_id)}">
                  <span>◉ ${esc(n.node.identity.name)}</span>
                  <span style="opacity:.6;font-size:11px">${esc(n.node.appearance?.theme_name || "empty")}</span>
                </button>
              `).join("")}
            </div>
            <div>
              <div class="lw-sec-title">Channels</div>
              ${channels.map((ch) => `
                <button class="lw-item ${ch === activeChannel ? "active" : ""}" data-chan="${esc(ch)}">
                  <span># ${esc(ch)}</span>
                  <span style="opacity:.55;font-size:11px">${msgs.filter((m) => (m.channel || "general") === ch).length}</span>
                </button>
              `).join("")}
            </div>
            <div>
              <div class="lw-sec-title">Dynamic Objects (${objs.length})</div>
              ${objs.length ? objs.map((o) => `
                <div class="lw-item" style="cursor:default"><span>⬡ ${esc(o.data?.title || o.id)}</span><span style="opacity:.6;font-size:10px">${esc(o.kind)}</span></div>
              `).join("") : `<div style="opacity:.55;font-size:12px;padding:4px 8px">Empty space — create via TypeScript or Alex</div>`}
            </div>
          </aside>
          <section class="lw-main">
            <div class="lw-header">
              <div>
                <strong># ${esc(activeChannel)}</strong>
                <span style="opacity:.6;margin-left:8px;font-size:12px">${esc(id.name)}${app.tagline ? ` · ${esc(app.tagline)}` : ""}</span>
              </div>
              <button type="button" class="wi-btn" id="lw-open-gov">Governance &amp; Theme</button>
            </div>
            <div class="lw-feed">
              ${chanMsgs.length ? chanMsgs.map((m) => `
                <div class="lw-msg">
                  <div class="lw-msg-head">${esc(m.author_name || m.author_id)} · <span style="opacity:.6">${new Date(m.ts_ms || Date.now()).toLocaleTimeString()}</span></div>
                  <div>${esc(m.text)}</div>
                </div>
              `).join("") : `<div style="opacity:.6">No messages in #${esc(activeChannel)} yet. Everything written here commits straight into Rust void-kernel (${esc(id.endpoint)}).</div>`}
            </div>
            <form class="lw-compose" id="lw-compose">
              <input id="lw-input" placeholder="Message #${esc(activeChannel)} in ${esc(id.name)}…" autocomplete="off" />
              <button type="submit" class="wi-btn primary">Send</button>
            </form>
          </section>
        </div>
      `;
      mount.querySelectorAll("[data-switch-node]").forEach((btn) => {
        btn.onclick = () => {
          const target = allNodes.find((n) => n.node.identity.node_id === btn.dataset.switchNode);
          if (target) crossToNode(target, { moveShip: false });
        };
      });
      mount.querySelectorAll("[data-chan]").forEach((btn) => {
        btn.onclick = () => { activeChannel = btn.dataset.chan; renderLensView(entry, "workspace"); };
      });
      mount.querySelector("#lw-open-gov").onclick = () => openNodeInspector(entry);
      mount.querySelector("#lw-compose").onsubmit = async (e) => {
        e.preventDefault();
        const inp = mount.querySelector("#lw-input");
        const text = inp.value.trim();
        if (!text) return;
        inp.value = "";
        await fetch("/api/federation/messages", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ node_endpoint: id.endpoint, channel: activeChannel, text }),
        });
        await refreshMesh();
      };
      return;
    }

    if (lens === "mission_control") {
      mount.innerHTML = `
        <div class="lens-mission">
          <div class="lm-grid">
            <div style="display:flex;justify-content:space-between;align-items:center;gap:8px">
              <div>
                <strong style="font-size:16px">◉ ${esc(id.name)} · Mission Control</strong>
                <div style="opacity:.65;font-size:12px">${esc(app.tagline || "Live Rust World Node state — zero hardcoded buildings")}</div>
              </div>
              <button type="button" class="wi-btn" id="lm-open-gov">Node Governance</button>
            </div>
            <div class="lw-sec-title">Dynamic World Objects (${objs.length})</div>
            <div class="lm-cards">
              ${objs.length ? objs.map((o) => `
                <div class="lm-card">
                  <div class="lm-sub">${esc(o.kind)} · v${o.version} · ${esc(o.status)}</div>
                  <h4>${esc(o.data?.title || o.id)}</h4>
                  <div class="lm-sub">${esc(o.data?.goal || o.data?.summary || JSON.stringify(o.data || {}).slice(0, 96))}</div>
                </div>
              `).join("") : `<div class="lm-card"><h4>Empty Space</h4><div class="lm-sub">Run the TypeScript builder on the right to create war rooms, widgets, or custom ontology types live.</div></div>`}
            </div>
            <div class="lw-sec-title">Dynamic Ontology Types (${onto.length})</div>
            <div class="lm-cards">
              ${onto.length ? onto.map((t) => `
                <div class="lm-card">
                  <h4>◈ ${esc(t.label)} (${esc(t.kind)})</h4>
                  <div class="lm-sub">v${t.version} · actions: ${esc((t.actions || []).join(", ") || "none")}</div>
                </div>
              `).join("") : `<div class="lm-card"><div class="lm-sub">Stem-cell empty ontology.</div></div>`}
            </div>
          </div>
          <div class="lm-ts-panel">
            <div style="display:flex;justify-content:space-between;align-items:center">
              <strong>TypeScript World Builder (void_script)</strong>
              <a class="wi-btn" href="/api/sdk/void.d.ts" target="_blank" rel="noopener">void.d.ts ↗</a>
            </div>
            <textarea id="lm-ts-code" spellcheck="false">${esc(DEFAULT_TS_SAMPLE)}</textarea>
            <div style="display:flex;gap:8px">
              <button type="button" class="wi-btn primary" id="lm-ts-run">▶ Run TypeScript</button>
              <button type="button" class="wi-btn" id="lm-ts-open-wb">Open Split Workbench</button>
            </div>
            <pre class="lm-ts-out" id="lm-ts-out">Ready — full Bun TypeScript transpilation inside isolated sandbox.</pre>
          </div>
        </div>
      `;
      mount.querySelector("#lm-open-gov").onclick = () => openNodeInspector(entry);
      mount.querySelector("#lm-ts-open-wb").onclick = () => window.VoidWorkbench?.toggleWorkbench();
      mount.querySelector("#lm-ts-run").onclick = async () => {
        const code = mount.querySelector("#lm-ts-code").value;
        const out = mount.querySelector("#lm-ts-out");
        out.textContent = "Compiling & running TypeScript in void_script sandbox…";
        const r = await (await fetch("/api/world/scripts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ intent: "mission-control-ts", code }),
        })).json();
        out.textContent = JSON.stringify(r, null, 2);
        await refreshMesh();
      };
    }
  }

  function renderMesh() {
    if (!ensureMounts() || !mesh?.local) return;
    if (!activeNodeId) {
      activeNodeId = mesh.local.identity.node_id;
      activeEndpoint = mesh.local.identity.endpoint;
    }
    updateTopbarPill();
    applySpaceAppearance(getActiveNodeData());
    layer.innerHTML = "";

    const all = getAllNodes();
    for (const entry of all) {
      const id = entry.node.identity;
      const app = entry.node.appearance || {};
      const gov = entry.node.constitution || {};
      const r = Math.max(240, Number(id.radius) || 560);
      const ox = Number(id.origin?.[0]) || 0;
      const oy = Number(id.origin?.[1]) || 0;

      if (entry.isLocal || entry.link?.link_kind === "adjacent" || activeNodeId === id.node_id) {
        const ring = document.createElement("div");
        ring.className = `node-territory-ring ${entry.isLocal ? "local" : "remote"} ${activeNodeId === id.node_id ? "active" : ""}`;
        ring.style.left = `${ox}px`;
        ring.style.top = `${oy}px`;
        ring.style.width = `${r * 2}px`;
        ring.style.height = `${r * 2}px`;
        if (app.tokens?.["--space-accent"]) {
          ring.style.setProperty("--peer-accent", app.tokens["--space-accent"]);
        }

        const lbl = document.createElement("button");
        lbl.type = "button";
        lbl.className = "node-territory-label";
        const themeBadge = app.theme_name && app.theme_name !== "empty" ? ` · ${app.theme_name}` : "";
        lbl.innerHTML = `◉ ${esc(id.name)}<span class="gov-tag">${esc(gov.model)}${esc(themeBadge)} · ${(entry.node.objects || []).length} obj</span>`;
        lbl.addEventListener("pointerdown", (e) => e.stopPropagation());
        lbl.addEventListener("click", (e) => {
          e.stopPropagation();
          openNodeInspector(entry);
        });
        ring.appendChild(lbl);
        layer.appendChild(ring);

        // Render dynamic World Objects created in this node's Rust kernel (ZERO hardcoded buildings!)
        for (const obj of entry.node.objects || []) {
          const rx = Number(obj.data?.x);
          const ry = Number(obj.data?.y);
          const wx = ox + (Number.isFinite(rx) ? rx : 0);
          const wy = oy + (Number.isFinite(ry) ? ry : -140);
          const card = document.createElement("button");
          card.type = "button";
          card.className = "dynamic-world-obj";
          card.style.left = `${wx}px`;
          card.style.top = `${wy}px`;
          if (app.tokens?.["--space-accent"]) card.style.borderColor = app.tokens["--space-accent"];
          card.innerHTML = `
            <div class="dwo-kind">${esc(obj.kind)} · v${obj.version}</div>
            <div class="dwo-title">${esc(obj.data?.title || obj.id)}</div>
            <div class="dwo-meta">${esc(obj.data?.goal || obj.data?.summary || obj.status)}</div>
          `;
          card.addEventListener("pointerdown", (e) => e.stopPropagation());
          card.addEventListener("click", (e) => {
            e.stopPropagation();
            if (activeNodeId !== id.node_id) crossToNode(entry);
            else setLens("mission_control");
          });
          layer.appendChild(card);
        }
      }

      // Clickable Border / Jump Portal Gate on the boundary between nodes
      if (!entry.isLocal && entry.link) {
        const px = Number(entry.link.portal_pos?.[0]) || (ox - r);
        const py = Number(entry.link.portal_pos?.[1]) || oy;
        const gate = document.createElement("button");
        gate.type = "button";
        gate.className = `node-portal-gate ${entry.online ? "" : "offline"}`;
        gate.style.left = `${px}px`;
        gate.style.top = `${py}px`;
        const isHere = activeNodeId === id.node_id;
        const arrow = entry.link.link_kind === "portal" ? "◎" : (isHere ? "←" : "→");
        gate.innerHTML = `
          <span class="portal-dot"></span>
          <span>${arrow} ${isHere ? `Return to ${esc(mesh.local.identity.name)}` : esc(entry.link.name)}</span>
          <span class="portal-sub">${esc(app.theme_name || entry.link.treaty)}</span>
        `;
        gate.addEventListener("pointerdown", (e) => e.stopPropagation());
        gate.addEventListener("click", (e) => {
          e.stopPropagation();
          const target = isHere ? all[0] : entry;
          crossToNode(target);
        });
        layer.appendChild(gate);
      }
    }
  }

  function openNodeInspector(entry) {
    if (!entry) return;
    const inspector = document.getElementById("world-inspector");
    if (!inspector) return;
    const id = entry.node.identity;
    const app = entry.node.appearance || {};
    const gov = entry.node.constitution || {};
    const stewards = Array.isArray(gov.stewards) ? gov.stewards : [];
    const proposals = Array.isArray(entry.node.proposals) ? entry.node.proposals : [];
    const visitors = Array.isArray(entry.node.visitors) ? entry.node.visitors : [];
    const isHere = activeNodeId === id.node_id;

    inspector.innerHTML = `
      <div class="wi-head">
        <div class="wi-title">◉ ${esc(id.name)}</div>
        <button class="wi-close" id="wi-close">×</button>
      </div>
      <div class="wi-meta">
        ${esc(id.node_id)} · ${esc(id.endpoint)} · lens: <strong>${esc(app.lens || "sky")}</strong> · theme: <strong>${esc(app.theme_name || "empty")}</strong>
      </div>
      <div class="wi-list">
        <div class="wi-row">Governance: <strong>${esc(gov.model)}</strong> (quorum ${gov.quorum_votes || 1}) · v${gov.version || 1}</div>
        <div class="wi-row">Entry: <strong>${esc(gov.entry_policy)}</strong> · Build: <strong>${esc(gov.build_policy)}</strong></div>
        <div class="wi-row">Stewards: ${esc(stewards.join(", ") || "none")}</div>
        <div class="wi-row">Visitors: ${visitors.length ? esc(visitors.map((v) => `${v.display_name} (${v.treaty})`).join(", ")) : "none"}</div>
      </div>
      <div class="wi-actions">
        ${isHere ? "" : `<button class="wi-btn primary" id="ni-cross">Enter Space →</button>`}
        <button class="wi-btn" id="ni-frame">Center Sky</button>
        <button class="wi-btn" id="ni-lens-ws">Workspace Lens</button>
        <button class="wi-btn" id="ni-lens-mc">Mission Control</button>
      </div>
      <div class="wi-list" id="ni-proposals">
        ${proposals.length ? proposals.slice(-4).reverse().map((p) => `
          <div class="gov-prop-card">
            <div class="gp-head">
              <span>${esc(p.title)}</span>
              <span>${esc(p.status)}</span>
            </div>
            <div class="gp-meta">${esc(p.id)} · ${esc(p.kind)} · yes ${(p.votes_for || []).length}/${gov.quorum_votes || 1}</div>
            ${p.status === "open" ? `
              <div class="wi-actions" style="margin-top:4px">
                <button class="wi-btn primary" data-vote-yes="${esc(p.id)}">✓ Vote Yes</button>
                <button class="wi-btn" data-vote-no="${esc(p.id)}">× Vote No</button>
              </div>
            ` : ""}
          </div>
        `).join("") : `<div class="wi-row">No governance proposals yet.</div>`}
      </div>
      <form class="gov-form" id="ni-prop-form">
        <strong>Governance Proposal</strong>
        <input id="ni-prop-title" placeholder="Proposal title" required />
        <select id="ni-prop-preset">
          <option value="entry:open">Entry Policy → Open</option>
          <option value="entry:trusted_peers_only">Entry Policy → Trusted Peers Only</option>
          <option value="build:stewards_only">Build Policy → Stewards Only</option>
          <option value="build:members">Build Policy → Members &amp; Peers</option>
          <option value="quorum:2">Governance → Council Quorum (2 votes)</option>
          <option value="steward:antigravity">Add Steward → antigravity</option>
        </select>
        <button type="submit" class="wi-btn primary">Submit Proposal</button>
      </form>
      <form class="gov-form" id="ni-link-form">
        <strong>Link Another World Node</strong>
        <input id="ni-peer-id" placeholder="peer_id (e.g. node-gamma)" required />
        <input id="ni-peer-url" placeholder="http://127.0.0.1:7790" required />
        <button type="submit" class="wi-btn">+ Link Neighbor Node</button>
      </form>
    `;
    inspector.hidden = false;
    inspector.querySelector("#wi-close").onclick = () => { inspector.hidden = true; };
    inspector.querySelector("#ni-frame").onclick = () => { setLens("sky"); panCameraTo(id.origin?.[0] || 0, id.origin?.[1] || 0); };
    inspector.querySelector("#ni-lens-ws").onclick = () => { inspector.hidden = true; setLens("workspace"); };
    inspector.querySelector("#ni-lens-mc").onclick = () => { inspector.hidden = true; setLens("mission_control"); };
    const crossBtn = inspector.querySelector("#ni-cross");
    if (crossBtn) crossBtn.onclick = () => crossToNode(entry);

    inspector.querySelectorAll("[data-vote-yes],[data-vote-no]").forEach((btn) => {
      btn.onclick = async () => {
        const proposalId = btn.dataset.voteYes || btn.dataset.voteNo;
        const approve = Boolean(btn.dataset.voteYes);
        const r = await (await fetch("/api/federation/governance", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ node_endpoint: id.endpoint, action: "vote", proposal_id: proposalId, approve }),
        })).json();
        showToast(r.ok ? `Vote recorded (${r.proposal?.status})` : `Vote denied: ${r.error}`, !r.ok);
        await refreshMesh();
        openNodeInspector(getAllNodes().find((n) => n.node.identity.node_id === id.node_id));
      };
    });

    inspector.querySelector("#ni-prop-form").onsubmit = async (e) => {
      e.preventDefault();
      const title = inspector.querySelector("#ni-prop-title").value.trim();
      const preset = inspector.querySelector("#ni-prop-preset").value;
      const [key, val] = preset.split(":");
      let kind = "update_policy";
      let payload = {};
      if (key === "entry") payload = { entry_policy: val };
      else if (key === "build") payload = { build_policy: val };
      else if (key === "quorum") payload = { model: "council", quorum_votes: Number(val) };
      else if (key === "steward") { kind = "add_steward"; payload = { actor_id: val }; }
      const r = await (await fetch("/api/federation/governance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ node_endpoint: id.endpoint, action: "propose", title, kind, payload }),
      })).json();
      showToast(r.ok ? `Proposal ${r.proposal?.status}: ${title}` : `Rejected: ${r.error}`, !r.ok);
      await refreshMesh();
      openNodeInspector(getAllNodes().find((n) => n.node.identity.node_id === id.node_id));
    };

    inspector.querySelector("#ni-link-form").onsubmit = async (e) => {
      e.preventDefault();
      const peerId = inspector.querySelector("#ni-peer-id").value.trim();
      const ep = inspector.querySelector("#ni-peer-url").value.trim();
      const r = await (await fetch("/api/federation/link", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          source_endpoint: id.endpoint,
          peer_id: peerId,
          name: peerId,
          endpoint: ep,
          link_kind: "adjacent",
          direction: "east",
          treaty: "collaborator",
          bilateral: true,
        }),
      })).json();
      showToast(r.ok ? `Linked World Node: ${peerId}` : `Link failed: ${r.error}`, !r.ok);
      await refreshMesh();
      openNodeInspector(getAllNodes().find((n) => n.node.identity.node_id === id.node_id));
    };
  }

  function checkSpatialBorderCrossing() {
    if (crossingBusy || currentLens() !== "sky" || !mesh?.local || typeof state === "undefined" || !state.me?.id || !state.actors) return;
    const me = state.actors.get(state.me.id);
    if (!me) return;
    const x = Number(me.x) || 0;
    const y = Number(me.y) || 0;
    const all = getAllNodes();
    for (const entry of all) {
      if (!entry.online) continue;
      const id = entry.node.identity;
      if (id.node_id === activeNodeId) continue;
      const ox = Number(id.origin?.[0]) || 0;
      const oy = Number(id.origin?.[1]) || 0;
      const r = Math.max(240, Number(id.radius) || 560);
      if (Math.hypot(x - ox, y - oy) < r * 0.88) {
        crossToNode(entry, { moveShip: false });
        return;
      }
    }
  }

  async function refreshMesh() {
    try {
      const r = await fetch("/api/federation/mesh", { cache: "no-store" });
      if (!r.ok) return;
      const data = await r.json();
      if (data.ok && data.local) {
        mesh = data;
        renderMesh();
      }
    } catch {}
  }

  window.addEventListener("void-sse-event", (e) => {
    const t = e.detail?.type;
    if (t === "federation_update" || t === "node_crossing" || t === "governance_update" || t === "appearance_update" || t === "node_message") {
      refreshMesh();
    }
  });

  function init() {
    if (!ensureMounts()) return;
    refreshMesh();
    setInterval(() => { if (!document.hidden) refreshMesh(); }, 10000);
    setInterval(() => { if (!document.hidden) checkSpatialBorderCrossing(); }, 900);
    window.VoidFederation = {
      refreshMesh,
      getNodes: getAllNodes,
      crossToNode,
      openNodeInspector,
      setLens,
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

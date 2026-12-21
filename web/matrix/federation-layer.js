/**
 * Void World-Node Federation & Composable Governance Layer
 *
 * - Renders the local sovereign World Node territory ring AND stitched neighbor World Nodes
 *   + jump portals directly on #stage.
 * - Crossing a border (click gate OR fly your ship across the territory boundary) runs real
 *   Rust `void-kernel` `/border/cross` governance admission and updates your active World Node.
 * - Topbar Node Pill opens the live Governance & Federation Inspector (constitution, peers,
 *   proposals, live steward voting, and linking new World Nodes indefinitely).
 */
(() => {
  let mesh = null;
  let activeNodeId = null;
  let activeEndpoint = null;
  let layer = null;
  let toastEl = null;
  let toastTimer = null;
  let crossingBusy = false;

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
    const actions = document.querySelector(".top-actions");
    if (actions && !document.getElementById("btn-world-node")) {
      const btn = document.createElement("button");
      btn.id = "btn-world-node";
      btn.type = "button";
      btn.className = "quiet-pill";
      btn.title = "World Node & Governance Mesh";
      btn.innerHTML = `<span class="node-dot"></span><span id="world-node-label">Node</span>`;
      btn.onclick = () => openNodeInspector(getActiveNodeData());
      actions.prepend(btn);
    }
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
            radius: 540,
          },
          constitution: { model: "unknown", entry_policy: "unknown", stewards: [], quorum_votes: 1 },
          peers: [],
          visitors: [],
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

  function updateTopbarPill() {
    const lbl = document.getElementById("world-node-label");
    const active = getActiveNodeData();
    if (!lbl || !active) return;
    const id = active.node.identity;
    const gov = active.node.constitution;
    const peerCount = (mesh?.peer_nodes || []).length;
    lbl.textContent = `${id.name} · ${gov.model} · ${peerCount} peer${peerCount === 1 ? "" : "s"}`;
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
    const fromId = activeNodeId || mesh?.local?.identity?.node_id || "node-origin";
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
      if (moveShip) {
        panCameraTo(destOrigin[0], destOrigin[1]);
        // Also smoothly glide the human's ship into the destination node's stitched coordinates!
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
      showToast(`Entered ${targetEntry.node.identity.name} · treaty: ${data.visitor?.treaty || "member"} · ${gov.model || "solo"}`);
      await refreshMesh();
      return true;
    } finally {
      crossingBusy = false;
    }
  }

  function renderMesh() {
    if (!ensureMounts() || !mesh?.local) return;
    if (!activeNodeId) {
      activeNodeId = mesh.local.identity.node_id;
      activeEndpoint = mesh.local.identity.endpoint;
    }
    updateTopbarPill();
    layer.innerHTML = "";

    const all = getAllNodes();
    for (const entry of all) {
      const id = entry.node.identity;
      const gov = entry.node.constitution || {};
      const r = Math.max(240, Number(id.radius) || 540);
      const ox = Number(id.origin?.[0]) || 0;
      const oy = Number(id.origin?.[1]) || 0;

      // Stitched contiguous territory ring (skip ring for distant non-adjacent portal-only nodes unless active)
      if (entry.isLocal || entry.link?.link_kind === "adjacent" || activeNodeId === id.node_id) {
        const ring = document.createElement("div");
        ring.className = `node-territory-ring ${entry.isLocal ? "local" : "remote"} ${activeNodeId === id.node_id ? "active" : ""}`;
        ring.style.left = `${ox}px`;
        ring.style.top = `${oy}px`;
        ring.style.width = `${r * 2}px`;
        ring.style.height = `${r * 2}px`;

        const lbl = document.createElement("button");
        lbl.type = "button";
        lbl.className = "node-territory-label";
        lbl.innerHTML = `◉ ${esc(id.name)}<span class="gov-tag">${esc(gov.model)} · ${esc(gov.entry_policy)} · ${(entry.node.visitors || []).length} visitors</span>`;
        lbl.addEventListener("pointerdown", (e) => e.stopPropagation());
        lbl.addEventListener("click", (e) => {
          e.stopPropagation();
          openNodeInspector(entry);
        });
        ring.appendChild(lbl);
        layer.appendChild(ring);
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
          <span class="portal-sub">${esc(entry.link.link_kind)} · ${esc(entry.link.treaty)}</span>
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
        ${esc(id.node_id)} · ${esc(id.endpoint)} · origin (${Math.round(id.origin?.[0] || 0)}, ${Math.round(id.origin?.[1] || 0)}) r=${Math.round(id.radius || 540)}
      </div>
      <div class="wi-list">
        <div class="wi-row">Governance: <strong>${esc(gov.model)}</strong> (quorum ${gov.quorum_votes || 1}) · v${gov.version || 1}</div>
        <div class="wi-row">Entry: <strong>${esc(gov.entry_policy)}</strong> · Build: <strong>${esc(gov.build_policy)}</strong></div>
        <div class="wi-row">Stewards: ${esc(stewards.join(", ") || "none")}</div>
        <div class="wi-row">Visitors: ${visitors.length ? esc(visitors.map((v) => `${v.display_name} (${v.treaty})`).join(", ")) : "none"}</div>
      </div>
      <div class="wi-actions">
        ${isHere ? "" : `<button class="wi-btn primary" id="ni-cross">Cross Border →</button>`}
        <button class="wi-btn" id="ni-frame">Center Sky</button>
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
        <input id="ni-prop-title" placeholder="Proposal title (e.g. Require trusted peers)" required />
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
    inspector.querySelector("#ni-frame").onclick = () => panCameraTo(id.origin?.[0] || 0, id.origin?.[1] || 0);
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

  // Passive spatial fly-across detection: when your ship glides into a stitched neighbor's territory ring!
  function checkSpatialBorderCrossing() {
    if (crossingBusy || !mesh?.local || typeof state === "undefined" || !state.me?.id || !state.actors) return;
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
      const r = Math.max(240, Number(id.radius) || 540);
      const dist = Math.hypot(x - ox, y - oy);
      if (dist < r * 0.88) {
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
    if (t === "federation_update" || t === "node_crossing" || t === "governance_update") {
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
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

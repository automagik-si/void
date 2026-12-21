/**
 * Void First-Time Experience — Upward Cruise Control & Mandatory Copilot Pairing
 *
 * "No human is alone — we always pair with one agent."
 * - Before a copilot is paired, your ship cruises gently upward through pure open sky
 *   (going nowhere yet because no Void space exists), and only the quiet 4-way copilot
 *   choice is shown (Alex · Antigravity · Claude · Codex).
 * - Choosing your copilot pairs it on board your ship, settles into command, and reveals
 *   the prompt directly connected to your copilot (clickable anytime to switch).
 */
(() => {
  let pairedCopilot = null;
  let options = [];
  let gateEl = null;

  function esc(s) {
    return String(s || "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
  }

  function ensureGate() {
    if (gateEl) return gateEl;
    gateEl = document.createElement("section");
    gateEl.id = "copilot-gate";
    gateEl.setAttribute("aria-label", "Choose your copilot");
    gateEl.hidden = true;
    document.body.appendChild(gateEl);
    return gateEl;
  }

  function syncUi() {
    const gate = ensureGate();
    const chip = document.getElementById("target-chip");
    const input = document.getElementById("composer-input");

    if (!pairedCopilot) {
      document.body.classList.add("cruise-up");
      document.body.classList.remove("copilot-ready");
      gate.innerHTML = `
        <h2 class="cg-title">No one flies alone.</h2>
        <p class="cg-sub">Your ship is cruising — choose your copilot to begin.</p>
        <div class="cg-grid">
          ${options.map((o) => `
            <button type="button" class="cg-card" data-copilot="${esc(o.id)}" style="--cg-accent:${esc(o.color)}">
              <span class="cg-dot"></span>
              <span class="cg-name">${esc(o.name)}</span>
              <span class="cg-desc">${esc(o.subtitle)}</span>
            </button>
          `).join("")}
        </div>
      `;
      gate.hidden = false;
      gate.querySelectorAll("[data-copilot]").forEach((btn) => {
        btn.onclick = () => pairWith(btn.dataset.copilot);
      });
      return;
    }

    // Paired! Transition smoothly out of cruise control into command.
    document.body.classList.remove("cruise-up");
    document.body.classList.add("copilot-ready");
    gate.hidden = true;

    if (chip) {
      chip.innerHTML = `<span class="copilot-dot" style="background:${esc(pairedCopilot.color)}"></span>${esc(pairedCopilot.name)}`;
      chip.title = `Copilot: ${pairedCopilot.name} (click to switch)`;
      chip.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        unpairToSwitch();
      };
    }
    if (input) {
      input.placeholder = `Talk to ${pairedCopilot.name}…`;
    }
  }

  async function pairWith(id) {
    try {
      const r = await fetch("/api/copilot", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const d = await r.json();
      if (d.ok && d.paired) {
        pairedCopilot = d.paired;
        syncUi();
        setTimeout(() => document.getElementById("composer-input")?.focus(), 220);
      }
    } catch {}
  }

  async function unpairToSwitch() {
    try {
      await fetch("/api/copilot", { method: "DELETE" });
      pairedCopilot = null;
      syncUi();
    } catch {}
  }

  async function loadCopilot() {
    try {
      const d = await (await fetch("/api/copilot", { cache: "no-store" })).json();
      if (d.ok) {
        options = d.options || [];
        pairedCopilot = d.paired || null;
        syncUi();
      }
    } catch {}
  }

  window.addEventListener("void-sse-event", (e) => {
    if (e.detail?.type === "copilot_paired") {
      pairedCopilot = e.detail.copilot || null;
      syncUi();
    }
  });

  function init() {
    document.body.classList.add("cruise-up");
    loadCopilot();
    window.VoidCopilot = {
      get: () => pairedCopilot,
      pair: pairWith,
      switch: unpairToSwitch,
    };
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();

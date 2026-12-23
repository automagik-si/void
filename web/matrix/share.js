/**
 * Share, behind "A person" (add.js): with whom, how much, and Take back (bridge/doors.mjs). Only in a space that is in a world.
 */
(() => {
  const box = document.getElementById("share"), MAY = { see: "Can look", comment: "Can comment", edit: "Can edit" };
  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const ask = async (op = "", body) => (await fetch(`/api/doors/${op}`, { method: body ? "POST" : "GET", cache: "no-store", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })).json();
  const field = (label, input) => { const l = el("label", label); l.append(input); return l; };
  const who = el("input", "", { type: "email", required: true, placeholder: "name@example.com", autocomplete: "off", spellcheck: false }), may = el("select"), form = el("form"), list = el("ul"), note = el("p", "", { role: "status" });
  for (const [value, text] of Object.entries(MAY)) may.append(new Option(text, value));
  form.append(field("The address they sign in with", who), field("What they may do", may), el("button", "Share", { className: "pill-mini gold" }));
  box.append(el("h3", "Share this space"), form, note, list);

  function draw(d) {
    box.hidden = !d?.world;
    if (!d?.world) return;
    list.replaceChildren(...d.shares.map((s) => {
      const row = el("li"), back = el("button", "Take back", { type: "button", className: "pill-mini" });
      back.setAttribute("aria-label", `Take back what you share with ${s.name}`);
      back.onclick = () => run(() => ask("take_back", { share: s.id }), `${s.name} is out.`);
      row.append(el("span", `${s.name} · ${MAY[s.may]}`), back);
      return row;
    }));
  }
  async function look() { draw(window.VoidViewer?.()?.role === "owner" ? await ask() : null); }
  async function run(what, done) {
    note.textContent = "";
    try { const d = await what(); note.textContent = d.ok ? [done, d.note].filter(Boolean).join(" ") : d.message; await look(); return d.ok; } catch { note.textContent = "Void does not answer. Try again."; }
  }
  form.onsubmit = async (e) => { e.preventDefault(); if (await run(() => ask("share", { handle: who.value, may: may.value }), "They have a door to your space now.")) form.reset(); };
  const quietly = () => void look().catch(() => {});
  addEventListener("matrix-viewer-ready", quietly);
  addEventListener("void-add", (e) => { if (e.detail.way !== "person") return; if (e.detail.ask) who.value = e.detail.ask.who; quietly(); });
})();

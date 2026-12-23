/**
 * "Create Human Invite Link", for the owner on any device of theirs, and who is in (bridge/people.mjs). The link opens
 * Void's private address, for one Tailscale login. While Void has no such address, the button makes the link it always made.
 */
window.VoidPeople = (() => {
  const box = document.getElementById("people");
  let now = null, turn = 0;

  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const ask = async (method, body) => (await fetch("/api/people", { method, cache: "no-store", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })).json();
  const day = (ms) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "long" });
  const devices = (n) => (n === 1 ? "one device" : `${n} devices`);
  const note = el("p", "", { role: "status" }), made = el("div"), list = el("ul");
  const form = document.createElement("form");

  const field = (label, input) => { const l = el("label", label); l.append(input); return l; };
  const login = el("input", "", { name: "login", required: true, placeholder: "name@example.com", autocomplete: "off", autocapitalize: "none", spellcheck: false });
  const called = el("input", "", { name: "name", maxLength: 39, placeholder: "As they are called here", autocomplete: "off" });
  const days = el("select", "", { name: "days" });
  for (const [n, text] of [[1, "1 day"], [7, "7 days"], [30, "30 days"]]) days.append(new Option(text, n, n === 7, n === 7));
  const roles = el("fieldset");
  form.append(field("Their Tailscale login", login), field("Name", called), field("For", days), roles, el("button", "Make the link", { className: "pill-mini gold" }));
  form.hidden = true;
  box.append(form, made, note, list);

  function drawRoles() {
    if (roles.childElementCount) return;
    roles.append(el("legend", "What they may do"));
    for (const [role, means] of Object.entries(now.roles)) {
      const one = el("label"), pick = el("input", "", { type: "radio", name: "role", value: role, required: true });
      one.append(pick, el("b", role[0].toUpperCase() + role.slice(1)), el("span", means));
      roles.append(one); // chosen by hand, never beforehand
    }
  }
  function draw() {
    box.hidden = !now?.on;
    if (!now?.on) return;
    drawRoles();
    list.replaceChildren(...now.people.map((p) => {
      const row = el("li"), end = el("button", "End", { type: "button", className: "pill-mini" });
      const how = p.state === "in" ? `in, on ${devices(p.devices)}, until ${day(p.until)}` : p.state === "invited" ? "invited, not in yet" : "not in";
      end.setAttribute("aria-label", `End ${p.name}`);
      end.onclick = async () => {
        if (end.textContent === "End") { end.textContent = "End now?"; setTimeout(() => { end.textContent = "End"; }, 5000); return; }
        try { const d = await ask("DELETE", { id: p.id }); note.textContent = d.ok ? `${p.name} is out.` : d.message; made.replaceChildren(); await look(); } catch { note.textContent = "Void does not answer. Try again."; }
      };
      row.append(el("span", `${p.name} · ${p.role} · ${how}`, { title: p.login }), end);
      return row;
    }));
  }
  async function look() {
    const mine = ++turn;
    if (window.VoidViewer?.()?.role !== "owner") { now = null; return draw(); }
    const d = await ask("GET");
    if (mine !== turn) return;
    now = d.ok ? d : null;
    draw();
  }

  form.onsubmit = async (e) => {
    e.preventDefault();
    note.textContent = "";
    made.replaceChildren();
    try {
      const d = await ask("POST", { login: login.value, name: called.value, role: form.elements.role.value, days: Number(days.value) });
      if (!d.ok) { note.textContent = d.message || "That did not work."; return; }
      const link = el("input", "", { readOnly: true, value: d.link }), copy = el("button", "Copy", { type: "button", className: "pill-mini gold" });
      link.setAttribute("aria-label", "The link");
      link.onfocus = () => link.select();
      copy.onclick = () => navigator.clipboard.writeText(d.link).then(() => { copy.textContent = "Copied"; }, () => link.focus());
      made.append(link, copy, el("p", `Send it to ${login.value.trim()}. It works once, until tomorrow at this time, and only with that login.`));
      form.reset();
      form.hidden = true;
      now = d;
      draw();
    } catch { note.textContent = "Void does not answer. Try again."; }
  };

  const quietly = () => void look().catch(() => {});
  addEventListener("matrix-viewer-ready", quietly);
  quietly();
  addEventListener("void-sse-event", (e) => { if (e.detail?.type === "people") quietly(); });
  return {
    /** Whether invitations go by the private address: then it asks for whom. */
    async invite() {
      await look();
      if (!now?.on) return false;
      made.replaceChildren();
      note.textContent = "";
      form.hidden = false;
      login.focus();
      return true;
    },
  };
})();

/**
 * "A person", for the owner on any device of theirs, and who is in (bridge/people.mjs). The link opens Void's private address, for
 * one login. In a space that is in a world, share.js stands before it, and an admin is invited behind one more press. While Void
 * has neither, a link lets whoever has it sign in as a guest, as it always did.
 */
(() => {
  const box = document.getElementById("people"), shared = document.getElementById("share");
  let now = null, turn = 0, wantsAdmin = false;

  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const ask = async (method, body) => (await fetch("/api/people", { method, cache: "no-store", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })).json();
  const day = (ms) => new Date(ms).toLocaleDateString([], { day: "numeric", month: "long" });
  const devices = (n) => (n === 1 ? "one device" : `${n} devices`);
  const note = el("p", "", { role: "status" }), made = el("div"), list = el("ul");
  const form = document.createElement("form"), admin = el("button", "Invite an admin", { type: "button", className: "quiet-pill" }), guest = el("button", "Make a link for a guest", { type: "button", className: "add-yes" });

  const field = (label, input) => { const l = el("label", label); l.append(input); return l; };
  const login = el("input", "", { name: "login", type: "email", required: true, placeholder: "Name or address", autocomplete: "off", autocapitalize: "none", spellcheck: false });
  const called = el("input", "", { name: "name", maxLength: 39, autocomplete: "off" }), name = field("What they are called here", called);
  const days = el("select", "", { name: "days" });
  for (const [n, text] of [[1, "1 day"], [7, "7 days"], [30, "30 days"]]) days.append(new Option(text, n, n === 7, n === 7));
  const roles = el("fieldset"), means = el("p"), known = el("ul", "", { className: "add-known" });
  window.VoidAdd.suggest(login, known, "people", { take: (p) => { login.value = p.login; days.focus(); } });
  form.append(field("Who?", login), known, name, field("For how long?", days), roles, el("button", "Make the link", { className: "add-yes" }));
  box.append(admin, means, guest, form, made, note, list);

  function drawRoles() {
    if (roles.childElementCount) return;
    roles.append(el("legend", "What may they do?"));
    for (const [role, means] of Object.entries(now.roles)) {
      const one = el("label"), pick = el("input", "", { type: "radio", name: "role", value: role, required: true });
      one.append(pick, el("b", role[0].toUpperCase() + role.slice(1)), el("span", means));
      roles.append(one); // chosen by hand, never beforehand
    }
  }
  function arrange() {
    const given = made.childElementCount > 0, first = !shared.hidden && !wantsAdmin;
    shared.classList.toggle("off", wantsAdmin); // one form at a time
    form.hidden = given || !now?.on || first;
    admin.hidden = given || !now?.on || !first;
    means.textContent = now?.roles?.admin ?? ""; // beside the way of who only visits, one reads the difference before a press
    means.hidden = admin.hidden;
    guest.hidden = given || !now || now.on || first;
  }
  /** As it stands when one comes here. */
  function begin(ask) {
    made.replaceChildren();
    form.reset();
    if (ask) { login.value = ask.who; days.value = ask.days; }
    note.textContent = "";
    name.hidden = true;
    wantsAdmin = false;
    arrange();
  }
  admin.onclick = () => { wantsAdmin = true; arrange(); login.focus(); };
  new MutationObserver(arrange).observe(shared, { attributeFilter: ["hidden"] }); // share.js hears later whether there is a world
  /** The link: a picture for somebody beside you, and the words for somebody who is not. */
  function give(link, words, { qr, address, short } = {}) {
    const text = el("input", "", { readOnly: true, value: link }), send = el("button", navigator.share ? "Send" : "Copy", { type: "button", className: "add-yes" });
    text.setAttribute("aria-label", "The link");
    text.onfocus = () => text.select();
    send.onclick = () => (navigator.share ? navigator.share({ url: link }) : navigator.clipboard.writeText(link).then(() => { send.textContent = "Copied"; })).catch((e) => { if (e.name !== "AbortError") text.focus(); });
    const beside = el("p", "Beside you? Let them scan this, or open ");
    beside.append(el("b", address), " and type ", el("b", short), ".");
    made.replaceChildren(...(qr ? [window.VoidAdd.picture(qr, "The link, for their phone"), beside] : []), text, send, el("p", words));
    arrange();
  }
  function draw() {
    if (!now?.on) return list.replaceChildren();
    drawRoles();
    list.replaceChildren(...now.people.map((p) => {
      const row = el("li"), end = el("button", "End", { type: "button", className: "pill-mini" });
      const how = p.state === "in" ? `in, on ${devices(p.devices)}, until ${day(p.until)}` : p.state === "invited" ? "invited, not in yet" : "not in";
      end.setAttribute("aria-label", `End ${p.name}`);
      end.onclick = async () => {
        if (end.textContent === "End") { end.textContent = "End now?"; setTimeout(() => { end.textContent = "End"; }, 5000); return; }
        try { const d = await ask("DELETE", { id: p.id }); note.textContent = !d.ok ? d.message : d.visits ? `${p.name} is no admin any more, and can still visit. You end that above, with Take back.` : `${p.name} is out.`; made.replaceChildren(); await look(); } catch { note.textContent = "Void does not answer. Try again."; }
      };
      row.append(el("span", `${p.name} · ${p.role} · ${how}`, { title: p.login }), end);
      return row;
    }));
  }
  async function look() {
    const mine = ++turn, owner = window.VoidViewer?.()?.role === "owner";
    const d = owner ? await ask("GET") : null;
    if (mine !== turn) return;
    now = d?.ok ? d : null;
    window.VoidAdd.offer("person", owner);
    draw();
    arrange();
  }

  form.onsubmit = async (e) => {
    e.preventDefault();
    note.textContent = "";
    try {
      const d = await ask("POST", { login: login.value, name: name.hidden ? "" : called.value, role: form.elements.role.value, days: Number(days.value) });
      if (!d.ok) { if (/name/.test(d.error)) { name.hidden = false; called.focus(); } note.textContent = d.message || "That did not work."; return; }
      give(d.link, `Only for ${login.value.trim()}: once, until tomorrow. Tailscale has to be on there.`, d);
      if (window.VoidAdd.knows(login.value) === false) {
        const first = el("p", "They are not in your Tailscale network yet, and the link opens only there. First ");
        first.append(el("a", "add them to it", { href: "https://login.tailscale.com/admin/users", target: "_blank", rel: "noreferrer" }), ".");
        made.prepend(first);
      }
      form.reset();
      now = { ...now, ...d };
      draw();
    } catch { note.textContent = "Void does not answer. Try again."; }
  };
  guest.onclick = async () => {
    try {
      const d = await (await fetch("/invites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ role: "collaborator", label: "Void Guest" }) })).json();
      if (d.join_url) give(d.join_url, "Whoever has it can sign in here as a guest."); else note.textContent = d.message || "That did not work.";
    } catch { note.textContent = "Void does not answer. Try again."; }
  };

  const quietly = () => void look().catch(() => {});
  addEventListener("matrix-viewer-ready", quietly);
  quietly();
  addEventListener("void-sse-event", (e) => { if (["people", "init"].includes(e.detail?.type)) quietly(); });
  addEventListener("void-add", (e) => { if (e.detail.way === "person") { begin(e.detail.ask); quietly(); } else made.replaceChildren(); });
})();

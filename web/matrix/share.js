/**
 * Behind "A person" (add.js): with whom this space is shared, how much, Take back, and who was here (bridge/doors.mjs). Under it, in
 * #world, how a space joins a world, and for whoever keeps the world its people.
 */
(() => {
  const box = document.getElementById("share"), world = document.getElementById("world"), MAY = { see: "Can look", comment: "Can comment", edit: "Can edit" };
  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const ask = async (op = "", body) => (await fetch(`/api/doors/${op}`, { method: body ? "POST" : "GET", cache: "no-store", headers: { "Content-Type": "application/json" }, body: body && JSON.stringify(body) })).json();
  const field = (label, input) => { const l = el("label", label); l.append(input); return l; };
  const who = el("input", "", { type: "email", required: true, placeholder: "name@example.com", autocomplete: "off", spellcheck: false }), may = el("select"), form = el("form"), list = el("ul"), note = el("p", "", { role: "status" });
  for (const [value, text] of Object.entries(MAY)) may.append(new Option(text, value));
  const head = el("h3"), send = el("button", "", { className: "pill-mini gold" }), login = field("The address they sign in with", who);
  form.append(login, field("What they may do", may), send);
  const link = el("input", "", { type: "text", required: true, placeholder: "https://…/#…", autocomplete: "off", spellcheck: false }), called = el("input", "", { type: "text", required: true, autocomplete: "off" }), join = el("form"), joining = el("details");
  join.append(field("Your invitation to it. It works once", link), field("What others call your space", called), el("button", "Join", { className: "add-yes" }));
  const CLOSED = "They see your canvas and the Void chat, without what is private, and do there what you choose here, nothing else. Your terminals, files, computers and Claude stay closed to them. They come with their own Tailscale login, and are out the moment you take it back.";
  const only = el("p", CLOSED, { className: "only" });
  joining.append(el("summary", "Join a world"), join);
  box.append(head, form, list);

  const here = el("ul"), keeps = el("details"), folk = el("ul"), more = el("form"), name = el("input", "", { type: "text", required: true, autocomplete: "off" }), mail = el("input", "", { type: "email", required: true, placeholder: "name@example.com", autocomplete: "off", spellcheck: false }), told = el("p", "", { className: "share-link", role: "status" });
  more.append(field("What they are called", name), field("The address they sign in with", mail), el("button", "Make an invitation"));
  keeps.append(el("summary", "People in this world"), folk, more, told);
  const kept = el("p", "", { className: "only" });
  box.append(kept, here);
  world.append(joining, keeps);

  /** One line with what can be done about it. */
  function row(text, does, label, run) {
    const li = el("li"), b = el("button", does, { type: "button" });
    b.setAttribute("aria-label", label);
    b.onclick = run;
    li.append(el("span", text), b);
    return li;
  }
  const clock = (ms) => new Date(ms).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" }), day = (ms) => new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" });
  let sure = ""; // whom the keeper is about to remove
  async function drawPeople() {
    const d = await ask("people", {});
    if (!d.ok) { told.textContent = d.message; return; }
    folk.replaceChildren(...d.people.flatMap((p) => [
      p.keeper ? el("li", `${p.name}, who keeps this world`) : row(`${p.name}${p.spaces.length ? "" : ", no space yet"}`, sure === p.id ? "Yes, remove" : "Remove", `Remove ${p.name} from this world`, async () => {
        if (sure !== p.id) { sure = p.id; return drawPeople(); }
        sure = "";
        const r = await ask("remove", { person: p.id });
        told.textContent = r.ok ? `${p.name} is out, with all they shared.` : r.message;
        await drawPeople();
      }),
      ...p.shares.map((s) => { const li = row(`${s.space}, for ${s.with}: ${MAY[s.may].toLowerCase()}`, "End", `End what ${p.name} shares with ${s.with}`, async () => { const r = await ask("end", { share: s.id }); told.textContent = r.ok ? "It is over." : r.message; await drawPeople(); }); li.className = "share-of"; return li; }),
    ]));
  }
  keeps.ontoggle = () => { if (keeps.open) drawPeople().catch(() => {}); };
  more.onsubmit = async (e) => {
    e.preventDefault();
    try { const d = await ask("invite", { name: name.value, handle: mail.value }); told.textContent = d.ok ? `Send this to ${name.value}. It works once: ${d.invitation}` : d.message; if (d.ok) more.reset(); await drawPeople(); } catch { told.textContent = "Void does not answer. Try again."; }
  };

  let silent = ""; // what was last said about a world that is not heard
  function draw(d) {
    const joins = !d?.world || d.out;
    box.hidden = joins;
    world.hidden = joins && !d?.may_join;
    if (box.hidden && world.hidden) return;
    joining.hidden = !joins;
    keeps.hidden = joins || !d.person?.keeper;
    only.hidden = !d.closed;
    head.textContent = d.closed ? "Invite somebody only to visit" : "Share this space";
    send.textContent = d.closed ? "Invite to visit" : "Share";
    login.firstChild.data = d.closed ? "Their Tailscale login. Their world has to know them by the same" : "The address they sign in with";
    form.before(only);
    (joins ? joining : form).after(note);
    if (joins) {
      if (d.out) note.textContent = "Your space is not in its world any more.";
      called.value ||= d.name || `${window.VoidViewer().name.split(" ")[0]}’s space`;
      return;
    }
    const away = { world: "The world has to become new first. Until then nobody visits. It goes on by itself.", space: "Your space has to become new first. Until then nobody visits. It goes on by itself." }[d.behind] ?? "The world does not answer now.";
    if (!d.near) { note.textContent = away; silent = away; }
    else if (note.textContent === silent) note.textContent = "";
    list.replaceChildren(
      ...d.shares.map((s) => row(`${s.name} · ${MAY[s.may]}${s.visits ? ", only visits" : d.closed ? ", not invited to visit" : ""}`, "Take back", `Take back what you share with ${s.name}`, () => run(() => ask("take_back", { share: s.id }), `${s.name} is out.`))),
      ...d.ended.map((s) => row(`The world ended what you shared with ${s.name}`, "Fine", "I have read it", () => run(() => ask("noted", { share: s.id }), ""))));
    kept.textContent = `Who visits your space is written down, here and in your world: when they came, and here also what they changed. It is kept ${d.remembers ? (d.remembers === 1 ? "for a day" : `for ${d.remembers} days`) : "for ever"}, like all of your space’s history.${d.remembers ? " Copies you made of your space still have it until you delete them." : ""} Ask your copilot to change that.`;
    here.replaceChildren(...d.visits.map((v) => el("li", v.until ? `${v.name} was here ${day(v.from)}, ${clock(v.from)} to ${clock(v.until)}` : `${v.name} is here now`)));
  }
  async function look() { draw(window.VoidViewer?.()?.role === "owner" ? await ask() : null); }
  async function run(what, done) {
    note.textContent = "";
    try { const d = await what(); note.textContent = d.ok ? [done, d.note].filter(Boolean).join(" ") : d.message; await look(); return d.ok; } catch { note.textContent = "Void does not answer. Try again."; }
  }
  form.onsubmit = async (e) => { e.preventDefault(); if (await run(() => ask("share", { handle: who.value, may: may.value, visit: !only.hidden }), only.hidden || window.VoidAdd.knows(who.value) !== false ? "They have a door to your space now." : "They have a door to your space now. It opens once they are in your Tailscale network, and they are not in it yet.")) form.reset(); };
  join.onsubmit = async (e) => { e.preventDefault(); if (await run(() => ask("join", { invitation: link.value, name: called.value }), "Your space is in the world now.")) join.reset(); };
  const quietly = () => void look().catch(() => {});
  addEventListener("matrix-viewer-ready", quietly);
  addEventListener("void-add", (e) => { if (e.detail.way !== "person") return; if (e.detail.ask) who.value = e.detail.ask.who; quietly(); });
  addEventListener("void-sse-event", (e) => { if (["visits", "init"].includes(e.detail?.type)) quietly(); });
})();

/**
 * "My phone or computer", for the owner and for an admin, on any device they are in on: a code a phone's camera reads and a person
 * can type. It signs one device of theirs in, within two minutes (bridge/away.mjs). Below it the owner sees which devices are in,
 * and takes out one or all. Not there while Void has no address for it. Where Void lets only the computer make codes, a phone says so.
 */
(() => {
  const box = document.getElementById("phone");
  let over = 0, turn = 0;

  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const button = (text, onclick, more) => el("button", text, { type: "button", onclick, ...more });
  const ask = async (method, body) => (await fetch("/api/phone", { method, cache: "no-store", ...(body && { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }) })).json();
  const put = (...parts) => { clearTimeout(over); box.replaceChildren(...parts); };
  const again = () => button("New code", code, { className: "add-yes" });
  const failed = () => put(el("p", "Void does not answer."), again());
  const inside = el("div", "", { role: "status" }), end = (body) => () => ask("DELETE", body).then(show, failed);
  const time = (ms) => new Date(ms).toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const here = () => window.VoidAdd.way() === "device";
  let now = null;

  /** Who else is in: the owner sees each device, an admin how many of theirs. */
  function count() {
    const n = now?.signed_in ?? 0, all = n > 1 || !now?.devices ? button(n === 1 ? "Sign it out" : "Sign them all out", end()) : "";
    if (!n && !now?.devices?.length) return inside.replaceChildren();
    if (!now.devices) { const p = el("p", `${n === 1 ? "One other device is" : `${n} other devices are`} signed in. `); p.append(all); return inside.replaceChildren(p); }
    const list = el("ul");
    list.append(...now.devices.map((d) => {
      const row = el("li"), name = el("span", d.name);
      name.append(el("small", d.here ? "this one" : `in since ${time(d.since)}`));
      row.append(name);
      if (!d.here) row.append(button("Take out", end({ id: d.id }), { className: "pill-mini", ariaLabel: `Take out ${d.name}` }));
      return row;
    }));
    const p = el("p");
    p.append(all);
    inside.replaceChildren(list, ...(all ? [p] : []));
  }
  async function show() {
    const mine = ++turn, before = now?.signed_in ?? 0, role = window.VoidViewer?.()?.role;
    const said = role === "owner" || role === "admin" ? await ask("GET") : null;
    if (mine !== turn) return;
    now = said?.ok && (said.on || said.on_the_computer) ? said : null;
    window.VoidAdd.offer("device", Boolean(now));
    count();
    if (here() && box.querySelector("svg") && now?.signed_in > before) put(el("p", "It is in."), inside, button("One more", code, { className: "add-yes" }));
  }
  async function code() {
    put(el("p", "One moment…"));
    const made = await ask("POST").catch(() => null);
    if (!here()) return put();
    if (!made?.ok) return failed();
    const hand = el("p", "Or open ");
    hand.append(el("b", made.address), " there and type ", el("b", made.short), ".");
    put(window.VoidAdd.picture(made.qr, "The code for the new device"), el("p", "Scan this with the new device."), hand, el("p", "Once, for two minutes. Tailscale has to be on there."), inside);
    over = setTimeout(() => put(el("p", "The code is over."), again(), inside), made.for_ms);
  }

  const look = () => void show().catch(() => {});
  addEventListener("matrix-viewer-ready", look);
  look(); // over a slow line this comes after who looks is known
  addEventListener("void-sse-event", (e) => { if (["phone", "init"].includes(e.detail?.type)) look(); }); // init: the line to Void is there again, and what came meanwhile was told to nobody here
  // A code is on the screen only while somebody looks at it.
  addEventListener("void-add", () => {
    if (!here()) return put();
    if (now?.on) void code(); else put(el("p", "A new device is added on the computer Void runs on: press your picture there, then this same button."));
  });
})();

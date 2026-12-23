/**
 * "My phone or computer", for the owner at their computer, and for an admin on any device they are in on: a code a phone's
 * camera reads and a person can type. It signs one device of theirs in, within two minutes (bridge/away.mjs). Not there while
 * Void has no address for it. The owner's own such devices say where it is done, until they may do it themselves.
 */
(() => {
  const box = document.getElementById("phone");
  let over = 0, turn = 0;

  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const button = (text, onclick, more) => el("button", text, { type: "button", onclick, ...more });
  const ask = async (method) => (await fetch("/api/phone", { method, cache: "no-store" })).json();
  const put = (...parts) => { clearTimeout(over); box.replaceChildren(...parts); };
  const again = () => button("New code", code, { className: "add-yes" });
  const failed = () => put(el("p", "Void does not answer."), again());
  const inside = el("p", "", { role: "status" });
  const here = () => window.VoidAdd.way() === "device";
  let now = null;

  function count() {
    const n = now?.signed_in ?? 0, admin = window.VoidViewer?.()?.role === "admin";
    inside.textContent = !n ? "" : `${n === 1 ? "One" : n} ${admin ? "other " : ""}device${n === 1 ? " is" : "s are"} signed in. `;
    if (n) inside.append(button(n === 1 ? "Sign it out" : "Sign them all out", () => ask("DELETE").then(show, failed)));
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
    put(window.VoidAdd.picture(made.qr, "The code for your phone"), el("p", "Scan this with your phone."), hand, el("p", "Once, for two minutes. Tailscale has to be on there."), inside);
    over = setTimeout(() => put(el("p", "The code is over."), again(), inside), made.for_ms);
  }

  const look = () => void show().catch(() => {});
  addEventListener("matrix-viewer-ready", look);
  look(); // over a slow line this comes after who looks is known
  addEventListener("void-sse-event", (e) => { if (e.detail?.type === "phone") look(); });
  // A code is on the screen only while somebody looks at it.
  addEventListener("void-add", () => {
    if (!here()) return put();
    if (now?.on) void code(); else put(el("p", "A new device is added on the computer Void runs on: press your picture there, then this same button."));
  });
})();

/**
 * "Open on your phone or another computer", for the owner at their computer, and for an admin on any device they are in on: a code a
 * phone's camera reads and a person can type. It signs one device of theirs in, within two minutes (bridge/away.mjs).
 * Nothing is shown to guests, on the owner's own such devices, or while Void has no address for it.
 */
(() => {
  const box = document.getElementById("phone"), panel = document.getElementById("profile-panel");
  let over = 0, turn = 0;

  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const button = (text, onclick, more) => el("button", text, { type: "button", onclick, ...more });
  const ask = async (method) => (await fetch("/api/phone", { method, cache: "no-store" })).json();
  const put = (...parts) => { clearTimeout(over); box.replaceChildren(...parts); box.hidden = !parts.length; };
  const failed = () => put(offer(), el("p", "Void does not answer. Try again."));
  const offer = (text = "Open on your phone or another computer") => button(text, () => code().catch(failed), { className: "quiet-pill" });

  async function show() {
    const mine = ++turn;
    const admin = window.VoidViewer?.()?.role === "admin";
    if (!admin && window.VoidViewer?.()?.role !== "owner") return put();
    const now = await ask("GET");
    if (mine !== turn) return;
    if (!now.on) return put();
    if (!now.signed_in) return put(offer());
    const one = now.signed_in === 1, line = el("p", admin ? (one ? "You are in on one other device. " : `You are in on ${now.signed_in} other devices. `) : one ? "One device is signed in. " : `${now.signed_in} devices are signed in. `);
    line.append(button(one ? "Sign it out" : "Sign them all out", () => ask("DELETE").then(show, failed)));
    put(offer(), line);
  }

  async function code() {
    const mine = ++turn, made = await ask("POST");
    if (mine !== turn) return;
    if (!made.ok) return failed();
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), path = document.createElementNS(svg.namespaceURI, "path"), n = made.qr.length + 8;
    svg.setAttribute("viewBox", `0 0 ${n} ${n}`);
    svg.setAttribute("shape-rendering", "crispEdges");
    svg.setAttribute("role", "img");
    svg.setAttribute("aria-label", "The code for your phone");
    path.setAttribute("d", made.qr.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join(""));
    svg.append(path);
    const hand = el("p", "On a computer, open ");
    hand.append(el("b", made.address), " and type ", el("b", made.short), ".");
    put(svg, el("p", "Point your phone's camera at this."), hand, el("p", "It works once, for two minutes, and only on your own devices with Tailscale on."));
    box.scrollIntoView({ block: "nearest" }); // on a phone the panel is longer than the screen
    over = setTimeout(() => put(offer("Make a new code"), el("p", "The code is over.")), made.for_ms);
  }

  const look = () => void show().catch(() => {});
  addEventListener("matrix-viewer-ready", look);
  look(); // over a slow line this comes after who looks is known
  addEventListener("void-sse-event", (e) => { if (e.detail?.type === "phone") look(); });
  // A code is on the screen only while somebody looks at it.
  panel.addEventListener("toggle", (e) => { if (e.newState === "closed" && box.querySelector("svg")) look(); });
})();

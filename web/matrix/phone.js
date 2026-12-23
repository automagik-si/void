/**
 * "Open on your phone", for the owner at their computer: a code the phone's camera reads. It signs the phone in once,
 * within two minutes (bridge/away.mjs). Nothing is shown to guests, on the phone itself, or while Void has no address for it.
 */
(() => {
  const box = document.getElementById("phone"), panel = document.getElementById("profile-panel");
  let over = 0, turn = 0;

  const el = (tag, text = "", more = {}) => Object.assign(document.createElement(tag), { textContent: text, ...more });
  const button = (text, onclick, more) => el("button", text, { type: "button", onclick, ...more });
  const ask = async (method) => (await fetch("/api/phone", { method, cache: "no-store" })).json();
  const put = (...parts) => { clearTimeout(over); box.replaceChildren(...parts); box.hidden = !parts.length; };
  const failed = () => put(offer(), el("p", "Void does not answer. Try again."));
  const offer = (text = "Open on your phone") => button(text, () => code().catch(failed), { className: "quiet-pill" });

  async function show() {
    const mine = ++turn;
    if (window.VoidViewer?.()?.role !== "owner") return put();
    const now = await ask("GET");
    if (mine !== turn) return;
    if (!now.on) return put();
    if (!now.signed_in) return put(offer());
    const line = el("p", "Your phone is signed in. ");
    line.append(button("Sign it out", () => ask("DELETE").then(show, failed)));
    put(line);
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
    put(svg, el("p", "Point your phone's camera at this. It works once, for two minutes, and only on your own phone with Tailscale on."));
    over = setTimeout(() => put(offer("Make a new code"), el("p", "The code is over.")), made.for_ms);
  }

  const look = () => void show().catch(() => {});
  addEventListener("matrix-viewer-ready", look);
  addEventListener("void-sse-event", (e) => { if (e.detail?.type === "phone") look(); });
  // A code is on the screen only while somebody looks at it.
  panel.addEventListener("toggle", (e) => { if (e.newState === "closed" && box.querySelector("svg")) look(); });
})();

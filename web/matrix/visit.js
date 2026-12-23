/**
 * A visit: the other space fills the window, inside an edge that is this space's own page (bridge/doors.mjs). It opens
 * out of the door that was pressed and goes back into it. The canvas stays as it was, and rests meanwhile.
 *
 * And the other side of it: when this page is itself the visited space, it tells the edge around it that it is here, and
 * whoever may edit gets the one button they need, a new note.
 */
(() => {
  let open = null, from = null;
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  const others = () => [...document.body.children].filter((el) => el !== open && el.tagName !== "SCRIPT");
  /** Where the door stands in the window: the visit comes out of there. */
  function place(el, door) {
    const r = door?.isConnected ? door.getBoundingClientRect() : { top: innerHeight / 2, bottom: innerHeight / 2, left: innerWidth / 2, right: innerWidth / 2 };
    for (const [name, v] of [["--t", r.top], ["--r", innerWidth - r.right], ["--b", innerHeight - r.bottom], ["--l", r.left]]) el.style.setProperty(name, `${Math.max(0, v)}px`);
  }
  function visit(share, door) {
    if (open || !/^[a-z0-9]+$/.test(share)) return;
    from = door;
    open = document.createElement("iframe");
    open.id = "visit";
    open.title = "A visit";
    open.src = `/visit/${share}`;
    place(open, door);
    open.className = "far";
    document.body.append(open);
    for (const el of others()) el.inert = true;
    open.getBoundingClientRect();
    open.className = "coming";
    open.addEventListener("load", () => open?.contentWindow.focus(), { once: true });
  }
  function home() {
    const el = open;
    if (!el) return;
    for (const other of others()) other.inert = false;
    open = null;
    place(el, from);
    el.className = "going far";
    if (still.matches) el.remove(); else setTimeout(() => el.remove(), 440);
    from?.focus?.({ preventScroll: true });
  }
  addEventListener("void-visit", (e) => visit(String(e.detail?.share), e.detail?.from));
  addEventListener("message", (e) => { if (open && e.source === open.contentWindow && e.origin === location.origin && e.data?.t === "void-home") home(); });
  addEventListener("matrix-viewer-ready", () => {
    const me = window.VoidViewer();
    if (me.role !== "visitor") return;
    parent.postMessage({ t: "void-here" }, "*"); // it says nothing, and the edge knows this window
    if (me.may !== "edit") return;
    const button = Object.assign(document.createElement("button"), { type: "button", id: "new-note", textContent: "New note" });
    button.onclick = async () => {
      const at = window.VoidField?.middle();
      if (!at) return;
      button.disabled = true;
      try {
        const d = await (await fetch("/api/notes", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ x: Math.round(at.x), y: Math.round(at.y) }) })).json();
        if (d.ok) window.VoidField.show({ card: d.id });
      } catch { /* the button is there to press again */ }
      button.disabled = false;
    };
    document.body.append(button);
  });
  window.VoidVisit = { visiting: () => Boolean(open), home };
})();

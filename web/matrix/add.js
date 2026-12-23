/**
 * "Add a device or a person": the one place for whoever and whatever is let into this Void. What stands behind each way belongs
 * to its own script: phone.js, people.js, share.js and web/app/src/computers.tsx. Each says with `offer` whether it is there for
 * who looks, and hears `void-add` when its way is opened (`detail.way`, and in `detail.ask` whom the copilot was asked for), or with an empty one when nobody looks any more.
 */
window.VoidAdd = (() => {
  const $ = (id) => document.getElementById(id), panel = $("add-panel"), open = $("btn-add"), back = $("add-back"), title = $("add-title"), nav = panel.querySelector("nav");
  const ways = [...nav.querySelectorAll("[data-way]")], offered = () => ways.filter((w) => !w.hidden), nameOf = (w) => w.textContent.trim();
  let now = "", net = null; // `net`: who and what the owner's network has, only while a way is open that needs it

  async function look() {
    const mine = (net = {});
    const d = await (await fetch("/api/add/network", { cache: "no-store" })).json().catch(() => null);
    if (net === mine) { net = d?.ok ? d : {}; dispatchEvent(new Event("void-network")); }
  }

  function go(way, ask = null) {
    const only = offered().length === 1;
    now = way;
    nav.hidden = $("add-say").hidden = Boolean(way);
    back.hidden = !way || only;
    title.textContent = way ? nameOf(ways.find((w) => w.dataset.way === way)) : "Add";
    for (const e of panel.querySelectorAll("div[data-way]")) e.hidden = e.dataset.way !== way;
    net = null;
    if (way === "person" || way === "computer") look().catch(() => {});
    dispatchEvent(new CustomEvent("void-add", { detail: { way, ask } }));
  }
  /** `way`: straight to it, with what the copilot was asked for, `{ who, days }`. Always the choice for something that is not there. */
  function show(way = "", ask = null) {
    const there = offered();
    if (!there.length) return false;
    $("profile-panel").hidePopover(); // both stand over everything, and one is enough
    if (!panel.matches(":popover-open")) panel.showPopover();
    go(there.length === 1 ? there[0].dataset.way : there.some((w) => w.dataset.way === way) ? way : "", ask);
    return true;
  }
  open.onclick = () => show();
  back.onclick = () => { go(""); ways.find((w) => !w.hidden)?.focus(); };
  for (const w of ways) w.onclick = () => go(w.dataset.way);
  panel.addEventListener("toggle", (e) => { if (e.newState === "closed") go(""); });

  return {
    show, way: () => now,
    offer(way, is) {
      ways.find((w) => w.dataset.way === way).hidden = !is;
      const there = offered();
      open.hidden = !there.length;
      open.textContent = there.length === 1 && there[0].dataset.way === "device" ? "Add a device" : "Add a device or a person";
      if (now && !there.some((w) => w.dataset.way === now)) go("");
    },
    /**
     * What fits the words in `input`, to press, in `list`: `of` is "people" (from the first letter) or "computers" (also before it).
     * `take` gets the one that was pressed, `skip` says which are not offered, `does` stands on each.
     */
    suggest(input, list, of, { take, skip = () => false, does = "" }) {
      const show = () => {
        const words = input.value.trim().toLowerCase(), all = (net?.[of] ?? []).filter((o) => !skip(o));
        const fit = !words && of === "people" ? [] : all.filter((o) => `${o.name} ${o.login ?? ""}`.toLowerCase().includes(words) && o.login !== words);
        list.replaceChildren(...fit.slice(0, 4).map((o) => {
          const row = document.createElement("li"), pick = document.createElement("button"), name = document.createElement("span");
          pick.type = "button";
          name.textContent = o.name;
          if (o.login ?? (o.on === false && "off now")) name.append(Object.assign(document.createElement("small"), { textContent: o.login ?? "off now" }));
          pick.append(name, ...(does ? [Object.assign(document.createElement("b"), { textContent: does })] : []));
          pick.onclick = () => { take(o); list.replaceChildren(); };
          row.append(pick);
          return row;
        }));
      };
      const gone = () => list.replaceChildren(), on = [[input, "input", show], [window, "void-network", show], [window, "void-add", gone]];
      for (const [who, what, how] of on) who.addEventListener(what, how);
      show();
      return () => { for (const [who, what, how] of on) who.removeEventListener(what, how); };
    },
    /** Whether the network has this person: undefined when Void cannot tell. */
    knows: (login) => (net?.known ? net.people.some((p) => p.login.toLowerCase() === login.trim().toLowerCase()) : undefined),
    /** A code as a picture for a camera. */
    picture(rows, label) {
      const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), path = document.createElementNS(NS, "path"), n = rows.length + 8;
      for (const [k, v] of Object.entries({ viewBox: `0 0 ${n} ${n}`, "shape-rendering": "crispEdges", role: "img", "aria-label": label, class: "add-code" })) svg.setAttribute(k, v);
      path.setAttribute("d", rows.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + 4} ${y + 4}h1v1h-1z` : ""))).join(""));
      svg.append(path);
      return svg;
    },
  };
})();

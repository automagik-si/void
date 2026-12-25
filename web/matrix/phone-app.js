/**
 * Void as an app on a phone: it opens where one left, the bar of the phone has the colour of the page, and it can be installed.
 * Loaded in the head, before anything else draws. The phone's way back is web/app/src/back.ts.
 */
(() => {
  const root = document.documentElement, small = matchMedia("(max-width: 780px), (max-height: 500px) and (pointer: coarse)"); // as in small.css
  const own = matchMedia("(display-mode: standalone), (display-mode: fullscreen), (display-mode: minimal-ui)");
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
  const keep = (key, words) => { try { if (words === null) localStorage.removeItem(key); else localStorage.setItem(key, words); } catch { /* private window */ } };

  // ---- Day and night (matrix.js has the button and keeps the choice) ----
  const bar = document.querySelector('meta[name="theme-color"]');
  const colour = () => { bar.content = root.dataset.theme === "day" ? "#fffefc" : "#14121f"; }; // --vc-page
  if (read("void.theme") === "night") root.removeAttribute("data-theme");
  colour();
  new MutationObserver(colour).observe(root, { attributeFilter: ["data-theme"] });

  // ---- The world view, for who asked for it: ?phone=world turns it on in this browser, any other word off (web/app/src/world.tsx) ----
  const VIEW = "void.phone", asked = new URL(location.href).searchParams.get("phone");
  if (asked !== null) {
    keep(VIEW, asked === "world" ? asked : null);
    const url = new URL(location.href);
    url.searchParams.delete("phone");
    history.replaceState(history.state, "", url);
  }
  const world = asked === "world" || (asked === null && read(VIEW) === "world");
  const view = () => { if (world && small.matches) root.dataset.phone = "world"; else delete root.dataset.phone; };
  view();
  small.addEventListener("change", view);

  // ---- Where one left ----
  // An app that was swiped away begins without its session storage. The open tabs and the unsent words wait outside of it, until sign-out.
  const LEFT = "void.app.left", WORDS = /^void\.(tabs|tabs\.of|draft:.*|sending:.*)$/, SAME_PLACE = 30 * 60_000;
  let left = null, signedOut = false, again = false; // again: the page loads itself for a new version and keeps its own place (update.js)
  try { again = sessionStorage.getItem("void.kept") !== null; } catch { /* private window */ }
  if (small.matches) {
    try { left = JSON.parse(read(LEFT)); } catch { /* as if it was never here */ }
    try { if (left && !sessionStorage.getItem("void.tabs.of")) for (const [key, words] of Object.entries(left.words)) sessionStorage.setItem(key, words); } catch { /* private window */ }
  }
  /** The card at the top of the screen, unless that is the front one: the front is where it opens anyway. */
  function cardInSight() {
    if (!document.body.classList.contains("off-front")) return null;
    const roof = document.querySelector(".topbar").getBoundingClientRect().bottom + 40;
    const seen = [...document.querySelectorAll(".va")].map((el) => [el.getBoundingClientRect(), el.dataset.id]).filter(([r]) => r.bottom > roof && r.top < innerHeight && r.right > 40 && r.left < innerWidth - 40);
    return seen.sort((a, b) => a[0].top - b[0].top)[0]?.[1] ?? null;
  }
  function leave() {
    if (!small.matches || signedOut || !window.VoidViewer?.()?.id) return;
    try { keep(LEFT, JSON.stringify({ at: Date.now(), card: cardInSight(), words: Object.fromEntries(Object.entries(sessionStorage).filter(([key]) => WORDS.test(key))) })); } catch { /* private window */ }
  }
  const forget = () => { signedOut = true; keep(LEFT, null); };
  addEventListener("pagehide", leave);
  document.addEventListener("visibilitychange", () => { if (document.hidden) leave(); });
  addEventListener("void-sse-event", (e) => { if (e.detail?.type === "signed_out") forget(); });
  addEventListener("submit", (e) => { if (e.target.id === "logout") forget(); }, true);

  // ---- Installing it: behind one's own picture until the phone has it, and in one line over the chat at the first visit ----
  const HAS = "void.app.installed", SAID = "void.app.said", samsung = /SamsungBrowser/.test(navigator.userAgent), apple = /iPhone|iPad/.test(navigator.userAgent);
  let asks = null, line = null; // the browser's own question, when it gives one
  if (own.matches || navigator.standalone) keep(HAS, "yes"); // so the browser this app belongs to does not offer it again
  const wanted = () => small.matches && location.protocol === "https:" && top === window && !read(HAS);
  const first = !read(SAID);
  const HOW = samsung ? "To have Void as an app, open it in Chrome, sign in with a new code, and install it there. From this browser many phones refuse it as unsafe."
    : apple ? "To have Void as an app, press Share, then Add to Home Screen."
    : "To have Void as an app, open the browser's menu and press Add to Home screen.";
  const make = (tag, more) => Object.assign(document.createElement(tag), more);
  const press = (textContent, onclick, className = "") => make("button", { type: "button", textContent, onclick, className });
  const away = () => { line?.remove(); line = null; };
  function offer() {
    const place = document.getElementById("app-install"), canAsk = asks && !samsung;
    if (!place) return;
    place.hidden = !wanted();
    if (place.hidden) return away();
    place.replaceChildren(canAsk ? press("Install Void on this phone", install, "quiet-pill") : make("p", { textContent: HOW }));
  }
  /** Once in this browser. */
  function sayOnce() {
    if (!first || !wanted() || (!line && read(SAID))) return;
    keep(SAID, "yes");
    const canAsk = asks && !samsung;
    line ??= make("aside", { id: "app-offer", ariaLabel: "Void as an app" });
    line.classList.toggle("told", !canAsk);
    line.replaceChildren(make("p", { textContent: canAsk ? "Void as an app" : HOW }), ...(canAsk ? [press("Install", install, "yes")] : []), press(canAsk ? "Not now" : "Got it", away));
    if (!line.isConnected) document.body.append(line);
  }
  async function install() {
    const question = asks;
    if (!question) return;
    asks = null; // it can be asked once
    away();
    question.prompt();
    await question.userChoice;
    offer();
  }
  addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); asks = e; offer(); sayOnce(); }); // the browser's own banner stays away
  addEventListener("appinstalled", () => { keep(HAS, "yes"); offer(); });

  addEventListener("DOMContentLoaded", () => {
    if (isSecureContext) navigator.serviceWorker?.register("/matrix/app/worker.js", { scope: "/matrix", updateViaCache: "none" }).catch(() => {}); // on every device: it bridges a restart. Without it Void is as it was

    // The first moment ends with the first card, or when there is none.
    const start = document.getElementById("app-start"), began = performance.now();
    const ready = !again && setInterval(() => {
      const past = performance.now() - began, cards = document.querySelector(".va");
      if (!cards && past < (document.body.classList.contains("field-open") ? 3000 : 8000)) return;
      clearInterval(ready);
      if (left?.card && Date.now() - left.at < SAME_PLACE) window.VoidField?.read(left.card, true);
      start.classList.add("over");
      setTimeout(() => start.remove(), 300);
    }, 60);
    if (again) start.remove();

    offer();
    if (!first || !wanted()) return;
    const strip = new ResizeObserver(([entry]) => root.style.setProperty("--app-chat", `${entry.target.offsetHeight}px`));
    const found = setInterval(() => { const chat = document.getElementById("copilot-strip"); if (chat) { clearInterval(found); strip.observe(chat); } }, 500);
    // A browser asks by itself after half a minute of use. One that never does gets the sentence.
    setTimeout(() => { if (!asks) sayOnce(); }, 60_000);
  });
})();

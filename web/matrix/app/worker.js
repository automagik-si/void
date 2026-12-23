/**
 * Keeps nothing: every page comes from Void itself, each time. It is here because Samsung Internet asks for a worker before
 * it installs a page, and because an app has no bar to say that Void cannot be reached. Then this one says so, and goes on by itself.
 */
const NOTICE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><meta name="theme-color" content="#fffefc"><title>Void</title>
<style>body{margin:0;min-height:100dvh;display:grid;place-items:center;text-align:center;color:#372d49;background:#fffefc;font:18px/1.5 system-ui,sans-serif;overscroll-behavior:none}body.night{color:#f9f2ff;background:#14121f}main{padding:24px;max-width:320px}h1{font:500 26px/1.3 system-ui,sans-serif;margin:0 0 10px}p{margin:0;opacity:.75}</style></head>
<body><main role="status"><h1>Void cannot be reached</h1><p>Look whether this phone is online and Tailscale is on. Void comes back here by itself.</p></main><script>
try { if (localStorage.getItem("void.theme") === "night") { document.body.className = "night"; document.querySelector("[name=theme-color]").content = "#14121f"; } } catch {}
let asking = false;
const look = async () => {
  if (asking || document.hidden) return;
  asking = true;
  try { if ((await fetch("/auth/session", { cache: "no-store", signal: AbortSignal.timeout(8000) })).status < 500) location.reload(); } catch {}
  asking = false;
};
setInterval(look, 4000);
addEventListener("online", look);
document.addEventListener("visibilitychange", look);
</script></body></html>`;
const notice = () => new Response(NOTICE, { status: 503, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });

addEventListener("install", () => skipWaiting());
addEventListener("activate", (e) => e.waitUntil(Promise.all([clients.claim(), registration.navigationPreload?.enable()])));
addEventListener("fetch", (e) => {
  if (e.request.mode !== "navigate" || e.request.destination !== "document") return;
  e.respondWith((async () => {
    try {
      const page = (await e.preloadResponse) || (await fetch(e.request));
      return [502, 503, 504].includes(page.status) ? notice() : page; // while Void restarts, who stands in front of it answers
    } catch { return notice(); }
  })());
});

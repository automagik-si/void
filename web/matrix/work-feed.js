// One foreground subscription to the selected DM. Abort on every scope change.
(() => {
  let selected, timer, pending;
  function cancel() {
    clearTimeout(timer);
    pending?.abort();
    pending = null;
  }

  async function poll() {
    if (!selected || document.hidden || pending) return;
    const scope = selected;
    const controller = pending = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5500);
    try {
      const response = await fetch("/api/matrix/work?" + new URLSearchParams(scope), {
        cache:"no-store", signal:controller.signal, redirect:"error", mode:"same-origin",
      });
      const unauthorized = response.status === 401 || response.status === 403;
      if (!unauthorized && !response.ok) return;
      const data = unauthorized || response.status === 204 ?
        {...scope, observedAt:Date.now(), status:unauthorized ? "offline" : null, events:[], children:[]} :
        await response.json();
      if (pending === controller && !controller.signal.aborted && selected === scope) window.VoidWorkstream.receive(data);
    } catch { /* A stale snapshot is indicated by the panel. Never interrupt the composer. */ }
    finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = null;
        if (selected && !document.hidden) timer = setTimeout(poll, 2500);
      }
    }
  }

  function sync({open,actorId,room,thread}) {
    cancel();
    selected = open && actorId && room && thread ? {actorId,room,thread} : null;
    poll();
  }
  window.addEventListener("void-work-scope", event => sync(event.detail));
  document.addEventListener("visibilitychange", () => document.hidden ? cancel() : poll());
  window.addEventListener("pagehide", cancel);
  window.addEventListener("pageshow", () => { clearTimeout(timer); poll(); });
  if (window.VoidWorkstream?.scope) sync(window.VoidWorkstream.scope);
})();

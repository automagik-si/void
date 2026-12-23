/**
 * The copilot was asked to let a device or a person in (plugins/add): the question stands right above the line one types in,
 * and Yes opens "Add a device or a person" (web/matrix/add.js) at the right way. What lasts is pressed there.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Ask = { id: string; what: "device" | "person"; who?: string; days?: number };

export function Adding({ place }: { place: HTMLElement }) {
  const [asks, setAsks] = useState<Ask[]>([]), [wrong, setWrong] = useState("");
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    let d: { ok?: boolean; asks?: Ask[] } | null = null;
    if (window.VoidViewer?.()?.role === "owner") try { d = await (await fetch("/api/add", { cache: "no-store" })).json(); } catch { /* the next event asks again */ }
    if (mine === turn.current) setAsks(d?.ok && Array.isArray(d.asks) ? d.asks : []);
  }, []);
  useEffect(() => {
    void load();
    const onEvent = (e: Event) => { const t = (e as CustomEvent).detail?.type; if (t === "init" || t === "adding" || t === "plugins_updated") void load(); };
    addEventListener("void-sse-event", onEvent);
    addEventListener("matrix-viewer-ready", load);
    return () => { removeEventListener("void-sse-event", onEvent); removeEventListener("matrix-viewer-ready", load); };
  }, [load]);
  const ask = asks[0];
  if (!ask) return null;
  const say = async (yes: boolean) => {
    setWrong("");
    const d = await fetch("/api/add", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: ask.id, yes }) }).then((r) => r.json()).catch(() => null) as { ok?: boolean; message?: string } | null;
    if (!d?.ok) return setWrong(d?.message ?? "Void does not answer. Try again.");
    setAsks((a) => a.filter((one) => one.id !== ask.id));
    if (yes && !window.VoidAdd?.show(ask.what, ask)) setWrong("Void has no private address yet, so there is nothing to open.");
  };
  const device = ask.what === "device";
  return createPortal(
    <section className="vc va-ask-arca" aria-label={device ? "Add a device?" : "Invite a person?"}>
      <header><span>Your copilot asks</span>{asks.length > 1 && <span>1 of {asks.length}</span>}</header>
      <h3>{device ? "Add a phone or a computer of yours?" : `Invite ${ask.who}?`}</h3>
      {!device && <p>You choose what they may do.</p>}
      {wrong && <p className="bad" role="status">{wrong}</p>}
      <footer>
        <button type="button" className="yes" onClick={() => void say(true)}>{device ? "Show the code" : "Invite"}</button>
        <button type="button" onClick={() => void say(false)}>No</button>
      </footer>
    </section>, place);
}

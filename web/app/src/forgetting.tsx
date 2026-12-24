/**
 * The copilot was asked to let Void, or the world its owner keeps, remember for a shorter time. That deletes for good, so it counts only
 * after the owner's press here (bridge/agreed.mjs), which goes back with the day they read. It stands where the copilot's other questions do.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

type Ask = { name: string; days: number; ask: string; goes: string; stays: string };
const DAY = 86_400_000, STANDS = 700; // ms: a press that was on its way to something else is none
/** The first midnight after what goes: "before" that day nothing is left out. */
const dayOf = (days: number) => { const d = new Date(Date.now() - days * DAY); d.setHours(24, 0, 0, 0); return d; };
const inWords = (d: Date) => d.toLocaleDateString("en-GB", { day: "numeric", month: "long", ...(d.getFullYear() !== new Date().getFullYear() && { year: "numeric" }) });

export function Forgetting({ place }: { place: HTMLElement }) {
  const [asks, setAsks] = useState<(Ask & { before: number })[]>([]);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    let d: { ok?: boolean; asks?: Ask[] } | null = null;
    if (window.VoidViewer?.()?.role === "owner") try { d = await (await fetch("/api/agree", { cache: "no-store" })).json(); } catch { /* the next event asks again */ }
    if (mine === turn.current) setAsks(d?.ok && Array.isArray(d.asks) ? d.asks.map((a) => ({ ...a, before: dayOf(a.days).getTime() })) : []);
  }, []);
  useEffect(() => {
    void load();
    const onEvent = (e: Event) => {
      const d = (e as CustomEvent).detail;
      if (["init", "agreed", "visits"].includes(d?.type) || (d?.type === "things" && (d.changed?.some((t: { id: string }) => t.id === "settings") || d.removed?.includes("settings")))) void load();
    };
    addEventListener("void-sse-event", onEvent);
    addEventListener("matrix-viewer-ready", load);
    return () => { removeEventListener("void-sse-event", onEvent); removeEventListener("matrix-viewer-ready", load); };
  }, [load]);
  const ask = asks[0];
  return ask ? createPortal(<Question key={`${ask.name} ${ask.days} ${ask.before}`} ask={ask} more={asks.length - 1} again={load} />, place) : null;
}

function Question({ ask, more, again }: { ask: Ask & { before: number }; more: number; again: () => Promise<void> }) {
  const [wrong, setWrong] = useState(""), [busy, setBusy] = useState(false), since = useRef(performance.now());
  async function say(yes: boolean, e: React.MouseEvent) {
    if (!e.isTrusted || busy || performance.now() - since.current < STANDS) return; // only a person's own press
    setBusy(true);
    setWrong("");
    const d = await fetch("/api/agree", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: ask.name, days: ask.days, before: ask.before, yes }) }).then((r) => r.json()).catch(() => null) as { ok?: boolean; message?: string } | null;
    if (!d?.ok) setWrong(d?.message ?? "Void does not answer. Try again.");
    await again();
    setBusy(false);
  }
  return (
    <section className="vc va-ask-arca danger va-forget" aria-label={ask.ask}>
      <header><span>Your copilot asks</span>{more > 0 && <span>1 of {more + 1}</span>}</header>
      <h3>{ask.ask}</h3>
      <p>{ask.goes.replace("{day}", inWords(new Date(ask.before)))}</p>
      <p>{ask.stays}</p>
      {wrong && <p className="bad" role="status">{wrong}</p>}
      <footer>
        <button type="button" className="yes" disabled={busy} onClick={(e) => void say(true, e)}>Delete it for good</button>
        <button type="button" disabled={busy} onClick={(e) => void say(false, e)}>No, keep it</button>
      </footer>
    </section>);
}

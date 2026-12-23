/**
 * The owner's computers (plugins/computers): what the copilot asks to add or take away stands right above the line they type
 * in, and the list in their profile. The page draws both itself, because a press here does something for good.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

declare global { interface Window { VoidAdd?: { offer(way: "device" | "person" | "computer", is: boolean): void; show(way?: string, ask?: object): boolean; suggest(input: HTMLInputElement, list: HTMLElement, of: "people" | "computers", how: { take: (one: { name: string }) => void; skip?: (one: { name: string }) => boolean; does?: string }): () => void } } }

type Computer = { id?: string; name: string; here?: boolean; state: string; since?: number; works: number; waits: number };
type Ask = { id: string; what: "add" | "remove"; name: string; target?: string; state: "asked" | "doing" | "failed"; why?: string };
type Stand = { computers: Computer[]; asks: Ask[] };
const NOBODY = "Void does not answer. Try again.";

async function press(body: object): Promise<{ ok: boolean; message?: string }> {
  try { return await (await fetch("/api/computers", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })).json(); } catch { return { ok: false, message: NOBODY }; }
}

const time = (ms: number) => new Date(ms).toLocaleString([], { ...(Date.now() - ms > 72_000_000 && { day: "numeric", month: "short" }), hour: "2-digit", minute: "2-digit" });
export const agentsOn = ({ works, waits }: Pick<Computer, "works" | "waits">) =>
  !works && !waits ? "no agents" : [works && `${works} at work`, waits && `${waits} waiting`].filter(Boolean).join(", ");
export const howItIs = (c: Computer) => (c.state === "connected" ? agentsOn(c)
  : c.state === "connecting" ? "Void is reaching for it"
  : c.state === "needs_login" ? `needs you to sign in again: type “hc machine login ${c.name}” in a terminal on Void's computer`
  : c.since ? `cannot be reached since ${time(c.since)}` : "cannot be reached");

export function Computers({ place }: { place: HTMLElement }) {
  const [now, setNow] = useState<Stand | null>(null);
  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    if (window.VoidViewer?.()?.role !== "owner") return setNow(null);
    let d: ({ ok: boolean } & Stand) | null = null;
    try { d = await (await fetch("/api/computers", { cache: "no-store" })).json(); } catch { /* the next event asks again */ }
    if (mine === turn.current) setNow(d?.ok && d.asks && d.computers ? d : null);
  }, []);
  const profile = document.getElementById("profile-panel"), list = document.getElementById("computers");
  useEffect(() => {
    void load();
    let looking = 0;
    const onEvent = (e: Event) => { const t = (e as CustomEvent).detail?.type; if (t === "init" || t === "computers" || t === "plugins_updated") void load(); };
    const onToggle = (e: Event) => { clearInterval(looking); if ((e as ToggleEvent).newState === "open") { void load(); looking = window.setInterval(load, 10_000); } };
    addEventListener("void-sse-event", onEvent);
    addEventListener("matrix-viewer-ready", load);
    profile?.addEventListener("toggle", onToggle);
    return () => { clearInterval(looking); removeEventListener("void-sse-event", onEvent); removeEventListener("matrix-viewer-ready", load); profile?.removeEventListener("toggle", onToggle); };
  }, [load, profile]);
  const add = document.getElementById("add-computer");
  useEffect(() => { window.VoidAdd?.offer("computer", Boolean(now)); }, [now]);
  if (!now) return null;
  return <>
    {now.asks[0] && createPortal(<Asked key={now.asks[0].id} ask={now.asks[0]} more={now.asks.length} />, place)}
    {list && createPortal(<List computers={now.computers} />, list)}
    {add && createPortal(<Add there={now.computers} />, add)}
  </>;
}

function Asked({ ask: { id, what, name, target, state, why }, more }: { ask: Ask; more: number }) {
  const [sent, setSent] = useState(false), [wrong, setWrong] = useState("");
  const busy = sent || state === "doing", add = what === "add";
  const say = async (yes: boolean) => {
    setSent(true); setWrong("");
    const d = await press({ id, yes });
    setSent(false);
    if (!d.ok) setWrong(d.message ?? "That did not work.");
  };
  return (
    <section className="vc va-ask-arca" aria-label={add ? "Add a computer?" : "Take a computer away?"} aria-busy={busy}>
      <header><span>Your copilot asks</span>{more > 1 && <span>1 of {more}</span>}</header>
      <h3>{add ? `Add the computer ${name}?` : `Take the computer ${name} away?`}</h3>
      <p>{add ? <>Void reaches it as <b>{target}</b>. You and your copilot can then open terminals there.</> : "Its terminals go on there. No agent on it gets into Void any more."}</p>
      {(wrong || (state === "failed" && why)) && <p className="bad" role="status">{wrong || why}</p>}
      <footer>
        <button type="button" className="yes" disabled={busy} onClick={() => void say(true)}>{busy ? (add ? "Adding it…" : "Taking it away…") : state === "failed" ? "Try again" : add ? "Add" : "Take it away"}</button>
        <button type="button" disabled={busy} onClick={() => void say(false)}>{state === "failed" ? "Leave it" : "No"}</button>
      </footer>
    </section>
  );
}

/** Behind "A computer for agents". How it goes is said where a question of the copilot's stands, so this closes. */
function Add({ there }: { there: Computer[] }) {
  const input = useRef<HTMLInputElement>(null), fits = useRef<HTMLUListElement>(null), names = useRef(there), send = useRef<(target: string) => void>(() => {});
  const [target, setTarget] = useState(""), [wrong, setWrong] = useState(""), [busy, setBusy] = useState(false);
  const add = async (target: string) => {
    setTarget(target); setBusy(true); setWrong("");
    const d = await press({ add: target.trim() });
    setBusy(false);
    if (!d.ok) return setWrong(d.message ?? "That did not work.");
    setTarget("");
    document.getElementById("add-panel")?.hidePopover();
  };
  names.current = there;
  send.current = (target) => void add(target);
  useEffect(() => window.VoidAdd?.suggest(input.current!, fits.current!, "computers", { take: (c) => send.current(c.name), skip: (c) => names.current.some((n) => n.name === c.name), does: "Add" }), []);
  return (
    <form onSubmit={(e) => { e.preventDefault(); void add(target); }}>
      <label>Its name<input ref={input} value={target} onChange={(e) => setTarget(e.target.value)} required placeholder="attic, or ada@attic" autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
      <ul className="add-known" ref={fits} />
      <button type="submit" className="add-yes" disabled={busy}>{busy ? "Adding it…" : "Add"}</button>
      <p role="status">{wrong}</p>
    </form>
  );
}

function List({ computers }: { computers: Computer[] }) {
  const [sure, setSure] = useState(""), [note, setNote] = useState("");
  useEffect(() => { if (!sure) return; const soon = setTimeout(() => setSure(""), 5000); return () => clearTimeout(soon); }, [sure]);
  const take = async (c: Computer) => {
    if (sure !== c.id) return setSure(c.id!);
    setSure("");
    const d = await press({ take: c.id });
    setNote(d.ok ? `${c.name} is taken away.` : d.message ?? "That did not work.");
  };
  return <>
    <h3>Computers</h3>
    <ul>{computers.map((c) => (
      <li key={c.id ?? ""} data-state={c.state}>
        <span><b>{c.name}</b><small>{howItIs(c)}</small></span>
        {c.id && <button type="button" className="pill-mini" aria-label={sure === c.id ? `Take ${c.name} away now?` : `Take ${c.name} away`} onClick={() => void take(c)}>{sure === c.id ? "Take away now?" : "Take away"}</button>}
      </li>
    ))}</ul>
    <p role="status">{note}</p>
  </>;
}

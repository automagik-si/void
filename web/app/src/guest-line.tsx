/** Under a card a visitor changed last: who, when, by which invitation, and the two ways back (bridge/record.mjs). For the owner alone. */
import { useState, useSyncExternalStore } from "react";
import { dayOf, timeOf } from "./when";

type Wrote = { name: string; at: number; share: string; shared_at: number; holds: boolean };
let wrote: Record<string, Wrote> = {}, turn = 0;
const watchers = new Set<() => void>();
const watch = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f); }; };
async function load() {
  if (window.VoidViewer?.()?.role !== "owner") return;
  const mine = ++turn, d = await fetch("/api/doors/", { cache: "no-store" }).then((r) => r.json()).catch(() => null);
  if (mine !== turn || !d?.ok || JSON.stringify(d.wrote ?? {}) === JSON.stringify(wrote)) return;
  wrote = Object.fromEntries(Object.entries((d.wrote ?? {}) as Record<string, Wrote>).map(([id, w]) => [id, JSON.stringify(w) === JSON.stringify(wrote[id]) ? wrote[id]! : w]));
  watchers.forEach((f) => f());
}
addEventListener("matrix-viewer-ready", () => void load());
addEventListener("void-sse-event", (e) => {
  const d = (e as CustomEvent).detail;
  if (d.type === "visits" || (d.type === "things" && [...(d.changed ?? []).map((t: { id: string }) => t.id), ...(d.removed ?? [])].some((id) => id in wrote))) void load();
});

export function GuestLine({ id }: { id: string }) {
  const w = useSyncExternalStore(watch, () => wrote[id]), [trouble, setTrouble] = useState(""), [busy, setBusy] = useState(false);
  if (!w) return null;
  const ask = async (op: string, body: object) => {
    setBusy(true);
    const d = await fetch(`/api/doors/${op}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).then((r) => r.json()).catch(() => ({ message: "Void does not answer. Try again." }));
    setTrouble(d.ok ? "" : d.message);
    setBusy(false);
    void load();
  };
  return (
    <aside className="va-guest" aria-label="Changed by a visitor">
      <p>{w.name} edited this {timeOf(w.at)}{w.holds ? `, by your invitation of ${dayOf(w.shared_at)}.` : ". What you shared is taken back."}</p>
      <div>
        {w.holds && <button type="button" disabled={busy} title={`${w.name} is out at once, and cannot come in again`} onClick={() => void ask("take_back", { share: w.share })}>Take back</button>}
        <button type="button" disabled={busy} title="As it was before, here only" onClick={() => void ask("undo", { id })}>Undo</button>
        <button type="button" disabled={busy} title="Leave it as it is, and this line goes" onClick={() => void ask("seen", { id })}>Keep</button>
      </div>
      {trouble && <p role="alert">{trouble}</p>}
    </aside>
  );
}

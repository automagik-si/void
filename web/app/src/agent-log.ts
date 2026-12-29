/** The copilot's agents and what each one's transcript holds, for every part of the page that shows them. */
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { Sent } from "./attached";
import type { Agent } from "./crew";

/** One line of an agent's transcript. `n` stays while its result comes in. A terminal also has the `command`, how what came back begins (`out`), and how many lines `more` there are. */
/** A person who wrote to an agent. */
export type By = { id: string; name: string };
/** Their name, when it is not who looks at the page. */
export const otherName = (by?: By) => (by && by.id !== window.VoidViewer?.()?.id ? by.name : undefined);
/** `files`: what went along with the owner's words. */
export type Entry = { n: number; at: string; kind: "say" | "tool" | "heard" | "note"; text: string; tool?: string; failed?: boolean; from?: "you" | "copilot"; by?: By; files?: Sent[]; command?: string; out?: string[]; more?: number };
/** An earlier session of a lead: what it handed over, what its successor said, and whether what its terminal showed is kept (`screen`). */
export type Past = { n: number; since: string; until: string; handover?: string; words?: string; screen: boolean };
export type Log = { sessions?: Past[]; entries: Entry[]; waiting: { at: string; words: string; by?: By; files?: Sent[] }[]; note?: string };
export const empty: Log = { entries: [], waiting: [] };

/** Void has said who there is, or why not. */
export const agentsRead = () => feed.known || Boolean(feed.note);
// Read when somebody looks, and again when Void says they changed.
/** `known`: Void has said who there is. */
type Feed = { agents: Agent[]; note: string; known: boolean };
let feed: Feed = { agents: [], note: "", known: false };
const watchers = new Set<() => void>();
let reading = false, again = false;
export async function readAgents() {
  if (reading) { again = true; return; }
  reading = true;
  try {
    const r = await fetch("/api/crew", { cache: "no-store" });
    const d = await r.json();
    feed = d.ok ? { agents: d.agents, note: "", known: true } : { agents: [], known: false, note: r.status === 403 ? "Only the owner of this Void sees its agents." : "Void cannot read the agents right now." };
  } catch { feed = { ...feed, note: "Void does not answer. It tries again with the next news." }; }
  reading = false;
  watchers.forEach((f) => f());
  if (again) { again = false; void readAgents(); }
}
const heard = (e: Event) => { const type = (e as CustomEvent).detail?.type; if (type === "crew" || type === "init") void readAgents(); };
function subscribe(f: () => void) {
  watchers.add(f);
  if (watchers.size === 1) { addEventListener("void-sse-event", heard); void readAgents(); }
  return () => { watchers.delete(f); if (!watchers.size) removeEventListener("void-sse-event", heard); };
}
export const agentsNow = () => feed.agents;
export const useAgents = () => useSyncExternalStore(subscribe, () => feed, () => feed);

/** What moved in one agent's transcript, asked for again only when its `news` does. */
export function useLog(id: string, news: string, printed = false) {
  const [log, setLog] = useState<Log>(empty);
  const read = useRef({ id, at: 0, busy: false, again: false, entries: new Map<number, Entry>() });
  useEffect(() => {
    if (!id) return;
    if (read.current.id !== id) { read.current = { id, at: 0, busy: false, again: false, entries: new Map() }; setLog(empty); }
    const r = read.current;
    void (async function next() {
      if (r.busy) { r.again = true; return; }
      r.busy = true;
      try {
        const d = await (await fetch(`/api/crew/${id}/log?after=${r.at}${printed ? "&printed" : ""}`, { cache: "no-store" })).json();
        if (!d.ok) throw new Error(d.message);
        if (d.reset) r.entries.clear();
        for (const e of d.entries as Entry[]) r.entries.set(e.n, e);
        for (const n of r.entries.keys()) { if (r.entries.size <= 600) break; r.entries.delete(n); }
        r.at = d.at;
        if (read.current === r) setLog({ entries: [...r.entries.values()].sort((a, b) => a.n - b.n), waiting: d.waiting, sessions: d.sessions });
      } catch { setLog((old) => ({ ...old, note: "Void cannot read this agent right now." })); }
      r.busy = false;
      if (r.again) { r.again = false; void next(); }
    })();
  }, [id, news]);
  return log;
}

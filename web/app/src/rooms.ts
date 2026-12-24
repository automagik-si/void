/** What people and agents say to each other, as Void keeps it: the room everybody shares, and conversations of two. */
import { useSyncExternalStore } from "react";

export type Actor = { id: string; name: string; kind: string; role?: string; color?: string | null; here?: boolean; picture?: string };
export type Words = { id: string; room: string; thread: string; sender_id: string; sender_name: string; sender_kind?: string; color?: string | null; text: string; ts: number; aside?: boolean; delivery?: string; away?: string[] }; // `away`: the people it calls who were not here since
type Viewer = { id: string; role?: string; may?: string }; // `may`: of a visitor from another space
declare global { interface Window { VoidViewer?: () => Viewer | null } }

export const ROOM = "void";
export const ROOM_THREAD = `room:${ROOM}`;
export const threadWith = (id: string) => `dm:${[window.VoidViewer?.()?.id ?? "", id].sort().join(":")}`;

/** A copilot's words for its own person reach the room too. They were not said to the room. */
const isAside = (m: Words) => m.aside ?? /^copilot-/.test(m.sender_id);

type Talk = { title: string; actors: Actor[]; threads: Map<string, Words[]>; writing: Map<string, number> }; // `writing`: who writes in the room now, and when Void said so last
let talk: Talk = { title: `#${ROOM}`, actors: [], threads: new Map(), writing: new Map() };
const watchers = new Set<() => void>();
const set = (next: Partial<Talk>) => { talk = { ...talk, ...next }; watchers.forEach((f) => f()); };

const RECEIPTS = ["pending", "queued", "unconfirmed", "waiting", "held", "delivered", "timeout", "failed", "replied"];
const further = (a?: string, b?: string) => (RECEIPTS.indexOf(a ?? "") > RECEIPTS.indexOf(b ?? "") ? a : b);
/** Adds what is new, in the order it was said. Words that came twice stay once, and old news takes no receipt back. */
export function merge(had: Words[], came: Words[]): Words[] {
  const all = new Map<string, Words>();
  for (const m of [...had, ...came]) if (!isAside(m)) all.set(m.id, { ...m, delivery: further(all.get(m.id)?.delivery, m.delivery) });
  return [...all.values()].sort((a, b) => a.ts - b.ts).slice(-200);
}
/** How much others said after `read`. */
export const newSince = (words: Words[], read: number, me?: string) => words.filter((m) => m.ts > read && m.sender_id !== me).length;
function add(came: Words[]) {
  const threads = new Map(talk.threads);
  for (const thread of new Set(came.filter((m) => m.room === ROOM).map((m) => m.thread))) {
    threads.set(thread, merge(threads.get(thread) ?? [], came.filter((m) => m.room === ROOM && m.thread === thread)));
  }
  return threads;
}

export async function readThread(thread: string) {
  try {
    const d = await (await fetch(`/api/matrix/world?${new URLSearchParams({ room: ROOM, thread })}`, { cache: "no-store" })).json();
    if (d.ok) set({ actors: d.actors, title: titleIn(d.rooms), threads: add(d.messages) });
  } catch { /* the next connection reads it */ }
}
const titleIn = (rooms?: { id: string; title?: string }[]) => rooms?.find((r) => r.id === ROOM)?.title || talk.title;

function heard(e: Event) {
  const d = (e as CustomEvent).detail;
  if (d?.type === "init") {
    set({ actors: d.actors, title: titleIn(d.rooms), threads: add(d.messages ?? []) });
    for (const thread of new Set([ROOM_THREAD, ...talk.threads.keys()])) void readThread(thread); // what was said while the line was down
  } else if (d?.type === "presence") set({ actors: d.actors });
  else if (d?.type === "actor") set({ actors: [...talk.actors.filter((a) => a.id !== d.actor.id), d.actor] });
  else if (d?.type === "writes") writes(d.id);
  else if (d?.type === "message") { stops(d.message.sender_id); set({ ...(d.actors && { actors: d.actors }), threads: add([d.message]) }); }
  else if (d?.type === "delivery") {
    const m = talk.threads.get(d.thread)?.find((w) => w.id === d.id);
    if (m) set({ threads: add([{ ...m, delivery: d.delivery, away: d.away }]) });
  }
}
export function watchRooms() {
  addEventListener("void-sse-event", heard);
  void readThread(ROOM_THREAD);
}
export const useRooms = () => useSyncExternalStore((f) => { watchers.add(f); return () => watchers.delete(f); }, () => talk, () => talk);

const WRITES = 3000; // how often a page says that its person still writes
function stops(id: string, since?: number) {
  if (!talk.writing.has(id) || (since && talk.writing.get(id) !== since)) return;
  const writing = new Map(talk.writing);
  writing.delete(id);
  set({ writing });
}
function writes(id: string) {
  const at = Date.now();
  set({ writing: new Map(talk.writing).set(id, at) });
  setTimeout(() => stops(id, at), WRITES + 1500);
}
let toldAt = 0;
/** Lets the others who are here see that this person writes in the room. What they write stays here until it is sent. */
export function tellWriting() {
  const me = window.VoidViewer?.()?.id, now = Date.now();
  if (now - toldAt < WRITES || !talk.actors.some((a) => a.kind === "human" && a.here && a.id !== me)) return;
  toldAt = now;
  void fetch("/api/matrix/walk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ client_id: sessionStorage.getItem("matrix_ui_client_id"), writes: true }) }).catch(() => {});
}

/** Says it, as the person who is signed in here. */
export async function say(thread: string, text: string) {
  const r = await fetch("/api/matrix/say", { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ room: ROOM, thread, text, account_id: window.VoidViewer?.()?.id, authenticated: true, operator_mode: "self" }), signal: AbortSignal.timeout(12_000) });
  if (r.status === 409) throw new Error("You are signed in as somebody else now. Load the page again.");
  const d = await r.json();
  toldAt = 0;
  if (d.ok) set({ threads: add([d.message]) });
  return d.ok as boolean;
}

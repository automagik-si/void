/** What the ship of the world view on a phone says, and which places stand beside each other there. Only the rules; world.tsx draws them. */
import { useSyncExternalStore } from "react";
import { isDone, isFinished, needsYou, same, type Place } from "./queue";

type Data = Record<string, unknown>;
export type Piece = { id: string; title: string; data: Data | null; queue?: number; project?: string; x: number; y: number };
export type Room<T extends Piece = Piece> = { name: string; hue?: number; cards: T[] };

const OTHER = "Other", ROW = 1290; // two places of one row of the canvas need not stand at quite the same height
/** The projects side by side, as they stand on the canvas: row by row. They keep their order whatever happens in them, so that one finds them again.
 * In each its queue, then what else belongs to it. What belongs to none comes last. */
export function roomsOf<T extends Piece>(cards: T[], places: Place[]): Room<T>[] {
  const row = (p: Place) => Math.round(p.y / ROW), first = places.length ? Math.min(...places.map((p) => p.y)) : 0;
  const rooms: Room<T>[] = [...places].sort((a, b) => row({ ...a, y: a.y - first }) - row({ ...b, y: b.y - first }) || a.x - b.x).map(({ name, hue }) => ({ name, hue, cards: [] }));
  const inTurn = [...cards].sort((a, b) => (a.queue ?? Infinity) - (b.queue ?? Infinity) || a.y - b.y || a.x - b.x || (a.id < b.id ? -1 : 1));
  for (const c of inTurn) {
    const name = c.project ?? OTHER;
    let room = rooms.find((r) => same(r.name, name));
    if (!room) rooms.push((room = { name, cards: [] }));
    room.cards.push(c);
  }
  return rooms.filter((r) => r.cards.length);
}

/** Two short lines: `says`, of the card in front or the name of the one that is meant, and `why`. `to`: the card a press leads to. */
export type Matter = { says: string; why: string; to?: string; needs: boolean };
const wordsOf = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** What matters now: the first card of the queue that needs the person, over all projects (queue.ts has the order). `line` is that queue,
 * `at` the card in front, `answered` those whose answer is on its way, `shown` the one Claude points at. */
export function matterOf({ line, at, answered = () => false, shown, name = "Claude" }: { line: Piece[]; at: string | null; answered?: (id: string) => boolean; shown?: Piece | null; name?: string }): Matter {
  if (shown && shown.id !== at) return { says: shown.title, why: `${name} shows you this`, to: shown.id, needs: false };
  const needs = line.filter((c) => c.data && needsYou(c.data) && !answered(c.id)), i = needs.findIndex((c) => c.id === at), next = needs[(i + 1) % needs.length];
  if (i >= 0) return { says: isFinished(needs[i]!.data!) ? "Ready for your yes" : "This waits for your answer", why: needs.length > 1 ? `Then ${needs.length - 1} more` : "Then nothing else waits", to: next!.id === at ? undefined : next!.id, needs: true };
  if (next) return { says: next.title, why: isFinished(next.data!) ? "Ready for your yes" : wordsOf((next.data!.ask as Data | undefined)?.text) || "Waits for you", to: next.id, needs: true };
  if (!line.length) return { says: "Tell me what you need", why: "Nothing is here yet", needs: false };
  const busy = line.filter((c) => c.data?.state === "now" && !isDone(c.data)).length;
  return { says: "Nothing waits for you", why: busy ? `${busy} at work` : "Nothing is at work", to: line[0]!.id === at ? undefined : line[0]!.id, needs: false };
}

/** The line over the field reads it here (fold.tsx). `first`: it is said also while Claude works. Null: not this view, or nothing is known yet. */
export type Said = (Matter & { go: () => void; first: boolean }) | null;
let said: Said = null;
const watchers = new Set<() => void>();
export function tell(next: Said) { said = next; watchers.forEach((f) => f()); }
export const useSaid = () => useSyncExternalStore((f) => { watchers.add(f); return () => { watchers.delete(f); }; }, () => said);

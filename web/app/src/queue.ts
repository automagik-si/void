/**
 * The queue of work: which card is in front, and why. bridge/ and the page use this same file. A place changes only when a
 * result, a state or importance does: nothing here knows what time it is.
 *
 *   finished, then what waits for the person, then what has one result left, then what is important, then the rest with
 *   the fewest results left first; then what was not begun, and last the cards nobody promised anything for.
 */
import type { Box } from "./protocol.ts";

type Data = Record<string, unknown>;
type Result = { text?: string; state?: string; shown_at?: string; checked_at?: string };
export type Queued = { id: string; data: Data; since?: string | null };

const resultsOf = (data: Data) => (Array.isArray(data.results) ? data.results.filter((r): r is Result => Boolean(r && typeof r === "object" && (r as Result).text)) : []);
const time = (at: unknown) => (typeof at === "string" && Date.parse(at)) || 0;
export const waitsForYou = (data: Data) => data.state === "you" || Boolean((data.ask as { text?: unknown } | undefined)?.text);
/** One thing a person can look at or try: a picture or video the bridge keeps (bridge/proofs.mjs), or a page. */
export type Proof = { label: string; image?: string; video?: string; url?: string };
export const proofOf = (data?: Data) => (Array.isArray(data?.proof) ? data.proof.filter((p): p is Proof => Boolean(typeof p?.label === "string" && [p.image, p.video, p.url].some((v) => typeof v === "string" && v))) : []);
/** All that was promised is checked, or whoever wrote the card says that it is done. */
export function isDone(data: Data) {
  const all = resultsOf(data);
  return data.state === "done" || (all.length > 0 && all.every((r) => r.state === "checked"));
}
/** Done, and there is something to see it by. Nobody promised anything on an automatic card. */
export const isFinished = (data: Data) => isDone(data) && (Boolean(data.auto) || proofOf(data).length > 0);
export const finishedAt = (data: Data) => time(data.done_at) || Math.max(0, ...resultsOf(data).map((r) => time(r.checked_at)));
export type Verdict = { happy: boolean; at: string; words?: string };
/** The person was happy with it: until it is worked on again it is gone. */
export function isRead(data: Data) {
  const last = (data.verdicts as Verdict[] | undefined)?.at(-1);
  return isDone(data) && Boolean(last?.happy) && time(last!.at) >= finishedAt(data);
}

/** How many results are not there yet, or null when none were promised. */
function leftOf(data: Data) { const all = resultsOf(data); return all.length ? all.filter((r) => r.state !== "shown" && r.state !== "checked").length : null; }
const notBegun = (data: Data) => data.state === "next" || data.state === "later";

function group(data: Data) {
  const left = leftOf(data);
  if (isFinished(data)) return data.auto ? 7 : 0; // nobody waits for an answer on an automatic card
  if (waitsForYou(data)) return 1;
  if (!data.important && notBegun(data)) return 6;
  if (isDone(data) || (left !== null && left <= 1)) return 2;
  if (data.important) return 3;
  return left !== null ? 4 : data.auto ? 7 : 5;
}
/** From the pace of the results that are there: how long the others take. Only for two that are equal otherwise. */
function toGo({ data, since }: Queued) {
  const all = resultsOf(data), ready = all.map((r) => time(r.shown_at)).filter(Boolean), took = Math.max(0, ...ready) - time(since);
  return ready.length && time(since) && took > 0 ? (took / ready.length) * (all.length - ready.length) : Infinity;
}

/** The ids, front first. */
export function inOrder(tasks: Queued[]): string[] {
  const keyed = tasks.map((t) => {
    const g = group(t.data), all = resultsOf(t.data);
    // Reports stay in the order they came, so that the one being read is not pushed away.
    const by = g === 0 ? [finishedAt(t.data)] : [leftOf(t.data) ?? 0, all.filter((r) => r.state !== "checked").length, toGo(t)];
    return { id: t.id, key: [g, ...by, time(t.data.started_at) || time(t.since) || Infinity] };
  });
  return keyed.sort((a, b) => {
    for (let i = 0; i < Math.max(a.key.length, b.key.length); i++) { const x = a.key[i] ?? 0, y = b.key[i] ?? 0; if (x !== y) return x < y ? -1 : 1; }
    return a.id < b.id ? -1 : 1;
  }).map((k) => k.id);
}

/** Why a card is where it is, in a few words. Empty when there is nothing to say. */
export function whyOf(data: Data): string {
  const left = leftOf(data);
  if (isDone(data)) return isFinished(data) ? "Done" : "No proof yet";
  if (waitsForYou(data)) return "Waiting for you";
  if (!data.important && notBegun(data)) return data.state === "next" ? "Next" : "Later";
  const far = left === null ? "" : left === 0 ? "not checked yet" : left === 1 ? "one result left" : `${left} results left`;
  const words = data.important ? ["important", far.replace(/ results? /, " ")] : [far];
  return words.filter(Boolean).join(", ").replace(/^\w/, (c) => c.toUpperCase());
}

/** The card in front stands whole at the left. The others wait beside it, one under the other, shorter the further back. */
export const QUEUE = { w: 530, aside: 62, gap: 10, head: 34 };
/** How much of the canvas is kept free for it: nothing new is put there. The ships stand at the left of the cards. */
export const ROOM = { w: 2 * QUEUE.w + QUEUE.aside + 60, h: 940, left: 60 };
export type Form = "whole" | "short" | "line";
const formOf = (n: number): Form => (n === 0 ? "whole" : n < 3 ? "short" : "line");
export type Spot = { x: number; y: number; form: Form };

/** Where each one stands. What is already there (`others`) stays: a card goes under it. `end` is the place after the last. */
export function stack(cards: { id: string; h: number }[], at: { x: number; y: number }, others: Box[] = []): { spots: Map<string, Spot>; end: { x: number; y: number } } {
  const free = (x: number, y: number, h: number) => {
    for (let hit; (hit = others.find((b) => x < b.x + b.w && b.x < x + QUEUE.w && y < b.y + b.h && b.y < y + h)); ) y = hit.y + hit.h + QUEUE.gap;
    return y;
  };
  const spots = new Map<string, Spot>(), x = at.x + QUEUE.w + QUEUE.aside;
  let next = at.y + QUEUE.head; // level with the paper of the one in front, which has its handle above it
  cards.forEach(({ id, h }, n) => {
    if (!n) return spots.set(id, { x: at.x, y: free(at.x, at.y, h), form: formOf(0) });
    const y = free(x, next, h);
    spots.set(id, { x, y, form: formOf(n) });
    next = y + h + QUEUE.gap;
  });
  return { spots, end: { x, y: free(x, next, 40) } };
}

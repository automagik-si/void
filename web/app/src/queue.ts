/**
 * The queues of work, one for each project a task names: which card is in front, and why. bridge/ and the page use this same
 * file. A place changes only when a result, a state or importance does: nothing here knows what time it is.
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
const OTHER = "Other";
export const projectOf = (data: Data) => (typeof data.project === "string" && data.project.trim()) || OTHER;
/** Two agents may write the name of a project a little differently. */
export const same = (a = OTHER, b = OTHER) => a.toLowerCase() === b.toLowerCase();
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

/** The person has something to do here: a question, or finished work to say yes to. */
export const needsYou = (data: Data) => (isFinished(data) && !data.auto) || (!isDone(data) && waitsForYou(data));
/** Nobody works on it: it waits, or facts.ts found that nobody is on it, or that it can go on. */
const STILL = new Set<unknown>(["waiting", "idle", "free"]);
/** What goes on in a project, in a few words. */
export function countOf(all: Data[]) {
  const needs = all.filter(needsYou).length, work = all.filter((d) => !needsYou(d) && !notBegun(d) && !STILL.has(d.state)).length, rest = all.length - needs - work;
  return [needs && `${needs} ${needs > 1 ? "need" : "needs"} you`, work && `${work} at work`, rest && `${rest} waiting`].filter(Boolean).join(", ");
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
  if (typeof data.is === "string") return data.is; // how it really stands (facts.ts)
  if (!data.important && notBegun(data)) return data.state === "next" ? "Next" : "Later";
  const far = left === null ? "" : left === 0 ? "not checked yet" : left === 1 ? "one result left" : `${left} results left`;
  const words = data.important ? ["important", far.replace(/ results? /, " ")] : [far];
  return words.filter(Boolean).join(", ").replace(/^\w/, (c) => c.toUpperCase());
}

/** Each project has a place of its own on the canvas. In it stand its name, with a home for the ships of whoever leads it, its queue under
 * that, and at the right free room for its other cards. All places are equally large, so that none pushes another when it gets more work.
 * `aside` is free at the left of each card, for its ship; `name` is from the top of the place to the first card, `title` the same on a small screen. */
export const QUEUE = { w: 530, aside: 62, gap: 10, name: 280, title: 76 };
export const PLACE = { w: 2 * QUEUE.w + 3 * QUEUE.aside, h: 1200, gap: 90, beside: 3 };
const PITCH = QUEUE.w + QUEUE.aside;
/** `x`, `y`: where its name and its first card begin at the left, and its top. `hue`: the colour of its light. */
export type Place = { name: string; x: number; y: number; hue: number };
/** Where the places begin, and which there are. */
export type Places = { x: number; y: number; projects?: Place[] };
export const areaOf = ({ x, y }: { x: number; y: number }): Box => ({ x: x - QUEUE.aside, y, w: PLACE.w, h: PLACE.h });
/** Where the free room of a place begins, and what stays free of cards for its name and its ships. */
export const roomIn = ({ x, y }: { x: number; y: number }): Box => ({ x: x + PITCH, y: y + QUEUE.name, w: QUEUE.w, h: 400 });
export const headOf = (place: { x: number; y: number }): Box => ({ ...areaOf(place), h: QUEUE.name - QUEUE.aside });
const covers = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The places for these projects. Who has one keeps it; a new one takes the first free one, row by row; one without cards leaves. */
export function placesFor({ x, y, projects = [] }: Places, names: string[], others: Box[] = []): Place[] {
  const all = projects.filter((p) => names.some((n) => same(n, p.name)));
  const hue = () => { let n = 0; while (all.some((p) => p.hue === (n * 137) % 360)) n++; return (n * 137) % 360; }; // each far from the ones before it
  for (const name of names) for (let n = 0; !all.some((p) => same(p.name, name)); n++) {
    const next = { name, x: x + (n % PLACE.beside) * (PLACE.w + PLACE.gap), y: y + Math.floor(n / PLACE.beside) * (PLACE.h + PLACE.gap), hue: hue() };
    if (![...all.map(areaOf), ...others].some((b) => covers(areaOf(next), b))) all.push(next);
  }
  return all;
}

export type Form = "whole" | "short" | "line";
/** Whole is only the first card of a project, and only when the person has something to do on it, or nothing else is there. */
export const formOf = (n: number, whole: boolean): Form => (n === 0 && whole ? "whole" : n < 3 ? "short" : "line");
type Standing = { id: string; h: number; project?: string };

/** Where each card and each name stands. What is already there (`others`) stays: a queue goes around it, and goes on in the free room when its place ends. */
export function stack(cards: Standing[], { projects = [] }: Places, others: Box[] = []) {
  const free = (x: number, y: number, h: number) => {
    for (let hit; (hit = others.find((b) => covers({ x, y, w: QUEUE.w, h }, b))); ) y = hit.y + hit.h + QUEUE.gap;
    return y;
  };
  const spots = new Map<string, { x: number; y: number; n: number }>();
  const names = projects.map((p) => {
    const own = cards.filter((c) => same(c.project, p.name)), y = free(p.x, p.y, QUEUE.name), start = y + QUEUE.name, bottom = p.y + PLACE.h;
    let x = p.x, next = start;
    own.forEach(({ id, h }, n) => {
      let top = free(x, next, h);
      if (n && x === p.x && top + h > bottom && free(x + PITCH, start, h) + h <= bottom) top = free((x += PITCH), start, h);
      spots.set(id, { x, y: top, n });
      next = top + h + QUEUE.gap;
    });
    return { ...p, y };
  });
  return { spots, names };
}

/** On a small screen all stand in one column: each project under its name, the one with the card that is in front of all first,
 * then what is in no queue (`loose`), in the order it has on the canvas. `end`: between the two. */
export function column(cards: Standing[], { x, y, projects = [] }: Places, loose: (Box & { id: string })[] = []) {
  const spots = new Map<string, { x: number; y: number; n: number }>(), alone = new Map<string, { x: number; y: number }>();
  const first = (p: Place) => cards.findIndex((c) => same(c.project, p.name));
  const here = projects.filter((p) => first(p) >= 0).sort((a, b) => first(a) - first(b));
  let next = y;
  const names = here.map((p, i) => {
    if (i) next += QUEUE.gap;
    const top = next;
    next += QUEUE.title;
    cards.filter((c) => same(c.project, p.name)).forEach(({ id, h }, n) => { spots.set(id, { x, y: next, n }); next += h + QUEUE.gap; });
    return { ...p, x, y: top };
  });
  const end = { x, y: next };
  if (cards.length) next += 60;
  for (const c of [...loose].sort((a, b) => a.y - b.y || a.x - b.x)) { alone.set(c.id, { x, y: next }); next += c.h + QUEUE.gap; }
  return { spots, names, loose: alone, end };
}

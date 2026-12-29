/**
 * Whether what was read still counts as true (docs/RIVER.md). The bridge and the page ask the same function, each with its own clocks,
 * so a value stops counting by itself wherever it is shown, also when nobody can say so any more.
 */
import { timeOf } from "./when";

/** A name: who reads it, and after the first "/" what of it. As long as the address of a web page may be. */
export const NAME = /^[a-z][a-z0-9-]{0,40}(?:\/[^\n{}]{0,4000})?$/;

/** The two clocks of one computer: of the day, and one that only runs forward and stands still while the computer sleeps. */
export type Clock = { wall: number; mono: number };
/** `lease`: ms from `from` on for which it counts; null: for good. `at`: when it was read, on this computer's clock of the day. */
export type Reading = { value?: unknown; at?: number; why?: string; from: Clock; lease: number | null; less?: boolean };
/** What a card gets. `value` only while it counts; else `why`, and `at` is when it was last known. */
export type Seen = { known: boolean; value?: unknown; at?: number; why?: string; less?: boolean }; // less: sums of money were taken out for who reads it

const SLIP = 5000; // so far the two clocks may be apart: a clock of the day is set right in small steps
export const LOOKING = "Being read", PRIVATE = "That is private", NOT_SHOWN = "(private)", NOBODY = "Nothing here reads";
export const clock = (): Clock => ({ wall: Date.now(), mono: performance.now() });
/** The computer slept, or somebody moved its clock: nobody can say how long ago anything was. */
export const slipped = (a: Clock, b: Clock) => Math.abs(b.wall - a.wall - (b.mono - a.mono)) > SLIP;

export function seen(r: Reading | null | undefined, now: Clock): Seen {
  if (!r) return { known: false, why: LOOKING };
  if (r.why !== undefined) return { known: false, why: r.why, at: r.at };
  const old = slipped(r.from, now) || (r.lease !== null && now.mono - r.from.mono >= r.lease);
  return old ? { known: false, why: "It was not read again", at: r.at } : { known: true, value: r.value, at: r.at, ...(r.less && { less: true }) };
}

const partOf = (value: unknown, part?: string) => (part ? part.split(".").reduce<unknown>((o, k) => (o && typeof o === "object" && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined), value) : value);
/** What a value says in a sentence, or one part of it (`| part`). A spring says it itself in `words`. */
export function wordsOf(value: unknown, part?: string): string {
  const v = partOf(value, part);
  if (v === undefined || v === null) return "nothing";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (Array.isArray(v)) return v.map((x) => wordsOf(x)).join(", ");
  if (typeof v === "object") return "words" in v ? wordsOf((v as { words: unknown }).words) : Object.entries(v).map(([k, x]) => `${k} ${wordsOf(x)}`).join(", ");
  return String(v);
}
/** The same of what somebody sees: where a sum of money was taken out for them it says so, and never "nothing". */
export function spoken({ value, less }: Seen, part?: string): string {
  const v = less ? partOf(value, part) : null;
  return v === undefined || (v && typeof v === "object" && !("words" in v)) ? NOT_SHOWN : wordsOf(value, part);
}
/** A word in braces that no name begins with is only that: `{name}` in a sentence about names. */
export const isPlain = (name: string, s: Seen) => !name.includes("/") && Boolean(s.why?.startsWith(NOBODY));
export const unknownWords = ({ at, why }: Seen, now?: number) => (why === LOOKING ? "being read" : `not known${at ? ` since ${timeOf(at, now).replace(/^(at|on) /, "")}` : ""}`);

/** `{name}` or `{name | part}` in words an agent wrote. A name has no spaces around it, so other braces stay what they are. */
const LIVE = /\{([a-z][a-z0-9-]*(?:\/[^{}|\n]{0,4000}?)?)(?: \| ([\w.-]{1,80}))?\}/g;
/** So many live names one text may have; further ones stay the words they are. Each costs a question somewhere. */
export const MOST_NAMES = 20;
export type Piece = string | { name: string; part?: string };
export function piecesOf(text: string): Piece[] {
  const out: Piece[] = [];
  const names = new Set<string>();
  let at = 0;
  for (const m of text.matchAll(LIVE)) {
    if (/\s$/.test(m[1]!) || (names.size >= MOST_NAMES && !names.has(m[1]!))) continue;
    names.add(m[1]!);
    if (m.index > at) out.push(text.slice(at, m.index));
    out.push({ name: m[1]!, ...(m[2] && { part: m[2] }) });
    at = m.index + m[0].length;
  }
  if (at < text.length) out.push(text.slice(at));
  return out;
}
export const namesIn = (text: unknown) => (typeof text === "string" && text.includes("{") ? piecesOf(text).flatMap((p) => (typeof p === "string" ? [] : [p.name])) : []);
/** The same words with the values of now in them (null: nobody reads that, so it stays as it is; a text: that stands there), for where nothing changes any more: a message, a line for the copilot. */
export const filled = (text: string, look: (name: string, part?: string) => Seen | string | null, now?: number) => piecesOf(text).map((p) => {
  if (typeof p === "string") return p;
  const s = look(p.name, p.part);
  return typeof s === "string" ? s : !s ? `{${p.name}${p.part ? ` | ${p.part}` : ""}}` : s.known ? spoken(s, p.part) : unknownWords(s, now);
}).join("");

/** Whether what a card waits for is so. A value that went further on the same way has been there, too (`also`). */
export function isNow(value: unknown, is: unknown): boolean {
  const { state, also } = (value && typeof value === "object" ? value : {}) as { state?: unknown; also?: unknown };
  const plain = typeof value !== "object" && value !== undefined && String(value) === String(is); // on a card `is` is a text
  return plain || state === is || (Array.isArray(also) && also.includes(is));
}

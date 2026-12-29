/**
 * How a piece of work really stands, as Void reads it (plugins/facts), in the words of its card. What somebody typed there gives way to it:
 * a card never says that somebody works on it, or that it waits, when that is not so.
 */
import { isDone, waitsForYou } from "./queue";
import { timeOf } from "./when";

type Timed = { since?: string; when?: string };
/** `state` is "unknown" when nobody can say. `at`: when Void read it, or tried to. */
export type Fact = Timed & { label: string; state: string; words: string; tone?: string; at?: string };
/** Typed words that are older than what they speak of (plugins/facts): `says` is what they repeat and is no longer so. */
type Typed = { field: string; label: string; at: string; says?: string };
/** `cut`: since when this page has had no line to Void, in ms. Then nobody knows how anything stands that was so a moment ago. */
export type Real = { cut?: number | null; typed?: Typed[]; facts?: Fact[]; waits?: Fact & { until: string; met: boolean }; idle?: Timed & { word: string; why: string } };

/** What goes for this card now: nobody waits any more for a card that is done or asks its person something. */
export function realOf(data: Record<string, unknown>, live: unknown): Real {
  const { facts, waits, idle, typed, cut } = (live ?? {}) as Real, open = !isDone(data) && !waitsForYou(data);
  if (cut && open && ["now", "waiting"].includes(String(data.state))) return { facts, typed, cut };
  return { facts, ...(typed && { typed }), waits: open && data.state === "waiting" ? waits : undefined, idle: open && data.state === "now" ? idle : undefined };
}
/** The card's data as they are: `is` says how it stands, and its state is no longer "now" or "waiting" when that is over. */
export function asItIs(data: Record<string, unknown>, live: unknown): Record<string, unknown> {
  const { waits, idle, cut } = realOf(data, live);
  if (cut) return { ...data, is: "Not known" };
  return idle ? { ...data, state: "idle", is: idle.word } : waits ? { ...data, ...(waits.met && { state: "free" }), is: waits.met ? "Can go on" : "Waiting" } : data;
}

/** "Offline since yesterday at 14:20", "Merged into the project on Tuesday at 14:20". */
function timed(words: string, { since, when }: Timed, now?: number) {
  return since ? `${words} since ${timeOf(Date.parse(since), now).replace(/^(at|on) /, "")}` : when ? `${words} ${timeOf(Date.parse(when), now)}` : words;
}
export const saidOf = (fact: Fact, now?: number) => timed(fact.words, fact, now);
/** When it was read, so that nobody takes it for older or newer than it is. */
export const readAt = ({ at, state }: Fact, now?: number) => (at ? `${state === "unknown" ? "last known" : "read"} ${timeOf(Date.parse(at), now)}` : "");
export const idleLine = (idle: NonNullable<Real["idle"]>, now?: number) => timed(idle.why, idle, now);
export const cutLine = (cut: number, now?: number) => `This page has had no line to Void since ${timeOf(cut, now).replace(/^(at|on) /, "")}`;
export const typedLine = ({ field, label, at, says }: Typed, now?: number) => (says ? `“${says}” in the ${field} is no longer so. Look at ${label}` : `The ${field} was written ${timeOf(Date.parse(at), now)}. ${label} changed since`);
export function waitsLine(waits: NonNullable<Real["waits"]>, now?: number) {
  const { label, until, met, state } = waits, is = saidOf(waits, now);
  return met ? `${label} ${until}, so this can go on` : `Waits until ${label.replace(/^(The|A|An|Your)(?= )/, (w) => w.toLowerCase())} ${until}. ${state === "unknown" ? is : `Now: ${is.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`}`;
}
/** All of them in one line, for a card that stands behind others. */
export const inLine = (facts: Fact[] = [], now?: number) => facts.map((f) => `${f.label}: ${saidOf(f, now)}`).join(" · ");

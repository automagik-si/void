/**
 * What a card names, `{ name, label?, part? }`, and how it is said once it was read (docs/RIVER.md). The bridge and the page say it alike.
 * Cards from before the river name a kind and its parts instead: `named` gives them a name, so they go on without being written anew.
 */
import { isNow, LOOKING, NAME, spoken, type Seen } from "./lease";
import type { Fact } from "./facts";

export type Naming = { name: string; label?: string; part?: string };
const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
/** In a name no brace and no line break may stand: braces are said as in an address, and a page's words are compared without line breaks (bridge/page.mjs). */
const braces = (v: string) => v.replace(/[{}]/g, (c) => (c === "{" ? "%7B" : "%7D"));
const quoted = (how: string, v: unknown) => (typeof v === "string" ? ` ${how} "${braces(v.replace(/%(?=7B|7D|25)/g, "%25")).replace(/\s+/g, " ").replace(/"/g, "”")}"` : "");

export function named(given: unknown): Naming | null {
  if (!given || typeof given !== "object") return null;
  const f = given as Record<string, unknown>, label = text(f.label), part = text(f.part), as = (name: string, or?: string): Naming => ({ name, ...((label ?? or) && { label: label ?? or }), ...(part && { part }) });
  if (text(f.name) && f.kind === undefined) return as(text(f.name)!);
  const project = text(f.repo)?.split("/")[1];
  switch (f.kind) {
    case "change": return as(`github/${f.repo}/pull/${f.number}`, `Change ${f.number ?? ""} in ${project ?? "GitHub"}`);
    case "release": return as(`github/${f.repo}/release${f.version === undefined ? "" : `/${f.version}`}`, project);
    case "page": return as(`page/${braces(String(f.url).trim()).replace(/[\t\r\n]/g, "").replace(/ /g, "%20")}${quoted("has", f.has)}${quoted("lacks", f.lacks)}`, URL.parse(String(f.url))?.hostname);
    case "computer": case "terminal": return as(`${f.kind}/${f.name}`, f.kind === "computer" ? text(f.name) : undefined);
    case "task": return as(`card/${f.id}`);
    default: return null;
  }
}

const GETS: Record<string, string[]> = { change: ["ready", "merged", "closed"], release: ["released"], page: ["answers"], computer: ["online", "offline"], terminal: ["working", "resting", "closed"], task: ["done"] };
/** What is wrong with what somebody wants to put on a card, in words for them; null: nothing. `waits`: it is the one thing the card waits for. */
export function wrongFact(given: unknown, waits = false): string | null {
  const f = named(given), g = given as { kind?: string; is?: unknown };
  if (!f || !NAME.test(f.name) || /\bundefined\b/.test(f.name)) return "each thing has a name, as github/ada/harbour/pull/12. void_view op river lists what there is.";
  if (waits && (typeof g.is !== "string" || !g.is)) return "waits_for needs is: what its value or its state has to be.";
  return waits && g.kind && !GETS[g.kind]!.includes(g.is as string) ? `is can be ${GETS[g.kind]!.join(", ")} there.` : null;
}

const time = (v: unknown) => (v && Number.isFinite(new Date(v as string).getTime()) ? new Date(v as string).toISOString() : undefined);
const minute = (at?: number) => (at === undefined ? undefined : new Date(Math.floor(at / 60_000) * 60_000).toISOString());
/** One of them as it is now. `state` is "unknown" when nobody can say, and then no old value is said. */
export function factFrom(f: Naming | null, s: Seen): Fact {
  if (!f) return { label: "Something", state: "unknown", words: "Not known: the card does not say what it is" };
  const v = (s.value && typeof s.value === "object" ? s.value : {}) as Record<string, unknown>;
  const label = f.label ?? text(v.title) ?? f.name.replace(/^[a-z-]+\//, ""), at = minute(s.at);
  if (!s.known) return { label, state: "unknown", words: s.why === LOOKING ? "Being looked up" : `Not known: ${(s.why ?? "").replace(/^(?!Void)[A-Z](?=[a-z]*\b)/, (c) => c.toLowerCase())}`, ...(at && { at }) };
  const since = time(v.since), when = time(v.when), tone = text(v.tone);
  return { label, state: f.part ? spoken(s, f.part) : text(v.state) ?? spoken(s), words: spoken(s, f.part), ...(tone && !f.part && { tone }), ...(since && !f.part && { since }), ...(when && !f.part && { when }), ...(at && { at }) };
}

const UNTIL: Record<string, string> = { answers: "is as it should be", working: "is at work", resting: "is no longer at work" };
/** The one thing it waits for: `until`, how a person says that it is so, and whether it is so now. Nothing is ever met while nobody knows. */
export function waitsFrom(given: Record<string, unknown>, s: Seen) {
  const f = named(given), is = given.is, fact = factFrom(f, s);
  if (!f || is === undefined || is === "") return { ...fact, until: "is ready", met: false, state: "unknown", words: "Not known: the card does not say what has to happen" };
  const plainPage = given.kind === "page" && given.has === undefined && given.lacks === undefined;
  const until = text(given.until) ?? (given.kind === "release" && text(given.version) ? `${text(given.version)!.replace(/^v(?=\d)/i, "")} is released` : plainPage ? "answers" : UNTIL[String(is)] ?? `is ${is}`);
  return { ...fact, until, met: s.known && (f.part ? fact.words === String(is) : isNow(s.value, is)) };
}

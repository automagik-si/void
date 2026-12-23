/**
 * The small dashboard on an agent's card, for a person who looks for one second: what it does now, in its own words, then
 * always the same three figures in the same places, then the figures the agent gave itself. What is not known says so.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import css from "./dash.css" with { type: "text" };

type Estimate = { low_ms: number | null; high_ms: number | null; words: string; why?: string };
export type DashAgent = {
  state?: string; started_at?: string | null; ended_at?: string | null; last_at?: string | null;
  now?: string | null; now_at?: string | null;
  estimate?: Estimate | null; cost_usd?: number | null;
  terminal?: boolean; // it ends its turn, not its work
  numbers?: { value: string; label: string }[] | null;
};

const MINUTE = 60_000, OLD = 5 * MINUTE; // words older than this say their age
const ENDED: Record<string, string> = { done: "Finished", stopped: "Stopped", failed: "Failed" };

// ---- One clock for all cards ----
let time = Date.now(), beat: ReturnType<typeof setInterval> | undefined;
const cards = new Set<() => void>();
function follow(tell: () => void) {
  cards.add(tell);
  time = Date.now();
  beat ??= setInterval(() => { time = Date.now(); cards.forEach((f) => f()); }, 10_000);
  return () => {
    cards.delete(tell);
    if (!cards.size) { clearInterval(beat); beat = undefined; }
  };
}
const rest = () => () => {};
const useTime = (runs: boolean) => useSyncExternalStore(runs ? follow : rest, () => time);

// ---- Words for figures ----
const at = (when?: string | null) => { const ms = Date.parse(when ?? ""); return Number.isFinite(ms) ? ms : null; };
const hours = (ms: number) => `${Math.round(ms / 6 / MINUTE) / 10}`;
function lasted(ms: number) {
  const min = Math.floor(ms / MINUTE), h = Math.floor(min / 60);
  if (min < 1) return "< 1 min";
  return h < 1 ? `${min} min` : h < 10 && min % 60 ? `${h} h ${min % 60} min` : `${h} h`;
}
/** From the soonest to the latest end, as short as it can be said. */
function range(low: number, high: number) {
  const one = (ms: number) => (ms < 60 * MINUTE ? [`${Math.round(ms / MINUTE)}`, "min"] : [hours(ms), "h"]) as [string, string];
  const [a, aUnit] = one(low), [b, bUnit] = one(high);
  if (low < MINUTE) return `up to ${b} ${bUnit}`;
  return a === b && aUnit === bUnit ? `${a} ${aUnit}` : aUnit === bUnit ? `${a} – ${b} ${bUnit}` : `${a} ${aUnit} – ${b} ${bUnit}`;
}
const money = (usd: number) => (usd > 0 && usd < 0.01 ? "< $0.01" : usd < 100 ? `$${usd.toFixed(2)}` : `$${Math.round(usd).toLocaleString("en")}`);
function moment(ms: number) {
  const day = new Date(ms);
  return day.toDateString() === new Date(Date.now()).toDateString() ? day.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" }) : day.toLocaleDateString([], { day: "numeric", month: "short" });
}
/** The part of a whole that a figure itself names, "12 of 40" or "30%", or null. */
function shareOf(value: string) {
  const number = (s: string) => Number(s.replace(/,(?=\d{3}\b)/g, ""));
  const [, a, b] = /^\s*(\d[\d.,]*)\s*(?:of|\/)\s*(\d[\d.,]*)(?!\S)/i.exec(value) ?? [], percent = /^\s*(\d[\d.]*)\s?%/.exec(value)?.[1];
  const share = percent ? number(percent) / 100 : a && b ? number(a) / number(b) : NaN;
  return share >= 0 && share <= 1 ? share : null;
}

// ---- What moves, and only when it changed ----
/** Goes up by one each time the value is another one: 0 is how it was found. */
function useTurns(value: unknown) {
  const [seen, see] = useState({ value, turns: 0 });
  if (seen.value !== value) see({ value, turns: seen.turns + 1 });
  return seen.turns;
}
/** Counts from the old figure to the new one. */
function useCount(value: number | null) {
  const [shown, show] = useState(value), last = useRef(value);
  useEffect(() => {
    const from = last.current;
    if (value === null || from === null || matchMedia("(prefers-reduced-motion: reduce)").matches) { show(last.current = value); return; }
    if (from === value) return;
    let next = 0, began: number | undefined;
    const step = (t: number) => {
      const part = Math.min(1, (t - (began ??= t)) / 900);
      show(last.current = part < 1 ? from + (value - from) * (1 - (1 - part) ** 3) : value);
      if (part < 1) next = requestAnimationFrame(step);
    };
    next = requestAnimationFrame(step);
    return () => cancelAnimationFrame(next);
  }, [value]);
  return value === null ? null : shown ?? value;
}

/** The numbers in it are large, what stands between them is small. */
function Figure({ text }: { text: string }) {
  return <>{text.split(/([<$]?\s?\d(?:[\d.,:]*\d)?%?)/).map((part, i) => (i % 2 ? <b key={i}>{part}</b> : part))}</>;
}
function Tile({ label, figure, words, still, hint, children }: { label: string; figure?: string | null; words?: string; still?: boolean; hint?: string; children?: ReactNode }) {
  const turns = useTurns(still ? null : figure);
  return (
    <div className="da-tile" title={hint}>
      <dt>{label}</dt>
      <dd key={turns} className={figure ? "da-figure" : "da-words"} data-new={turns ? "" : undefined}>{figure ? <Figure text={figure} /> : words ?? "Not known"}</dd>
      {children}
    </div>
  );
}

/** From the start to the latest end: what is behind it, where it is now, and between when and when it will end. */
function Ahead({ gone, low, high }: { gone: number; low: number; high: number }) {
  const all = gone + high || 1;
  return <div className="da-line" aria-hidden="true" style={{ "--now": gone / all, "--from": (gone + low) / all } as CSSProperties}><i className="da-gone" /><i className="da-band" /><i className="da-here" /></div>;
}

export function Dash({ agent }: { agent: DashAgent }) {
  const { state = "", now, estimate } = agent, started = at(agent.started_at), ended = at(agent.ended_at);
  const over = Boolean(ended) || state in ENDED, time = useTime(!over), quiet = !over && state === "quiet";
  const ending = agent.terminal && state === "done" ? "Resting" : ENDED[state] ?? "Finished";
  const gone = started === null || (over && ended === null) ? null : Math.max(0, (over ? ended! : time) - started);
  const cost = useCount(Number.isFinite(agent.cost_usd) ? agent.cost_usd! : null);
  const since = (when: number | null) => (when === null ? 0 : time - when), heard = since(at(agent.last_at)), age = since(at(agent.now_at));
  const said = now?.trim() || (over ? ending : gone !== null && gone < 2 * MINUTE ? "Just started" : "Nothing said yet"), turns = useTurns(now);
  const about = over ? (now ? "Its last words" : "Now") : quiet ? (heard >= MINUTE ? `Quiet for ${lasted(heard)}` : "Quiet") : now && age >= OLD ? `Said ${lasted(age)} ago` : "Now";
  const low = estimate?.low_ms, high = estimate?.high_ms, known = typeof low === "number" && typeof high === "number" && high > 0;
  const own = (Array.isArray(agent.numbers) ? agent.numbers : []).filter((n) => n?.value && n.label).slice(0, 3);
  return (
    <div className="da" data-state={over ? (state === "done" || !(state in ENDED) ? "done" : "stopped") : quiet ? "quiet" : "working"}>
      <style href="void-dash" precedence="default">{css}</style>
      <div className="da-now">
        <small>{about}</small>
        <p key={turns} data-new={turns && now ? "" : undefined} title={said}>{said}</p>
      </div>
      <dl>
        <Tile label={over ? "Time taken" : "Time so far"} figure={gone === null ? null : lasted(gone)} />
        {over ? <Tile label={`${ending} ${ending === "Resting" ? "since" : "at"}`} figure={ended === null ? null : moment(ended)} />
          : <Tile label="Time left" figure={known ? range(low, high) : null} words={estimate?.words} hint={estimate ? [estimate.words, estimate.why].filter(Boolean).join(". ") : undefined}>
            {known && gone !== null && <Ahead gone={gone} low={low} high={high} />}
          </Tile>}
        <Tile label={over ? "Cost in all" : "Cost so far"} figure={cost === null ? null : money(cost)} still />
      </dl>
      {own.length > 0 && <div className="da-own"><h3>Its own count</h3><dl>
        {own.map(({ value, label }) => {
          const share = shareOf(value);
          return <Tile key={label} label={label} figure={value}>{share !== null && <div className="da-line" aria-hidden="true" style={{ "--now": share } as CSSProperties}><i className="da-share" /></div>}</Tile>;
        })}
      </dl></div>}
    </div>
  );
}

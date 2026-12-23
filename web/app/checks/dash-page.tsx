/** The page of dash.mjs: the small dashboard with a made-up agent that lives for a minute, and all its states. */
import { timers } from "./dash-time";
import { useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Dash, type DashAgent } from "../src/dash";

const MIN = 60_000, ago = (min: number) => new Date(Date.now() - min * MIN).toISOString();
const DAY = ["#ffffff", "#fdf4e3", "#e6f6ee", "#e8f0fd", "#fbe9ee", "#f0eafa"], NIGHT = ["#1d1a2b", "#2b2620", "#1b2b28", "#1c2538", "#2f1f2a", "#282040"];
const night = new URLSearchParams(location.search).get("theme") === "night", tints = night ? NIGHT : DAY;

function Card({ wide = 520, tint = 0, title, word, children }: { wide?: number; tint?: number; title: string; word: string; children: ReactNode }) {
  return <article style={{ width: wide, background: tints[tint % tints.length] }}><p>{word}</p><h2>{title}</h2>{children}</article>;
}

const left = (low: number | null, high: number | null, words: string, why: string) => ({ low_ms: low === null ? null : low * MIN, high_ms: high === null ? null : high * MIN, words, why });
const EARLY = left(null, null, "Too early to say", "Only 5 finished agents on record.");
/** [minute, what is new]. */
const STORY: [number, DashAgent][] = [
  [0, { state: "working", now: null, estimate: EARLY, cost_usd: null }],
  [2, { cost_usd: 0.18 }],
  [4, { now: "Reading all forty pages before I change anything.", cost_usd: 0.62, estimate: left(30, 90, "30 min to 1.5 h more", "From 31 earlier agents still at work after 4 min of work.") }],
  [9, { numbers: [{ value: "6 of 40", label: "pages read" }], cost_usd: 1.4 }],
  [14, { numbers: [{ value: "21 of 40", label: "pages read" }, { value: "3", label: "mistakes found" }], cost_usd: 2.31, estimate: left(20, 60, "20 to 60 min more", "From 27 earlier agents still at work after 14 min of work.") }],
  [19, { now: "Three pages say different prices. I am finding out which one is right.", numbers: [{ value: "33 of 40", label: "pages read" }, { value: "5", label: "mistakes found" }], cost_usd: 3.05 }],
  [25, { numbers: [{ value: "40 of 40", label: "pages read" }, { value: "7", label: "mistakes found" }], cost_usd: 3.9, estimate: left(15, 45, "15 to 45 min more", "From 22 earlier agents still at work after 25 min of work.") }],
  [31, { state: "quiet" }],
  [38, { state: "working", now: "The prices agree now. Writing the new pages.", numbers: [{ value: "2 of 7", label: "mistakes put right" }], cost_usd: 5.12, estimate: left(5, 20, "5 to 20 min more", "From 14 earlier agents still at work after 38 min of work.") }],
  [44, { numbers: [{ value: "6 of 7", label: "mistakes put right" }], cost_usd: 6.02, estimate: left(0, 10, "Up to 10 min more", "From 11 earlier agents still at work after 44 min of work.") }],
  [48, { now: "Looking at every page once more, on a phone as well.", numbers: [{ value: "7 of 7", label: "mistakes put right" }], cost_usd: 6.47 }],
  [53, { state: "done", now: "All seven mistakes are put right, and the prices agree on every page.", cost_usd: 6.84, estimate: null }],
];
const LAST = 60;
function useStory() {
  const [{ began, minute }, set] = useState({ began: Date.now(), minute: 0 });
  useEffect(() => { const t = setInterval(() => set((s) => { const minute = (Date.now() - s.began) / MIN; return minute > LAST ? { began: Date.now(), minute: 0 } : { ...s, minute }; }), 30_000); return () => clearInterval(t); }, []);
  const iso = (min: number) => new Date(began + min * MIN).toISOString();
  const agent: DashAgent = { started_at: iso(0), last_at: iso(0) };
  for (const [from, news] of STORY) if (from <= minute) {
    if (news.now) agent.now_at = iso(from);
    if (news.state === "done") agent.ended_at = iso(from);
    if (news.state !== "quiet") agent.last_at = iso(from);
    Object.assign(agent, news);
  }
  return { agent, key: began };
}
const WORD: Record<string, string> = { working: "Working", quiet: "Quiet for a while", done: "Finished", stopped: "Stopped", failed: "Stopped" };

const states = (): [string, DashAgent][] => [
  ["A new welcome page", { state: "working", started_at: ago(0.4), last_at: ago(0), now: null, estimate: EARLY, cost_usd: null }],
  ["Prices that agree", { state: "working", started_at: ago(31), last_at: ago(0.2), now: "Comparing the prices on all pages with the list.", now_at: ago(1), estimate: left(15, 90, "15 min to 1.5 h more", "From 23 earlier agents still at work after 31 min of work. Time spent waiting is not counted."), cost_usd: 6.84, numbers: [{ value: "12 of 40", label: "pages read" }, { value: "3", label: "mistakes found" }] }],
  ["Photos for the shop", { state: "quiet", started_at: ago(72), last_at: ago(14), now: "Waiting for the large pictures to be ready.", now_at: ago(16), estimate: left(0, 45, "Up to 45 min more", "From 12 earlier agents."), cost_usd: 12.4 }],
  ["The whole archive, sorted", { state: "working", started_at: ago(252), last_at: ago(0), now: "Sorting the letters of 1998 by the person who wrote them, because the dates on many of them are missing or can not be read any more.", now_at: ago(23), estimate: left(null, null, "Longer than most", "Hardly any earlier agent was still at work after 4.2 h of work."), cost_usd: 124.5, numbers: [{ value: "1,204 of 3,900", label: "letters sorted" }, { value: "85%", label: "sure of the writer" }, { value: "17", label: "to look at together" }] }],
  ["Opening hours on every page", { state: "done", started_at: ago(140), ended_at: ago(112), last_at: ago(112), now: "The opening hours are now the same on all pages.", now_at: ago(112), estimate: null, cost_usd: 4.07, numbers: [{ value: "9 of 9", label: "pages changed" }] }],
  ["A map of the shops", { state: "stopped", started_at: ago(44), ended_at: ago(20), last_at: ago(20), now: "Drawing the streets around each shop.", now_at: ago(24), estimate: null, cost_usd: 2.2 }],
];

function Story() {
  const { agent, key } = useStory();
  return <>
    <h1>One agent, from start to finish in a minute</h1>
    <section>{[520, 360].map((wide, i) => <Card key={wide} wide={wide} tint={i * 2} title="Prices that agree" word={WORD[agent.state!]!}><Dash key={key} agent={agent} /></Card>)}</section>
  </>;
}
function States() {
  const [all] = useState(states);
  return <>
    <h1>Every state</h1>
    <section>{all.map(([title, one], i) => <Card key={title} tint={i} title={title} word={WORD[one.state!]!}><Dash agent={one} /></Card>)}</section>
    <h1>Every state, on a small card</h1>
    <section>{all.map(([title, one], i) => <Card key={title} wide={360} tint={i} title={title} word={WORD[one.state!]!}><Dash agent={one} /></Card>)}</section>
  </>;
}

document.documentElement.dataset.theme = night ? "night" : "day";
const root = createRoot(document.getElementById("all")!);
if (new URLSearchParams(location.search).has("bare")) Object.assign(window, { timers, put: (agents: DashAgent[], wide = 520) => flushSync(() => root.render(<section>{agents.map((a, i) => <Card key={i} wide={wide} title="A card" word="">{<Dash agent={a} />}</Card>)}</section>)) });
else root.render(new URLSearchParams(location.search).has("states") ? <States /> : <Story />);

/**
 * Charts of what Void remembers: how much gets done, how long it takes, what it costs. A chart is a thing of kind `chart`
 * whose data says what it shows (plugin.mjs lists the words); the thing `charts` stands them together under one switch.
 * A chart with a card of its own draws itself the same way. A person who does not code reads this: plain words, few marks.
 *
 * A field that grows, such as a cost, is read from its changes, and each change counts where it happened. Of a job from
 * before Void kept these only its start and its end are known: it is spread evenly between them, and the chart says so.
 * All forms share these numbers, so they always agree.
 */
import { useThing, act, useHistory } from "void";
import { useEffect, useRef, useState } from "react";

type Chart = {
  id: string; title: string; as: "number" | "columns" | "dots" | "times" | "parts"; kind: string; field: string; add: "sum" | "count" | "middle"; unit: string;
  where?: Record<string, unknown>; by?: string; name: string; from: string; to: string; note?: string; order?: number; wide?: boolean;
};
type Who = { field?: string; names?: Record<string, string> };
type Item = { id: string; name: string; tone: number; data: any; start: number; end: number; over: boolean; gains: { a: number; b: number; v: number; rough: boolean }[]; unknown: boolean };
type Mark = { key: string; x0: number; x1: number; y0: number; y1: number; tone?: number; tall?: boolean; says: [string, string, string?] };
type Span = { days: number; since: number; until: number; now: number; step: number; begin: number; parts: { a: number; b: number }[] };

// ---- Words and numbers ----
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, SPANS: [number, string][] = [[1, "24 hours"], [7, "7 days"], [30, "30 days"]];
const at = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" ? Date.parse(v) : NaN);
/** `cost_usd`, or `numbers.Pages read`: what stands after the first dot is one label. */
const read = (data: any, field = "") => { const [a, ...rest] = field.split("."); return rest.length ? data?.[a!]?.[rest.join(".")] : data?.[a!]; };
const amount = (v: unknown) => (typeof v === "number" ? v : typeof v === "string" ? Number(v.replace(/[^\d.-]/g, "")) : NaN);
const date = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString("en-GB", o);
const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const midnight = (t: number, days = 0) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + days); return d.getTime(); };
const dayName = (t: number, now: number) => (t >= midnight(now) ? "Today" : t >= midnight(now, -1) ? "Yesterday" : date(t, { weekday: "short", day: "numeric", month: "short" }));
const plenty = (n: number, digits = 0) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
/** An amount in pieces, number and unit by turns, so that a large figure can set its units small. */
function pieces(v: number, unit: string): [string, string][] {
  if (unit === "money") return [[`$${plenty(v, v < 100 && v > 0 ? 2 : 0)}`, ""]];
  if (unit !== "time") return [[plenty(v, v % 1 && v < 10 ? 1 : 0), unit]];
  const m = Math.round(v / MIN), h = Math.floor(m / 60);
  return v > 0 && m < 1 ? [["<1", "min"]] : !h ? [[`${m}`, "min"]] : h >= 10 || !(m % 60) ? [[plenty(Math.round(m / 60)), "h"]] : [[`${h}`, "h"], [`${m % 60}`, "min"]];
}
const say = (v: number, unit: string) => pieces(v, unit).map((p) => p.filter(Boolean).join(" ")).join(" ");
const short = (text: string, most: number) => (text.length <= most ? text : `${text.slice(0, Math.max(1, most - 1)).trimEnd()}…`);
const middle = (all: number[]) => { const s = [...all].sort((a, b) => a - b), i = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[i]! : (s[i - 1]! + s[i]!) / 2; };
/** A round number a little above the largest, and the step of the lines below it. */
function scale(most: number, unit: string) {
  const one = unit === "time" ? MIN : 1, steps = unit === "time" ? [1, 2, 5, 10, 15, 30, 60, 120, 240, 480, 720, 1440, 2880] : [1, 2, 5].flatMap((n) => [0.01, 0.1, 1, 10, 100, 1000, 10_000, 100_000, 1e6].map((t) => n * t)).sort((a, b) => a - b);
  const step = (steps.find((s) => s * one * 3 >= most && (unit === "money" || unit === "time" || s >= 1)) ?? most / 3 / one) * one;
  return { top: Math.max(most * 1.02, step), step };
}

// ---- From what Void remembers to what a chart shows ----
function spanOf(days: number, now: number): Omit<Span, "begin"> {
  const hours = days === 1, until = hours ? new Date(now).setMinutes(60, 0, 0) : midnight(now, 1), since = hours ? until - DAY : midnight(now, 1 - days);
  const parts = hours ? Array.from({ length: 24 }, (_, i) => ({ a: since + i * HOUR, b: since + (i + 1) * HOUR })) : Array.from({ length: days }, (_, i) => ({ a: midnight(now, i + 1 - days), b: midnight(now, i + 2 - days) }));
  return { days, since, until, now, step: hours ? HOUR : DAY, parts };
}

function itemsOf(c: Chart, points: { id: string; at: number; data: any }[], who: Who, s: Span): Item[] {
  const its = new Map<string, typeof points>();
  for (const p of points) if (p.data) its.get(p.id)?.push(p) ?? its.set(p.id, [p]);
  const tones = Object.keys(who.names ?? {}), out: Item[] = [];
  for (const [id, all] of its) {
    all.sort((a, b) => a.at - b.at);
    const data = all.at(-1)!.data;
    if (Object.entries(c.where ?? {}).some(([key, want]) => ![want].flat().includes(read(data, key)))) continue;
    const from = at(read(data, c.from)), to = at(read(data, c.to)), over = !Number.isNaN(to);
    const start = Number.isNaN(from) ? all[0]!.at : from, end = over ? to : s.now;
    const gains: Item["gains"] = [];
    const most = amount(read(data, c.field)); // more than it came to in the end was put right later
    let had = 0, then = start, unknown = false;
    for (const p of all) {
      const v = amount(read(p.data, c.field)), t = Math.max(then, Math.min(p.at, end)); // written down after its end: it was so at its end
      if ((unknown = Number.isNaN(v))) continue;
      // The last point of each step is known, so what changed since an earlier step changed in this one.
      const own = s.since + Math.floor((t - s.since) / s.step) * s.step, rough = !had && then < own;
      if (v < had || v > most) continue; // it counts up: less is its beginning, written down again
      if (v > had) gains.push({ a: rough ? then : Math.max(then, own), b: t, v: v - had, rough });
      had = v; then = t;
    }
    const tone = who.field ? tones.indexOf(String(read(data, who.field))) : 0;
    out.push({ id, name: String(read(data, c.by) ?? read(data, c.name) ?? id), tone: tone < 0 ? 2 : tone, data, start, end, over, gains, unknown: Boolean(c.field) && unknown });
  }
  return out.sort((a, b) => a.start - b.start);
}
/** What a chart counts of one item between two moments. */
function within(c: Chart, i: Item, a: number, b: number) {
  if (c.add === "count") return i.over && i.end >= a && i.end < b ? 1 : 0;
  let sum = 0;
  for (const g of i.gains) sum += g.b <= g.a ? (g.b >= a && g.b < b ? g.v : 0) : g.v * Math.max(0, Math.min(b, g.b) - Math.max(a, g.a)) / (g.b - g.a);
  return sum;
}
const roughly = (all: Item[], a: number, b: number) => all.some((i) => i.gains.some((g) => g.rough && g.b > a && g.a < b));
const finished = (all: Item[], s: Span) => all.filter((i) => i.over && i.end >= s.since && i.end < s.until);
const total = (c: Chart, all: Item[], s: Span) => (c.add === "middle" ? middle(finished(all, s).map((i) => amount(read(i.data, c.field))).filter((v) => v > 0)) : all.reduce((n, i) => n + within(c, i, s.since, s.until), 0));

// ---- The parts of a chart ----
/** The marks under a pointer or the arrow keys, and what they say. Whatever stands in it draws at the same size. */
function Plot({ w, h, marks, label, list, children }: { w: number; h: number; marks: Mark[]; label: string; list: boolean; children?: any }) {
  const [on, setOn] = useState<string | null>(null), m = marks.find((x) => x.key === on);
  const near = (x: number, y: number) => {
    let best: Mark | null = null, least = 30;
    for (const k of marks) { const d = Math.hypot(Math.max(k.x0 - x, 0, x - k.x1), k.tall ? 0 : Math.max(k.y0 - y, 0, y - k.y1)); if (d < least) { least = d; best = k; } }
    setOn(best?.key ?? null);
  };
  const key = (e: any) => {
    const by = ({ ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 } as Record<string, number>)[e.key], i = marks.findIndex((x) => x.key === on);
    if (e.key === "Escape") setOn(null);
    else if (e.key === "Home" || e.key === "End") setOn(marks.at(e.key === "Home" ? 0 : -1)?.key ?? null);
    else if (by && marks.length) setOn(marks[i < 0 ? (by > 0 ? 0 : marks.length - 1) : Math.max(0, Math.min(marks.length - 1, i + by))]!.key);
  };
  if (list) return <div className="list" tabIndex={0} role="group" aria-label={label}><table><tbody>{marks.map((k) => <tr key={k.key}><th scope="row">{k.says[0]}</th><td>{k.says[1]}</td><td>{k.says[2]}</td></tr>)}</tbody></table></div>;
  const x = m ? (Math.max(0, m.x0) + Math.min(w, m.x1)) / 2 : 0, below = m && m.y0 < 84;
  return (
    <div className="plot" style={{ height: h }}>
      <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" className={m ? "asked" : ""}>{typeof children === "function" ? children(m?.key ?? null) : children}</svg>
      <div className="over" tabIndex={0} role="group" aria-label={`${label}. Arrow keys go through it.`} onPointerMove={(e: any) => near(e.offsetX, e.offsetY)} onClick={(e: any) => near(e.offsetX, e.offsetY)} onPointerLeave={() => setOn(null)} onKeyDown={key} onBlur={() => setOn(null)} />
      {m && <p className={`tip ${below ? "below" : ""}`} role="status" style={{ top: below ? m.y1 + 12 : m.y0 - 12, ...(x < 150 ? { left: Math.max(0, x - 24) } : x > w - 150 ? { right: Math.max(0, w - x - 24) } : { left: x, translate: "-50% 0" }) }}><b>{m.says[0]}</b><span>{m.says[1]}</span>{m.says[2] && <small>{m.says[2]}</small>}</p>}
    </div>
  );
}
const BAND = 30, SIDE = 56; // under a plot and beside it, for the words of its axes
function TimeAxis({ s, x, y, w }: { s: Span; x: (t: number) => number; y: number; w: number }) {
  const every = s.days === 1 ? 4 : s.days === 7 ? 1 : w > 700 ? 4 : 7;
  const words = s.parts.map((p, i) => ({ ...p, back: s.parts.length - 1 - i })).filter((p) => (s.days === 1 ? new Date(p.a).getHours() % every === 0 : p.back % every === 0));
  return <g className="axis">{words.map((p) => {
    const mid = s.days === 1 ? x(p.a) : (x(p.a) + x(p.b)) / 2, name = s.days === 1 ? clock(p.a) : s.days === 7 ? (p.back ? date(p.a, { weekday: "short" }) : "Today") : p.back ? date(p.a, { day: "numeric", month: "short" }) : "Today";
    return mid > 14 && mid < w - 4 && <text key={p.a} x={Math.min(mid, w - 22)} y={y + 21} textAnchor="middle">{name}</text>;
  })}</g>;
}
/** Where Void began: before it there is nothing to show, and that is said instead of drawn as quiet days. */
function Began({ s, x, h, w, whole, low }: { s: Span; x: (t: number) => number; h: number; w: number; whole?: boolean; low?: boolean }) {
  if (s.begin < s.parts[1]!.a) return null;
  const at = Math.min(x(whole ? s.parts.findLast((p) => p.a <= s.begin)!.a : s.begin), w), left = at > 170;
  return <g className="began"><line x1={at} x2={at} y1={0} y2={h} /><text x={left ? at - 12 : at + 12} y={low ? h - 12 : 16} textAnchor={left ? "end" : "start"}>Void remembers from here</text></g>;
}
const Lines = ({ top, step, y, w, unit, but = -top }: { top: number; step: number; y: (v: number) => number; w: number; unit: string; but?: number }) => (
  <g className="grid">{Array.from({ length: Math.floor(top / step) }, (_, i) => (i + 1) * step).map((v) => <g key={v}><line x1={0} x2={w} y1={y(v)} y2={y(v)} />{Math.abs(y(v) - y(but)) > 15 && <text x={w + SIDE} y={y(v) + 5} textAnchor="end">{say(v, unit).replace(/\.00$/, "")}</text>}</g>)}</g>
);

type Draw = { c: Chart; all: Item[]; s: Span; w: number; list: boolean };

function Columns({ c, all, s, w: room, list }: Draw) {
  const h = 210, w = room - SIDE, slot = w / s.parts.length, wide = Math.min(24, slot * 0.62), tones = [0, 1, 2];
  const bars = s.parts.map((p) => ({ ...p, by: tones.map((t) => all.filter((i) => i.tone === t).reduce((n, i) => n + within(c, i, p.a, p.b), 0)) })).map((b) => ({ ...b, sum: b.by.reduce((x, y) => x + y, 0) }));
  const most = Math.max(...bars.map((b) => b.sum)), { top, step } = scale(most, c.unit), y = (v: number) => h - (v / top) * (h - 34), x = (t: number) => ((t - s.since) / (s.until - s.since)) * w;
  const when = (b: (typeof bars)[0]) => (s.days === 1 ? `${clock(b.a)} to ${clock(b.b)}` : dayName(b.a, s.now));
  const marks = bars.flatMap((b, i): Mark[] => {
    if (b.b <= s.begin || b.a > s.now) return [];
    const largest = all.map((it) => ({ it, v: within(c, it, b.a, b.b) })).filter((o) => o.v > 0).sort((p, q) => q.v - p.v);
    return [{ key: `${b.a}`, x0: i * slot, x1: (i + 1) * slot, y0: y(b.sum), y1: h, tall: true, says: [`${roughly(all, b.a, b.b) ? "about " : ""}${say(b.sum, c.unit)}`, when(b), largest.length ? `${largest.length === 1 ? "" : "Most: "}${short(largest[0]!.it.name, 60)}` : "Nothing happened"] }];
  });
  return (
    <Plot w={room} h={h + BAND} marks={marks} label={c.title} list={list}>{(on: string | null) => <>
      <Lines {...{ top, step, y, w }} unit={c.unit} />
      <Began s={s} x={x} h={h} w={w} whole />
      <g className="light">{bars.map((b, i) => {
        let from = 0;
        const seen = b.by.map((v, t) => ({ v, t })).filter((o) => o.v > 0);
        return <g key={b.a} className={on && on !== `${b.a}` ? "dim" : ""}>{seen.map(({ v, t }, n) => {
          const y0 = y(from), y1 = y((from += v)), last = n === seen.length - 1, tall = Math.max(last ? 1.5 : 0, y0 - y1 - (last ? 0 : 2)), r = last ? Math.min(4, tall, wide / 2) : 0, x0 = i * slot + (slot - wide) / 2;
          return <path key={t} className={`fill beam t${t}`} d={`M${x0} ${y0}V${y0 - tall + r}q0 ${-r} ${r} ${-r}H${x0 + wide - r}q${r} 0 ${r} ${r}V${y0}Z`} />;
        })}</g>;
      })}</g>
      <line className="base" x1={0} x2={w} y1={h} y2={h} />
      <TimeAxis s={s} x={x} y={h} w={w} />
    </>}</Plot>
  );
}

function Dots({ c, all, s, w: room, list }: Draw) {
  const h = 210, w = room - SIDE, its = finished(all, s).map((i) => ({ i, v: amount(read(i.data, c.field)) })).filter((o) => o.v > 0), mid = middle(its.map((o) => o.v));
  const { top, step } = scale(Math.max(0, ...its.map((o) => o.v)), c.unit), y = (v: number) => h - (v / top) * (h - 30), x = (t: number) => ((t - s.since) / (s.until - s.since)) * w;
  const marks = its.sort((a, b) => a.i.end - b.i.end).map(({ i, v }): Mark => ({ key: i.id, x0: x(i.end), x1: x(i.end), y0: y(v) - 5, y1: y(v) + 5, tone: i.tone, says: [say(v, c.unit), short(i.name, 70), `Finished ${s.days === 1 ? "at" : `${dayName(i.end, s.now)},`} ${clock(i.end)}`] }));
  return (
    <Plot w={room} h={h + BAND} marks={marks} label={c.title} list={list}>{(on: string | null) => <>
      <Lines {...{ top, step, y, w }} unit={c.unit} but={mid || undefined} />
      <Began s={s} x={x} h={h} w={w} />
      <line className="base" x1={Math.max(0, x(Math.max(s.begin, s.since)))} x2={w} y1={h} y2={h} />
      {mid > 0 && <line className="middle" x1={Math.max(0, x(Math.max(s.begin, s.since)))} x2={w} y1={y(mid)} y2={y(mid)} />}
      {mid > 0 && <text className="usual" x={room} y={y(mid) + 5} textAnchor="end">{say(mid, c.unit)}</text>}
      <g className="light">{marks.map((m) => <circle key={m.key} className={`fill dot t${m.tone} ${on && on !== m.key ? "dim" : ""}`} cx={m.x0} cy={m.y0 + 5} r={on === m.key ? 7 : its.length > 150 ? 4 : 5} />)}</g>
      <TimeAxis s={s} x={x} y={h} w={w} />
    </>}</Plot>
  );
}

/** Each job is a line from its start to its end. One day is one band with names; more days stand under each other, today first. */
function Times({ c, all, s, w, list }: Draw) {
  const one = s.days === 1, gutter = one ? 0 : 84, inner = w - gutter, week = s.days === 7, pitch = one ? 23 : week ? 7 : 3.5, thick = one ? 6 : week ? 4 : 2.5, most = one ? 26 : week ? 9 : 6, size = 15;
  // The newest first, so that what is at work now has its name.
  const ordered = one ? [...all].sort((a, b) => Number(a.over) - Number(b.over) || b.start - a.start) : all;
  const days = one ? [{ a: s.since, b: s.until }] : [...s.parts].reverse().filter((p) => p.b > s.begin);
  let y = one ? 8 : 4;
  const marks: (Mark & { live: boolean; text?: string; tx?: number; end?: boolean })[] = [], rows = days.map((d) => {
    const x = (t: number) => gutter + ((t - d.a) / (d.b - d.a)) * inner, lanes: [number, number][][] = [], y0 = y + (one ? 0 : week ? 6 : 3);
    const free = (a: number, b: number) => lanes.findIndex((l) => l.every(([p, q]) => b + 5 < p || a - 5 > q));
    for (const i of ordered) {
      if (i.end < d.a || i.start >= d.b) continue;
      const x0 = x(Math.max(i.start, d.a)), x1 = Math.max(x0 + thick, x(Math.min(i.end, d.b)));
      const text = one ? short(i.name, 34) : "", words = text.length * size * 0.52 + 16;
      // With its name after it or before it where there is room, else without: the name comes when asked.
      const ways = text ? ([[x0, x1 + words], [x0 - words, x1]] as const).filter(([a, b]) => a >= 0 && b <= w) : [];
      let way = ways.find(([a, b]) => free(a, b) >= 0) ?? (lanes.length < most ? ways[0] : undefined);
      const [a, b] = way ?? [x0, x1], before = a < x0, named = Boolean(way);
      let lane = free(a, b);
      if (lane < 0) lane = lanes.length < most + (one ? 4 : 0) ? lanes.length : lanes.length - 1;
      (lanes[lane] ??= []).push([a, b]);
      const cy = y0 + lane * pitch + pitch / 2, own = amount(read(i.data, c.field)), worked = Number.isNaN(own) ? i.end - i.start : own;
      marks.push({ key: `${i.id} ${d.a}`, x0, x1, y0: cy - thick / 2, y1: cy + thick / 2, tone: i.tone, live: !i.over && i.end <= d.b, text: named ? text : undefined, tx: before ? x0 - 8 : x1 + 10, end: before,
        says: [`${say(worked, "time")}${i.over ? "" : " so far"}`, short(i.name, 70), `${one || i.start >= d.a ? "" : `${dayName(i.start, s.now)}, `}${clock(i.start)} to ${i.over ? clock(i.end) : "now"}`] });
    }
    const top = y;
    y += Math.max(one ? 120 : week ? 34 : 17, lanes.length * pitch + (one ? 8 : week ? 12 : 6));
    return { d, top, bottom: y, x };
  });
  const h = y, hours = [0, 6, 12, 18, 24], x1 = rows[0]!.x, ended = !one && s.begin >= s.parts[1]!.a;
  return (
    <Plot w={w} h={h + BAND + (ended ? 26 : 0)} marks={marks} label={c.title} list={list}>{(on: string | null) => <>
      {one ? s.parts.filter((p) => new Date(p.a).getHours() % 4 === 0).map((p) => <line key={p.a} className="hour" x1={x1(p.a)} x2={x1(p.a)} y1={0} y2={h} />) : hours.map((n) => <line key={n} className="hour" x1={gutter + (n / 24) * inner} x2={gutter + (n / 24) * inner} y1={0} y2={h} />)}
      {one && <Began s={s} x={x1} h={h} w={w} low />}
      {rows.map((r) => !one && <g key={r.d.a}>{week && <line className="hour" x1={0} x2={w} y1={r.top} y2={r.top} />}<text className={r.d.a >= midnight(s.now) ? "date now" : "date"} x={0} y={(r.top + r.bottom) / 2 + 5}>{r.d.a >= midnight(s.now) ? "Today" : date(r.d.a, { weekday: "short", day: "numeric" })}</text></g>)}
      <g className="light">{marks.map((m) => <g key={m.key} className={on && on !== m.key ? "dim" : ""}><rect className={`fill run t${m.tone}`} x={m.x0} y={m.y0} width={m.x1 - m.x0} height={thick} rx={thick / 2} />{m.live && <circle className={`fill head t${m.tone}`} cx={m.x1} cy={(m.y0 + m.y1) / 2} r={thick * 0.9} />}</g>)}</g>
      {marks.map((m) => m.text && <text key={m.key} className={`name ${on && on !== m.key ? "dim" : ""}`} x={m.tx} y={m.y1 + 2.5} textAnchor={m.end ? "end" : "start"}>{m.text}</text>)}
      <line className="base" x1={gutter} x2={w} y1={h} y2={h} />
      {one ? <TimeAxis s={s} x={x1} y={h} w={w} /> : <g className="axis">{hours.map((n) => <text key={n} x={gutter + (n / 24) * inner} y={h + 21} textAnchor={n === 24 ? "end" : n ? "middle" : "start"}>{`${String(n).padStart(2, "0")}:00`}</text>)}</g>}
      {ended && <text className="ended" x={0} y={h + BAND + 20}>Void remembers from {date(s.begin, { weekday: "long", day: "numeric", month: "long" })}.</text>}
    </>}</Plot>
  );
}

function Parts({ c, all, s, w }: Draw) {
  const groups = new Map<string, { name: string; tone: number; v: number }>();
  for (const i of all) { const v = within(c, i, s.since, s.until), g = groups.get(i.name) ?? { name: i.name, tone: i.tone, v: 0 }; g.v += v; groups.set(i.name, g); }
  const list = [...groups.values()].filter((g) => g.v > 0).sort((a, b) => b.v - a.v), sum = list.reduce((n, g) => n + g.v, 0), most = list[0]?.v ?? 1, keep = list.length > 7 ? 6 : 7, rest = list.slice(keep);
  const shown = rest.length ? [...list.slice(0, keep), { name: `${rest.length} others together`, tone: 3, v: rest.reduce((n, g) => n + g.v, 0) }] : list;
  return <ol className={w >= 760 ? "parts flat" : "parts"}>{shown.map((g) => <li key={g.name}><span className="what">{g.name}</span><b>{say(g.v, c.unit)}</b><i className={`bar t${g.tone}`} style={{ width: `${Math.max(0.6, (g.v / Math.max(most, shown.at(-1)!.v)) * 100)}%` }} /><small>{Math.round((g.v / sum) * 100) || "<1"}%</small></li>)}</ol>;
}

/** A figure that moves calmly to what it is now. */
function Figure({ value, unit, still }: { value: number; unit: string; still: boolean }) {
  const [v, setV] = useState(value), shown = useRef(value);
  useEffect(() => {
    if (still || shown.current === value) { shown.current = value; setV(value); return; }
    const from = shown.current;
    let began = 0, frame = requestAnimationFrame(function go(t) {
      began ||= t;
      const k = Math.min(1, (t - began) / 900), now = k === 1 ? value : from + (value - from) * (1 - (1 - k) ** 3);
      setV((shown.current = unit === "money" || unit === "time" ? now : Math.round(now)));
      if (k < 1) frame = requestAnimationFrame(go);
    });
    return () => cancelAnimationFrame(frame);
  }, [value, still]);
  return <span className="figure">{pieces(v, unit).map(([n, u]) => <span key={u}>{n}{u && <small>{u}</small>}</span>)}</span>;
}

const FORMS = { columns: Columns, dots: Dots, times: Times, parts: Parts };

export default function Face() {
  const { me, world = [], view } = useThing() as { me: any; world: any[]; view: { w: number; day: boolean; still: boolean } };
  const alone = me.data.as !== undefined;
  const charts: Chart[] = (alone ? [me] : world.filter((o) => o.kind === "chart" && !o.data.hide)).map((o) => ({ kind: "run", field: "", add: "sum", unit: "", name: "title", from: "started_at", to: "ended_at", ...o.data, id: o.id })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.id.localeCompare(b.id));
  const kept = SPANS.some(([d]) => d === me.data.days) ? me.data.days : 7, [asked, setAsked] = useState<number | null>(null), days = asked ?? kept;
  useEffect(() => { if (asked === kept) setAsked(null); }, [asked, kept]);
  const [list, setList] = useState(false), [now, setNow] = useState(Date.now);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 20_000); return () => clearInterval(t); }, []);
  const who: Who = me.data.who ?? {}, span = spanOf(days, now), answered = useRef(0);

  const kind = charts[0]?.kind ?? "run", fields = [...new Set(charts.flatMap((c) => [c.field, c.name, c.from, c.to, c.by, who.field, ...Object.keys(c.where ?? {})]).filter(Boolean).map((f) => f!.split(".")[0]!))].sort();
  const past = useHistory({ kind, since: span.since, step: span.step, fields }) as { points: any[]; from: number | null; loading: boolean; error?: string };
  if (!past.loading) answered.current = days; // until the answer is there, what stands is still the time asked before
  const points = past.points;
  const pad = view.w >= 760 ? 38 : 20, w = view.w - pad * 2, two = w >= 760, gap = 56, half = two ? (w - gap) / 2 : w;
  const s: Span = { ...(answered.current ? spanOf(answered.current, now) : span), begin: past.from ?? now };
  const made = charts.map((c) => ({ c, all: itemsOf(c, points, who, s) }));
  const unknown = (all: Item[]) => all.filter((i) => i.unknown && i.end >= s.since).length;
  const numbers = made.filter(({ c }) => c.as === "number"), drawn = made.filter(({ c }) => Object.hasOwn(FORMS, c.as));

  return (
    <main className={`${view.day ? "day" : "night"} ${view.still ? "still" : ""} ${past.loading ? "loading" : ""}`} style={{ padding: `${pad - 6}px ${pad}px ${pad}px` }} aria-label={String(me.data.title ?? "Charts")}>
      <style>{CSS}</style>
      <header>
        <div className="spans" role="group" aria-label="How far back">The last {SPANS.map(([d, name]) => <button key={d} aria-pressed={d === days} onClick={() => { setAsked(d); act("days", { days: d }); }}>{name}</button>)}</div>
        {who.names && <p className="who">{Object.values(who.names).map((name, i) => <span key={name}><i className={`key t${i}`} />{name}</span>)}</p>}
        <button className="as" aria-pressed={list} onClick={() => setList(!list)}>{list ? "As pictures" : "As lists"}</button>
      </header>
      <svg width="0" height="0" className="defs" aria-hidden="true"><defs>{[0, 1, 2, 3].map((t) => <g key={t}><linearGradient id={`run${t}`} className={`t${t}`}><stop offset="0" stopOpacity={0.38} /><stop offset="1" /></linearGradient><linearGradient id={`beam${t}`} className={`t${t}`} x1="0" x2="0" y1="0" y2="1"><stop offset="0" /><stop offset="1" stopOpacity={0.62} /></linearGradient></g>)}</defs></svg>
      {!points.length ? <p className="none">{past.loading ? "Looking back" : past.error ?? "Nothing yet. When the first job starts, it shows here."}</p> : <>
        {numbers.length > 0 && <div className="figures">{numbers.map(({ c, all }) => <section key={c.id}><h2>{c.title}</h2><Figure value={total(c, all, s)} unit={c.unit} still={view.still} /><p>{[c.note, unknown(all) && `${unknown(all)} not known`].filter(Boolean).join(", ")}</p></section>)}</div>}
        <div className="charts" style={{ gap: `52px ${gap}px`, gridTemplateColumns: two ? "1fr 1fr" : "1fr" }}>{drawn.map(({ c, all }) => {
          const Form = FORMS[c.as as keyof typeof FORMS];
          return <section key={c.id} className={c.wide ? "wide" : ""}><h2>{c.title}</h2><p>{[c.note, c.as === "columns" && roughly(all, s.since, s.until) && "older jobs spread over their hours"].filter(Boolean).join("; ")}</p><Form c={c} all={all} s={s} w={c.wide ? w : half} list={list} /></section>;
        })}</div>
      </>}
    </main>
  );
}

const CSS = `
main { --t0: #5a63e8; --t1: #e0662a; --t2: #7d8597; --t3: #a9a5b5; --line: color-mix(in oklab, var(--ink) 11%, transparent); --halo: 26%; font-size: 17px; line-height: 1.35; color: var(--ink); background: var(--paper); border-radius: 18px; box-shadow: inset 0 0 0 1px var(--edge); }
main.night { --t0: #7480ee; --t1: #e87a48; --t2: #8d90a3; --t3: #6d6a80; --line: color-mix(in oklab, var(--ink) 14%, transparent); --halo: 60%; }
p, h2, ol { margin: 0; padding: 0; } button { font: inherit; color: inherit; border: 0; background: none; padding: 0; cursor: pointer; }
.t0 { --t: var(--t0) } .t1 { --t: var(--t1) } .t2 { --t: var(--t2) } .t3 { --t: var(--t3) }
header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: baseline; gap: 8px 32px; margin-bottom: 40px; }
.spans { display: flex; flex-wrap: wrap; gap: 4px 22px; font-size: 27px; font-weight: 560; letter-spacing: -.02em; color: var(--muted); }
.spans button { font-weight: 560; opacity: .62; padding-bottom: 3px; } .spans [aria-pressed=true] { opacity: 1; color: var(--ink); box-shadow: 0 2.5px 0 var(--t0); }
.who { display: flex; gap: 22px; margin-left: auto; color: var(--muted); } .as { color: var(--muted); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; } .key { display: inline-block; width: 18px; height: 6px; border-radius: 3px; background: var(--t); margin-right: 9px; vertical-align: .14em; }
h2 { font-size: 21px; font-weight: 600; letter-spacing: -.012em; } section > p { color: var(--muted); }
.figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 28px 24px; margin-bottom: 56px; } .figures h2 { font-size: 17px; font-weight: 500; letter-spacing: 0; color: var(--muted); }
.figure { display: flex; gap: .16em; font-size: 62px; line-height: 1.12; font-weight: 620; letter-spacing: -.035em; } .figure small { font-size: .42em; font-weight: 560; letter-spacing: -.01em; margin-left: .16em; color: var(--muted); }
.charts { display: grid; align-items: start; } .wide { grid-column: 1 / -1; } .charts section { min-width: 0; }
.plot { position: relative; margin-top: 16px; } .plot svg { display: block; overflow: visible; } .over { position: absolute; inset: 0; outline: 0; border-radius: 6px; } .over:focus-visible { outline: 2px solid var(--ink); outline-offset: 6px; }
svg .usual { fill: var(--ink); } svg text { font-size: 15px; fill: var(--muted); font-variant-numeric: tabular-nums; } svg .name { fill: var(--ink); font-size: 15px; } svg .now { fill: var(--ink); font-weight: 600; }
.fill { fill: var(--t); transition: d .8s, width .8s, x .8s, cy .8s, cx .8s, opacity .2s; } .still .fill { transition: none; }
.defs { position: absolute; } stop { stop-color: var(--t); } .run.t0 { fill: url(#run0) } .beam.t0 { fill: url(#beam0) } .run.t1 { fill: url(#run1) } .beam.t1 { fill: url(#beam1) } .run.t2 { fill: url(#run2) } .beam.t2 { fill: url(#beam2) } .run.t3 { fill: url(#run3) } .beam.t3 { fill: url(#beam3) } 
.light { filter: drop-shadow(0 0 7px color-mix(in oklab, var(--t0) var(--halo), transparent)); } .dim { opacity: .32; } g, text { transition: opacity .2s; }
.dot { stroke: var(--ring, transparent); } .hour, .grid line { stroke: var(--line); } .base { stroke: color-mix(in oklab, var(--ink) 30%, transparent); }
.middle { stroke: var(--muted); stroke-width: 1.5; stroke-dasharray: 6 4; }
.began line { stroke: var(--muted); } .began text, .ended { font-size: 15px; fill: var(--muted); }
.tip { position: absolute; z-index: 2; width: max-content; max-width: 300px; padding: 9px 14px; border-radius: 12px; background: var(--paper); box-shadow: 0 0 0 1px var(--edge), 0 10px 26px -12px #0006; font-size: 15px; line-height: 1.3; pointer-events: none; transform: translateY(-100%); } .tip.below { transform: none; }
.tip b { display: block; font-size: 19px; font-weight: 620; } .tip span { display: block; } .tip small { font-size: 15px; color: var(--muted); }
.parts { list-style: none; margin-top: 12px; } .parts li { display: grid; grid-template-columns: 1fr max-content; gap: 2px 16px; padding: 7px 0; } .parts b { font-weight: 600; font-variant-numeric: tabular-nums; text-align: right; } .what { overflow-wrap: anywhere; }
.bar { height: 6px; border-radius: 3px; background: var(--t); align-self: center; box-shadow: 0 0 9px color-mix(in oklab, var(--t) var(--halo), transparent); transition: width .8s; } .parts small { font-size: 15px; color: var(--muted); text-align: right; }
.flat li { grid-template-columns: minmax(0, 36%) 1fr 4.6em 2.8em; align-items: center; gap: 0 20px; padding: 6px 0; } .flat .bar { order: 1 } .flat b { order: 2 } .flat small { order: 3 }
.list { margin-top: 16px; max-height: 300px; overflow: auto; font-size: 16px; user-select: text; } .list table { border-collapse: collapse; width: 100%; } .list th, .list td { padding: 5px 16px 5px 0; text-align: left; vertical-align: top; } .list th { font-weight: 600; white-space: nowrap; font-variant-numeric: tabular-nums; } .list td:last-child { color: var(--muted); }
.none { font-size: 27px; color: var(--muted); padding: 40px 0; } .loading .charts, .loading .figures { opacity: .55; } .charts, .figures { transition: opacity .3s; }
@media (hover: hover) { .spans button:hover { opacity: 1; } }
`;

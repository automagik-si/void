/**
 * How much gets done: one glance says how much, by which projects and how many at once; a press on a project says more.
 * Its numbers are the `work` of each day (plugins/history/work.mjs), its proof the results ticked on cards and the changes in
 * the signed ledger. What no source proves is said to be not known, never drawn as nothing.
 *
 * From top to bottom: the one sentence, the hours, the projects, what came out of it.
 */
import { useThing, act, useHistory } from "void";
import { useEffect, useRef, useState } from "react";

type Work = { name: string; tone?: number; active_ms: number; cost_usd: number | null; runs: number; slots: number[]; landed?: number };
type Day = { day: string; clock_ms: number; projects: Work[] };
type Project = { name: string; tone: number; ms: number; cost: number | null; runs: number; landed: number | null; checked: number; at: number[] };
type Span = { days: number; since: number; until: number; every: number };

const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, SLOT = HOUR / 2, SPANS: [number, string][] = [[1, "Today"], [7, "7 days"], [30, "30 days"]];
const OTHER = "Other", LEADS = "Orchestration", HUES = 7, LEAD = 7, REST = 8; // tones after the hues: who leads, and all that has none
const midnight = (t: number, days = 0) => { const d = new Date(t); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + days); return d.getTime(); };
const startOf = (day: string) => new Date(`${day}T00:00:00`).getTime();
const date = (t: number, o: Intl.DateTimeFormatOptions) => new Date(t).toLocaleDateString("en-GB", o);
const clock = (t: number) => new Date(t).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
const plenty = (n: number, digits = 0) => n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
const hours = (ms: number) => (!ms ? "0" : ms < HOUR / 20 ? "<0.1" : plenty(ms / HOUR, ms < 99.95 * HOUR ? 1 : 0));
const money = (v: number | null) => (v === null ? "not known" : `$${plenty(v)}`);
const count = (n: number, one: string, more = `${one}s`) => `${plenty(n)} ${n === 1 ? one : more}`;
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** All that is known of a span, each project once, and those that shall not be named together with the rest. */
function sumUp(days: Day[], s: Span, checked: Map<string, number>, hidden: string[]) {
  const tones = new Map(days.flatMap((d) => d.projects.map((w) => [w.name, w.tone] as const)));
  const its = new Map<string, Project>(), slots = Math.ceil((s.until - s.since) / s.every), nameOf = (name: string) => (hidden.includes(name) ? OTHER : name);
  const of = (name: string) => {
    const n = nameOf(name), tone = tones.get(name);
    if (!its.has(n)) its.set(n, { name: n, tone: n === LEADS ? LEAD : n === OTHER || tone === undefined || tone >= HUES ? REST : tone, ms: 0, cost: 0, runs: 0, landed: null, checked: 0, at: Array(slots).fill(0) });
    return its.get(n)!;
  };
  let together = 0;
  for (const d of days) {
    const from = startOf(d.day);
    if (from < s.since || from >= s.until) continue;
    together += d.clock_ms;
    for (const w of d.projects) {
      const p = of(w.name);
      p.ms += w.active_ms;
      p.cost = p.cost === null || w.cost_usd === null ? null : p.cost + w.cost_usd;
      p.runs += w.runs;
      if (w.landed !== undefined) p.landed = (p.landed ?? 0) + w.landed;
      w.slots.forEach((m, i) => { const at = Math.floor((from + i * SLOT - s.since) / s.every); if (at < slots) p.at[at]! += m * MIN; });
    }
  }
  for (const [name, n] of checked) if (n) of(name).checked += n;
  // How many were at work at once: the hours worked in each step, by its length, and the last step is not over.
  for (const p of its.values()) p.at = p.at.map((ms, i) => ms / Math.max(MIN, Math.min(s.every, s.until - s.since - i * s.every)));
  const rank = (p: Project) => (p.tone === REST ? 2 : p.tone === LEAD ? 1 : 0);
  const projects = [...its.values()].filter((p) => p.ms || p.landed || p.checked).sort((a, b) => rank(a) - rank(b) || b.ms - a.ms);
  return { projects, together, ms: projects.reduce((n, p) => n + p.ms, 0), cost: projects.reduce<number | null>((n, p) => (n === null || p.cost === null ? null : n + p.cost), 0) };
}

/** Results that were ticked in the span, by project: how many each card has now, less what it had before. */
function ticked(points: { id: string; at: number; data: any }[], since: number) {
  const cards = new Map<string, { project: string; before: number; now: number }>(), out = new Map<string, number>();
  for (const { id, at, data } of points) {
    const n = (data?.results ?? []).filter((r: any) => r.state === "checked").length, c = cards.get(id) ?? { project: OTHER, before: 0, now: 0 };
    cards.set(id, { project: data?.project ?? OTHER, before: at < since ? n : c.before, now: n });
  }
  for (const c of cards.values()) out.set(c.project, (out.get(c.project) ?? 0) + Math.max(0, c.now - c.before));
  return out;
}

// ---- The hours ----
const BAND = 34;
/** A soft line through all points that never goes past one of them. */
const soft = (all: [number, number][]) => all.map(([x, y], i) => { if (!i) return `${x} ${y}`; const [a, b] = all[i - 1]!, m = (a + x) / 2; return `C${m} ${b} ${m} ${y} ${x} ${y}`; }).join("");

/** How many worked at once, one on top of the other, and who for. */
function Stream({ projects, s, w, h, on, small }: { projects: Project[]; s: Span; w: number; h: number; on: string | null; small?: boolean }) {
  const [asked, setAsked] = useState<number | null>(null), n = Math.ceil((s.until - s.since) / s.every), stack = [...projects].sort((a, b) => a.tone - b.tone), wide = s.until - s.since;
  const sums = Array.from({ length: n }, (_, i) => stack.reduce((sum, p) => sum + p.at[i]!, 0)), most = Math.max(1, ...sums), top = most * (small ? 1.05 : 1.16), y = (v: number) => h - (v / top) * h;
  const x = (t: number) => ((t - s.since) / wide) * w, mid = (i: number) => x(Math.min(s.since + (i + 0.5) * s.every, (s.since + i * s.every + s.until) / 2)), peak = sums.indexOf(most);
  const base = Array(n).fill(0) as number[], bands = stack.map((p) => {
    const low = base.slice(), high = p.at.map((v, i) => (base[i]! += v)), line = (v: number[]): [number, number][] => [[0, y(v[0]!)], ...v.map((k, i): [number, number] => [mid(i), y(k)]), [w, y(v.at(-1)!)]];
    const up = soft(line(high));
    return { p, up, area: `M${up}L${soft(line(low).reverse())}Z` };
  });
  const step = [1, 2, 5, 10, 20, 50].find((v) => v * 3 >= most) ?? 100, grid = small ? [] : Array.from({ length: Math.floor(most / step) }, (_, i) => (i + 1) * step);
  const days = Math.round(wide / DAY), ticks = s.days === 1 ? Array.from({ length: 24 }, (_, i) => s.since + i * HOUR).filter((_, i) => i % (w > 640 ? 3 : 6) === 0) : Array.from({ length: days }, (_, i) => midnight(s.since, i)).filter((_, i) => (days - 1 - i) % (days > 14 ? 5 : days > 7 ? 2 : 1) === 0);
  const px = mid(peak), side = px < 60 ? "start" : px > w - 60 ? "end" : "middle";
  const nameOf = (t: number) => (s.days === 1 ? clock(t) : t >= midnight(s.until - 1) ? "Today" : date(t, days > 7 ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric" }));
  const go = (by: number) => setAsked((i) => Math.max(0, Math.min(n - 1, (i ?? (by > 0 ? -1 : n)) + by)));
  const i = asked === null ? null : Math.min(asked, n - 1), from = i === null ? 0 : s.since + i * s.every, there = i === null ? [] : [...stack].reverse().filter((p) => p.at[i]! >= 0.05);
  return (
    <div className="stream" style={{ height: h + BAND }}>
      <svg width={w} height={h + BAND} viewBox={`0 0 ${w} ${h + BAND}`} aria-hidden="true">
        {grid.map((v) => <g key={v} className="grid"><line x1={0} x2={w} y1={y(v)} y2={y(v)} /><text x={0} y={y(v) - 7}>{v === grid.at(-1) ? `${v} at work` : v}</text></g>)}
        <g className={n > 100 ? "flow fine" : "flow"} key={`${s.days}`}>{bands.map(({ p, area, up }) => <g key={p.name} className={`t${p.tone} ${on && on !== p.name ? "dim" : ""}`}><path className="area" d={area} /><path className="crest" d={`M${up}`} /></g>)}</g>
        {!small && s.every < DAY && most > 1.5 && i === null && <g className="peak"><circle cx={px} cy={y(most)} r={4} /><text x={px} y={y(most) - 14} textAnchor={side}>{`${Math.round(most)} at once`}</text></g>}
        <line className="base" x1={0} x2={w} y1={h} y2={h} />
        {ticks.filter((t) => x(t) < w - 44).map((t) => <text key={t} className="tick" x={x(t) + (s.days === 1 ? 0 : 1)} y={h + 24}>{nameOf(t)}</text>)}
        {i !== null && <line className="hair" x1={mid(i)} x2={mid(i)} y1={0} y2={h} />}
      </svg>
      <div className="over" tabIndex={0} role="group" aria-label="How many worked at once. Arrow keys go through it." onPointerMove={(e: any) => setAsked(Math.max(0, Math.min(n - 1, Math.floor((e.offsetX / w) * wide / s.every))))} onPointerLeave={() => setAsked(null)} onBlur={() => setAsked(null)}
        onKeyDown={(e: any) => { if (e.key === "ArrowRight") go(1); else if (e.key === "ArrowLeft") go(-1); else if (e.key === "Escape") setAsked(null); }} />
      {i !== null && <div className="tip" role="status" style={mid(i) > w / 2 ? { right: w - mid(i) + 16 } : { left: mid(i) + 16 }}>
        <b>{sums[i]! < 0.05 ? "Nobody at work" : `${s.every === DAY ? "On average " : ""}${plenty(sums[i]!, 1)} at work`}</b><small>{`${s.days === 1 ? "" : `${date(from, { weekday: "short", day: "numeric", month: "short" })}${s.every === DAY ? "" : ", "}`}${s.every === DAY ? "" : `${clock(from)} to ${clock(Math.min(from + s.every, s.until))}`}`}</small>
        {!small && there.map((p) => <span key={p.name}><i className={`key t${p.tone}`} />{p.name}<em>{plenty(p.at[i]!, 1)}</em></span>)}
      </div>}
    </div>
  );
}

/** A figure that adds up while the hours go by, the first time it is seen. */
function Rising({ value, say, go, still }: { value: number; say: (v: number) => string; go: boolean; still: boolean }) {
  const [part, setPart] = useState(still ? 1 : 0);
  useEffect(() => {
    if (still) return setPart(1);
    if (!go || part === 1) return;
    let began: number | null = null, id = 0;
    const step = (t: number) => { began ??= t; const k = Math.min(1, (t - began) / 2600); setPart(1 - (1 - k) ** 3); if (k < 1) id = requestAnimationFrame(step); };
    id = requestAnimationFrame(step);
    return () => cancelAnimationFrame(id);
  }, [go, still]);
  return <>{say(value * part)}</>;
}

/** One mark for each thing that is proven, so that a glance counts them. */
function Marks({ of, on }: { of: { p: Project; n: number }[]; on: string | null }) {
  let i = 0;
  return <div className="marks" aria-hidden="true">{of.flatMap(({ p, n }) => Array.from({ length: n }, () => <i key={i} className={`t${p.tone} ${on && on !== p.name ? "dim" : ""}`} style={{ "--i": i++ }} />))}</div>;
}

export default function Face() {
  const { me, view } = useThing() as { me: any; view: { w: number; day: boolean; still: boolean } };
  const kept = SPANS.some(([d]) => d === me.data.days) ? me.data.days : 1, [pressed, setPressed] = useState<number | null>(null), days = pressed ?? kept;
  useEffect(() => { if (pressed === kept) setPressed(null); }, [pressed, kept]);
  const [now, setNow] = useState(Date.now), [table, setTable] = useState(false), [open, setOpen] = useState<string | null>(null), [stage, setStage] = useState<"wait" | "come" | "">("wait"), seen = stage !== "wait";
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const month = midnight(now, -30), past = useHistory({ kind: "work", since: month, step: DAY, fields: ["day", "clock_ms", "projects"] }) as { points: any[]; loading: boolean; error?: string };
  const cards = useHistory({ kind: "task", since: month, step: HOUR, fields: ["project", "results"] }) as { points: any[] };
  const runs = useHistory({ kind: "run", since: month, step: DAY, fields: ["title", "who", "project", "started_at", "ended_at", "active_ms", "cost_usd"] }) as { points: any[] };

  const known = [...new Map(past.points.map((p) => [p.id, p.data as Day])).values()].sort((a, b) => a.day.localeCompare(b.day)), ready = known.length > 0;
  // An animation frame comes only while somebody sees this: so what arrives, arrives when it is looked at, and once.
  useEffect(() => { if (!ready || seen) return; let id = requestAnimationFrame(() => { id = requestAnimationFrame(() => setStage("come")); }); return () => cancelAnimationFrame(id); }, [ready, seen]);
  useEffect(() => { if (stage !== "come") return; const t = setTimeout(() => setStage(""), 6000); return () => clearTimeout(t); }, [stage]);

  const latest = past.points.reduce((t, p) => Math.max(t, p.at), 0), wanted = midnight(now, 1 - days), first = ready ? startOf(known[0]!.day) : wanted;
  const s: Span = { days, since: Math.max(wanted, first), until: Math.max(wanted + SLOT, Math.min(now, latest || now)), every: days === 1 ? SLOT : now - Math.max(wanted, first) < 8 * DAY ? HOUR : DAY };
  const hidden: string[] = Array.isArray(me.data.as_other) ? me.data.as_other : [], sum = sumUp(known, s, ticked(cards.points, s.since), hidden), { projects } = sum;
  const jobs = [...new Map(runs.points.map((p) => [p.id, p.data])).values()].filter((d: any) => d?.who === "agent" && !(Date.parse(d.ended_at) < s.since));
  const pad = view.w >= 760 ? 48 : 22, w = view.w - pad * 2, broad = w >= 700, most = Math.max(1, ...projects.map((p) => p.ms));
  const landed = projects.filter((p) => p.landed).map((p) => ({ p, n: p.landed! })), checked = projects.filter((p) => p.checked).map((p) => ({ p, n: p.checked })), all = (of: { n: number }[]) => of.reduce((n, o) => n + o.n, 0);
  const proven = (p: Project) => [p.landed !== null && `${plenty(p.landed)} landed`, p.checked > 0 && `${plenty(p.checked)} checked`].filter(Boolean).join(", ");
  const unproven = projects.filter((p) => p.tone < HUES && !proven(p)).map((p) => p.name), at = (n: number) => ({ "--at": `${n}s` });
  const showing = projects.some((p) => p.name === open) ? open : null;

  return (
    <main className={`${view.day ? "day" : "night"} ${view.still ? "still" : stage} ${broad ? "" : "narrow"}`} style={{ padding: `${pad - 8}px ${pad}px ${pad}px` }} aria-label={String(me.data.title ?? "How much gets done")}>
      <style>{CSS}</style>
      <header>
        <div className="spans" role="group" aria-label="How far back">{SPANS.map(([d, name]) => <button key={d} aria-pressed={d === days} onClick={() => { setPressed(d); setStage(""); act("days", { days: d }); }}>{name}</button>)}</div>
        <button className="as" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "As a picture" : "As a list"}</button>
      </header>
      {!ready ? <p className="none">{past.loading ? "Looking back" : past.error ?? "Nothing yet. When Claude works, it shows here."}</p> : <>
        <section className="first">
          <p className="hours"><b><Rising key={days} value={sum.ms} say={(v) => plenty(v / HOUR, sum.ms < 99.95 * HOUR ? 1 : 0)} go={seen} still={view.still} /></b> hours of work</p>
          <p className="within"><span>{`within ${hours(sum.together)} hours of clock time`}</span>{sum.together > 0 && sum.ms / sum.together >= 1.5 && <b>{`About ${Math.round(sum.ms / sum.together)} at work at any moment`}</b>}</p>
          <p className="cost"><b><Rising key={days} value={sum.cost ?? 0} say={(v) => (sum.cost === null ? "Not known" : money(v))} go={seen} still={view.still} /></b><span>At list prices. Not what was paid.</span></p>
        </section>

        {table ? <Table projects={projects} proven={proven} days={known.filter((d) => startOf(d.day) >= s.since)} /> : <>
          <section className="hoursplot" aria-label="How many worked at once"><Stream projects={projects} s={s} w={w} h={broad ? 300 : 200} on={showing} /></section>
          {first > wanted && <p className="from">{`Counted since ${date(first, { day: "numeric", month: "long" })}.`}</p>}

          <section className="projects" aria-label="By project">
            <p className="heads" aria-hidden="true"><span>By project</span><span>hours</span><span>list price</span><span>delivered</span></p>
            {projects.map((p, i) => { const its = p.name === showing, d = proven(p); return (
              <div key={p.name} className={`row t${p.tone} ${showing && !its ? "quiet" : ""}`} style={at(1.4 + i * 0.16)}>
                <button aria-expanded={its} onClick={() => { setOpen(its ? null : p.name); setStage(""); }}>
                  <span className="name">{p.name}</span><span className="track"><i style={{ width: `${Math.max(0.6, (p.ms / most) * 100)}%` }} /></span>
                  <span className="time">{hours(p.ms)}</span><span className="price">{money(p.cost)}</span><span className={d ? "out" : "out unknown"}>{d || (p.tone < HUES ? "not known" : "")}</span>
                </button>
                {its && <More p={p} s={s} w={w} jobs={jobs.filter((j: any) => (hidden.includes(j.project) ? OTHER : j.project ?? OTHER) === p.name)} share={p.ms / sum.ms} />}
              </div>); })}
          </section>

          {(landed.length > 0 || checked.length > 0) && <section className="proof" aria-label="What came out of it" style={at(2.8)}>
            {[{ of: landed, one: "change landed", more: "changes landed", how: "each with a signed receipt" }, { of: checked, one: "result checked", more: "results checked", how: "ticked only after a look at it" }].filter(({ of }) => of.length).map(({ of, one, more, how }) => (
              <div key={one}><p className="big"><b>{plenty(all(of))}</b> {all(of) === 1 ? one : more}</p><p className="how">{how}</p><Marks of={of} on={showing} /></div>))}
          </section>}
          {unproven.length > 0 && <p className="unproven" style={at(3.4)}>{`What came out of ${list(unproven)} is not known here. That does not mean nothing.`}</p>}
        </>}
        <footer>Claude on this computer. The hours of all who worked side by side are added up; waiting does not count. Cost is what the same work costs by the public price list. It runs on a subscription.</footer>
      </>}
    </main>
  );
}

/** What a press on a project shows: its own hours, and the longest jobs Void knows of it. */
function More({ p, s, w, jobs, share }: { p: Project; s: Span; w: number; jobs: any[]; share: number }) {
  const longest = [...jobs].sort((a, b) => (b.active_ms ?? 0) - (a.active_ms ?? 0)).slice(0, 4);
  return (
    <div className="more">
      <p>{`${share < 0.01 ? "Less than 1" : Math.round(share * 100)} % of the time. ${count(p.runs, "agent or session", "agents and sessions")} began.`}{p.name === LEADS && " This is the copilot, who leads the others."}{p.name === OTHER && " Work in folders that belong to no project named here."}</p>
      <Stream projects={[p]} s={s} w={w} h={96} on={null} small />
      {longest.length > 0 ? <><h3>The longest jobs</h3><ol>{longest.map((j) => <li key={`${j.title}${j.started_at}`}><span>{j.title}</span><b>{hours(j.active_ms)} h</b><small>{money(j.cost_usd ?? null)}</small></li>)}</ol></> : p.tone < HUES && <p className="how">Void does not know its single jobs, only their time and cost.</p>}
    </div>
  );
}

function Table({ projects, proven, days }: { projects: Project[]; proven: (p: Project) => string; days: Day[] }) {
  const row = (name: string, cells: string[]) => <tr key={name}><th scope="row">{name}</th>{cells.map((c, i) => <td key={i}>{c}</td>)}</tr>;
  return (
    <div className="list" tabIndex={0} role="group" aria-label="All numbers">
      <table><thead><tr><th>Project</th><th>Hours</th><th>At list prices</th><th>Began</th><th>Delivered</th></tr></thead><tbody>{projects.map((p) => row(p.name, [hours(p.ms), money(p.cost), plenty(p.runs), proven(p) || "not known"]))}</tbody></table>
      <table><thead><tr><th>Day</th><th>Hours</th><th>At list prices</th><th>Began</th><th>Clock time</th></tr></thead><tbody>{[...days].reverse().map((d) => row(date(startOf(d.day), { weekday: "short", day: "numeric", month: "short" }), [hours(d.projects.reduce((n, p) => n + p.active_ms, 0)), money(d.projects.reduce<number | null>((n, p) => (n === null || p.cost_usd === null ? null : n + p.cost_usd), 0)), plenty(d.projects.reduce((n, p) => n + p.runs, 0)), `${hours(d.clock_ms)} h`]))}</tbody></table>
    </div>
  );
}

const CSS = `
main { --c0: #257de0; --c1: #f47230; --c2: #00b894; --c3: #f2a600; --c4: #ee7fac; --c5: #008a17; --c6: #6a4ce2; --c7: #57506a; --c8: #b4b0bf; --gap: #fffefc; --crest: #fff; --line: color-mix(in oklab, var(--ink) 9%, transparent); font-size: 17px; line-height: 1.35; color: var(--ink); background: var(--paper); border-radius: 18px; box-shadow: inset 0 0 0 1px var(--edge); font-variant-numeric: tabular-nums; }
main.night { --c0: #338ced; --c1: #e76624; --c2: #00a888; --c3: #d28e05; --c4: #e24d8b; --c5: #0aac23; --c6: #9887ef; --c7: #cfc9dc; --c8: #6d6a80; --gap: #1c1929; --line: color-mix(in oklab, var(--ink) 11%, transparent); }
p, h3, ol { margin: 0; padding: 0; } button { font: inherit; color: inherit; text-align: left; border: 0; background: none; padding: 0; cursor: pointer; } i, em { font-style: normal; } b { font-weight: inherit; }
${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((t) => `.t${t} { --t: var(--c${t}) }`).join(" ")}
header { display: flex; justify-content: space-between; align-items: baseline; gap: 24px; } .spans { display: flex; gap: 26px; font-size: 21px; font-weight: 560; color: var(--muted); } .spans [aria-pressed=true] { color: var(--ink); box-shadow: 0 2px 0 var(--ink); }
.as { color: var(--muted); text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; }
.first { display: grid; grid-template-columns: 1fr max-content; align-items: baseline; margin: 44px 0 40px; gap: 0 40px; } .hours { font-size: 40px; font-weight: 560; letter-spacing: -.025em; line-height: 1; white-space: nowrap; } .hours b { font-size: 168px; font-weight: 640; letter-spacing: -.055em; line-height: .92; margin-right: .02em; }
.within { grid-column: 1; font-size: 27px; letter-spacing: -.015em; line-height: 36px; margin-top: 24px; } .within span { display: block; color: var(--muted); } .within b { display: block; font-weight: 600; } .cost { grid-column: 2; grid-row: 1 / span 2; align-self: end; display: grid; justify-items: end; } .cost b { font-size: 72px; font-weight: 600; letter-spacing: -.04em; line-height: 1; } .cost span { color: var(--muted); margin-top: 22px; line-height: 36px; }
.narrow .first { grid-template-columns: 1fr; } .narrow .hours { font-size: 25px; } .narrow .hours b { font-size: 92px; } .narrow .within { font-size: 19px; margin-top: 14px; } .narrow .cost { grid-column: 1; grid-row: auto; justify-items: start; margin-top: 26px; } .narrow .cost b { font-size: 50px; } .narrow .cost span { margin-top: 6px; }
.stream { position: relative; } svg { display: block; overflow: visible; } svg text { font-size: 15px; fill: var(--muted); } .grid line { stroke: var(--line); } .base { stroke: color-mix(in oklab, var(--ink) 26%, transparent); }
.area { fill: var(--t); stroke: var(--gap); stroke-width: 2; } .crest { fill: none; stroke: color-mix(in oklab, var(--t) 62%, var(--crest)); stroke-width: 1.5; } .fine .area { stroke-width: 1; } .fine .crest { stroke-width: 1; } .flow g, .row, .marks i { transition: opacity .3s; } .flow .dim { opacity: .16; } .marks .dim { opacity: .2; }
.peak circle { fill: var(--ink); } .peak text { fill: var(--ink); font-size: 17px; font-weight: 600; } .hair { stroke: var(--ink); stroke-width: 1; }
.over { position: absolute; inset: 0; outline: 0; border-radius: 6px; } .over:focus-visible, button:focus-visible, .list:focus-visible { outline: 2px solid var(--ink); outline-offset: 5px; border-radius: 6px; }
.tip { position: absolute; z-index: 2; top: 0; min-width: 190px; padding: 12px 16px; border-radius: 12px; background: var(--gap); box-shadow: 0 0 0 1px var(--edge), 0 12px 30px -14px #0007; pointer-events: none; font-size: 15px; } .tip b { display: block; font-size: 20px; font-weight: 620; } .tip small { display: block; font-size: 15px; color: var(--muted); margin-bottom: 6px; } .tip span { display: flex; align-items: center; gap: 9px; line-height: 23px; } .tip em { margin-left: auto; padding-left: 20px; } .key { width: 10px; height: 10px; border-radius: 3px; background: var(--t); }
.from { color: var(--muted); margin-top: 10px; }
.projects { margin-top: 52px; } .heads, .row > button { display: grid; grid-template-columns: 176px 1fr 92px 108px 206px; align-items: center; gap: 0 20px; width: 100%; } .heads { color: var(--muted); padding-bottom: 8px; } .heads span:nth-child(1) { grid-column: 1 / 3; } .heads span:nth-child(2), .heads span:nth-child(3), .time, .price { text-align: right; } .heads span:nth-child(4), .out { padding-left: 14px; }
.row { border-top: 1px solid var(--line); } .row > button { min-height: 62px; } .row.quiet { opacity: .5; } .name { font-size: 21px; font-weight: 600; letter-spacing: -.012em; } .track i { display: block; height: 14px; border-radius: 0 4px 4px 0; background: var(--t); transform-origin: 0 50%; transition: width .8s; }
.time { font-size: 29px; font-weight: 620; letter-spacing: -.025em; } .price { color: var(--muted); font-size: 19px; } .out { font-size: 17px; } .unknown { color: var(--muted); }
.narrow .heads { display: none; } .narrow .row > button { grid-template-columns: 1fr max-content max-content; padding: 13px 0; gap: 6px 14px; } .narrow .track { grid-column: 1 / -1; grid-row: 2; } .narrow .out { grid-column: 1 / -1; padding: 0; }
.more { padding: 4px 0 34px; } .more > p { color: var(--muted); margin-bottom: 18px; } h3 { font-size: 17px; font-weight: 600; margin: 22px 0 4px; } ol { list-style: none; } .more li { display: grid; grid-template-columns: 1fr max-content 84px; gap: 20px; padding: 6px 0; } .more li b { font-weight: 600; } .more small { font-size: 17px; color: var(--muted); text-align: right; } .more .how { margin: 16px 0 0; }
.proof { display: grid; grid-template-columns: 1fr 1fr; gap: 40px 56px; margin-top: 64px; } .narrow .proof { grid-template-columns: 1fr; } .big { font-size: 25px; font-weight: 560; letter-spacing: -.015em; line-height: 1; } .big b { font-size: 72px; font-weight: 620; letter-spacing: -.045em; margin-right: .06em; } .how { color: var(--muted); margin-top: 10px; }
.marks { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 20px; } .marks i { width: 15px; height: 15px; border-radius: 4px; background: var(--t); } .unproven { margin-top: 34px; color: var(--muted); font-size: 19px; } footer { margin-top: 40px; padding-top: 18px; border-top: 1px solid var(--line); font-size: 15px; color: var(--muted); }
.list { margin-top: 8px; user-select: text; } table { border-collapse: collapse; width: 100%; margin-bottom: 36px; } th, td { text-align: right; padding: 9px 0 9px 20px; border-top: 1px solid var(--line); font-weight: 400; } thead th { color: var(--muted); border: 0; } th:first-child { text-align: left; padding-left: 0; } tbody th { font-weight: 600; }
.none { font-size: 27px; color: var(--muted); padding: 60px 0; }
.wait .flow { clip-path: inset(-20px 100% -2px 0); } .wait .peak, .wait .row, .wait .proof, .wait .unproven, .wait .marks i { opacity: 0; } .wait .track i { transform: scaleX(0); }
.come .flow { animation: pass 2.6s cubic-bezier(.33, 0, .2, 1) backwards; } .come .peak { animation: come .6s 2.3s backwards; } .come .row, .come .proof, .come .unproven { animation: come .7s var(--at) backwards; } .come .track i { animation: grow 1.1s var(--at) cubic-bezier(.2, .7, .2, 1) backwards; } .come .marks i { animation: come .35s calc(var(--at) + .2s + var(--i) * 22ms) backwards; }
@keyframes pass { from { clip-path: inset(-20px 100% -2px 0); } to { clip-path: inset(-20px -4px -2px 0); } } @keyframes come { from { opacity: 0; } } @keyframes grow { from { transform: scaleX(0); } }
@media (hover: hover) { .spans button:hover, .as:hover { color: var(--ink); } .row > button:hover .name { text-decoration: underline; text-decoration-thickness: 1.5px; text-underline-offset: 5px; } }
`;

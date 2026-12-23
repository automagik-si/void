/**
 * What to change today, and how much gets done: one glance says how much, by which projects and how many at once; a press on a project says more.
 * Its numbers are the `work` of each day (plugins/history/work.mjs), its proof the results ticked on cards and the changes in
 * the signed ledger. What no source proves is said to be not known, never drawn as nothing.
 *
 * From top to bottom: what to change, whether the plans are worth their price, the hours, the projects, what came out of it, the
 * tools and which model does which work. The owner may hide every sum of money (`hide_money`); an admin's page is never given one.
 */
import { useThing, act, useHistory } from "void";
import { useEffect, useRef, useState } from "react";

type Work = { name: string; tone?: number; active_ms: number; cost_usd: number | null; runs: number; slots: number[]; landed?: number };
type Used = { tool: string; project: string; model: string; cost_usd?: number; written?: number; unknown?: boolean };
type Kind = { kind: string; model: string; cost_usd?: number; active_ms?: number; unknown?: boolean };
type Day = { day: string; clock_ms: number; projects: Work[]; used?: Used[]; kinds?: Kind[] };
type Project = { name: string; tone: number; ms: number; used: Used[]; cost: number | null; runs: number; landed: number | null; checked: number; at: number[] };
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
const share = (v: number) => `${plenty(v * 100, v > 0 && v < 0.1 ? 1 : 0)} %`;
const tokens = (n: number) => (n >= 999_500 ? `${plenty(n / 1e6, n < 99.95e6 ? 1 : 0)} million` : plenty(n));
const ago = (ms: number) => (ms < 2 * MIN ? "just now" : ms < 90 * MIN ? `${Math.round(ms / MIN)} minutes ago` : ms < 36 * HOUR ? `${Math.round(ms / HOUR)} hours ago` : `${Math.round(ms / DAY)} days ago`);
/** claude-opus-5-6 is Opus 5.6. Any other name stays as it is. */
const modelName = (id: string) => { const m = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/.exec(id); return m ? `${m[1]![0]!.toUpperCase()}${m[1]!.slice(1)} ${m[2]!.replace("-", ".")}` : id === "unknown" ? "a model without a name" : id; };
const CLAUDE = "Claude Code", TALK = "talk";
const count = (n: number, one: string, more = `${one}s`) => `${plenty(n)} ${n === 1 ? one : more}`;
const list = (names: string[]) => (names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/** All that is known of a span, each project once, and those that shall not be named together with the rest. */
function sumUp(days: Day[], s: Span, checked: Map<string, number>, hidden: string[]) {
  const tones = new Map(days.flatMap((d) => d.projects.map((w) => [w.name, w.tone] as const)));
  const its = new Map<string, Project>(), slots = Math.ceil((s.until - s.since) / s.every), nameOf = (name: string) => (hidden.includes(name) ? OTHER : name);
  const of = (name: string) => {
    const n = nameOf(name), tone = tones.get(name);
    if (!its.has(n)) its.set(n, { name: n, tone: n === LEADS ? LEAD : n === OTHER || tone === undefined || tone >= HUES ? REST : tone, ms: 0, used: [], cost: 0, runs: 0, landed: null, checked: 0, at: Array(slots).fill(0) });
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
      p.cost = p.cost === null || w.cost_usd == null ? null : p.cost + w.cost_usd;
      p.runs += w.runs;
      if (w.landed !== undefined) p.landed = (p.landed ?? 0) + w.landed;
      w.slots.forEach((m, i) => { const at = Math.floor((from + i * SLOT - s.since) / s.every); if (at < slots) p.at[at]! += m * MIN; });
    }
    // The hours are Claude's alone; what the other tools did stands beside its cost.
    for (const u of d.used ?? []) { const p = of(u.project); p.used.push(u); if (u.tool !== CLAUDE && p.cost !== null) p.cost += u.cost_usd ?? 0; }
  }
  for (const [name, n] of checked) if (n) of(name).checked += n;
  // How many were at work at once: the hours worked in each step, by its length, and the last step is not over.
  for (const p of its.values()) p.at = p.at.map((ms, i) => ms / Math.max(MIN, Math.min(s.every, s.until - s.since - i * s.every)));
  const rank = (p: Project) => (p.tone === REST ? 2 : p.tone === LEAD ? 1 : 0);
  const projects = [...its.values()].filter((p) => p.ms || p.landed || p.checked || p.used.length).sort((a, b) => rank(a) - rank(b) || b.ms - a.ms);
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

/** The same figures under fewer names, the largest first. */
function grouped<T extends { cost_usd?: number; written?: number; active_ms?: number; unknown?: boolean }>(all: T[], by: (t: T) => string) {
  const out = new Map<string, { name: string; cost: number; written: number; ms: number; unknown: boolean; its: T[] }>();
  for (const t of all) {
    const name = by(t), g = out.get(name) ?? out.set(name, { name, cost: 0, written: 0, ms: 0, unknown: false, its: [] }).get(name)!;
    g.cost += t.cost_usd ?? 0; g.written += t.written ?? 0; g.ms += t.active_ms ?? 0; g.unknown ||= Boolean(t.unknown); g.its.push(t);
  }
  return [...out.values()].sort((a, b) => b.cost - a.cost || b.ms - a.ms || b.written - a.written);
}
/** A cost of which some may have no price: then it is at least so much, and nothing is said where all of it has none. */
const priced = (g: { cost: number; unknown: boolean }) => (g.unknown ? (g.cost ? `at least ${money(g.cost)}` : "no list price") : money(g.cost));

// ---- What to change today ----
type Thing = { id: string; kind: string; data: any };
const WHY: Record<string, string> = {
  few: "too little happened to compare", price: "a model without a known price was at work", none: "no project lands its changes with a receipt yet",
  link: "nothing says yet which work led to which landed change", rounds: "only what you send back is known, not every round",
};
const until = (t: number) => date(t, { weekday: "long", day: "numeric", month: "long" });

/** A number before and now, as two bars of one scale. Hidden money keeps its bars and says only by how much it moved. */
function Pair({ before, now, unit, hide, words = ["the week before", "last 24 hours"] }: { before: number; now: number; unit: string; hide: boolean; words?: string[] }) {
  const most = Math.max(before, now) || 1, say = (v: number) => (unit === "share" ? share(v) : hide ? "" : money(v)), by = before ? Math.round((now / before - 1) * 100) : 0;
  return <div className="pair">{[before, now].map((v, i) => <p key={i} className={i ? "is" : "was"}><span>{words[i]}</span><i><u style={{ width: `${Math.max(1, (v / most) * 100)}%` }} /></i><b>{say(v) || (i ? `${Math.abs(by)} % ${by < 0 ? "less" : "more"}` : "")}</b></p>)}</div>;
}

function Today({ world, now, hide, press }: { world: Thing[]; now: number; hide: boolean; press: (id: string, name: string) => void }) {
  const [more, setMore] = useState(false), [sent, setSent] = useState<string | null>(null);
  const numbers = world.filter((t) => t.kind === "number").map((t) => t.data), all = world.filter((t) => t.kind === "change").sort((a, b) => b.data.offered_at - a.data.offered_at);
  const of = (...states: string[]) => all.filter((c) => states.includes(c.data.state)), offered = of("offered").slice(0, 3), back = of("back"), going = of("asked", "on", "undoing");
  const ended = of("kept", "unsure", "undone").filter((c) => now - c.data.ended_at < 7 * DAY).slice(0, 3);
  if (!numbers.length) return null;
  const known = numbers.filter((n) => !n.why), next = numbers.filter((n) => n.ready_at > now).sort((a, b) => a.ready_at - b.ready_at)[0];
  const answer = back.length ? `Take back “${back[0]!.data.title}”. It did not help.` : offered.length === 1 ? `${offered[0]!.data.title}.` : offered.length ? `${["Two", "Three"][offered.length - 2]} things are worth a try.`
    : going.length ? "Nothing more. One change is on its way already." : known.length ? `Nothing. ${known.length === 1 ? `“${known[0]!.title}” is no worse than in the week before, and that is all that can be compared yet.` : "All that can be compared is no worse than in the week before."}` : "Not known yet.";
  const alone = offered.length === 1 && !back.length && !going.length && !ended.length; // the answer has said its name
  const go = (c: Thing, name: string) => { setSent(c.id + c.data.state); setTimeout(() => setSent(null), 8000); press(c.id, name); }; // refused: it can be pressed again
  const wait = (c: Thing) => sent === c.id + c.data.state;
  return (
    <section className="today" aria-label="What to change today">
      <h2>What should I change today?</h2>
      <p className="answer">{answer}</p>
      {offered[0]?.data.number === "large" && offered.length === 1 && !back.length && <p className="reason">{hide ? `${Math.round(offered[0].data.now * 100)} % of the cost of the last 24 hours` : `In the last 24 hours ${Math.round(offered[0].data.now * 100)} cents of every dollar`} went into very long conversations, where every new answer costs more.</p>}
      {[...back, ...offered, ...going, ...ended].map((c) => { const d = c.data, days = Math.max(0, Math.ceil((d.ends_at - now) / DAY)), first = d.state === "offered" || d.state === "asked", bars = first ? d.now : d.after; return (
        <article key={c.id} className={d.state}>
          {!alone && <h3>{d.title}</h3>}
          <p className="what">{d.what}</p>
          {bars !== undefined && d.before !== undefined && <><p className="why">{world.find((t) => t.id === `number-${d.number}`)?.data.title}</p><Pair before={d.before} now={bars} unit={d.unit} hide={hide} words={first ? undefined : ["before the change", "the three days with it"]} /></>}
          {d.state === "offered" && <><p className="how">{`Three days after it is made, the same number decides: ${d.unit === "share" ? "three points lower" : "a tenth lower"} than the week before and it stays. If not, it is taken back.`}</p><p className="do"><button className="yes" disabled={wait(c)} onClick={() => go(c, "take")}>Change this</button><button className="no" disabled={wait(c)} onClick={() => go(c, "leave")}>Not now</button></p></>}
          {d.state === "back" && <p className="do"><button className="yes" disabled={wait(c)} onClick={() => go(c, "undo")}>Take it back</button></p>}
          {d.state === "asked" && <p className="state">Your copilot has it and makes the change. The three days begin when it is made.</p>}
          {d.state === "undoing" && <p className="state">Your copilot has it and takes the change back.</p>}
          {d.state === "on" && <p className="state">{d.ends_at ? `Made. ${days === 1 ? "One day" : `${days} days`} to go until the number decides, on ${until(d.ends_at)}.` : "Made. The three days begin now."}</p>}
          {d.state === "kept" && <p className="state">It helped, so it stays.</p>}
          {d.state === "undone" && <p className="state">It did not help and is taken back.</p>}
          {d.state === "unsure" && <p className="state">{`It cannot be said whether it helped: ${WHY[d.why] ?? "the number is not known"}. It stays as it is.`}</p>}
        </article>); })}
      <p className="next">{next ? `The next number, “${next.title}”, can be compared from ${until(next.ready_at)}.` : ""} <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Hide the numbers" : "The numbers behind it"}</button></p>
      {more && <ul className="numbers">{numbers.map((n) => <li key={n.title}><span>{n.title}</span>{n.note && <p>{n.note}</p>}{!n.why && n.now !== undefined ? <Pair before={n.before} now={n.now} unit={n.unit} hide={hide} /> : <p>{`${n.now !== undefined && !(hide && n.unit === "money") ? `${n.unit === "share" ? share(n.now) : money(n.now)} in the last 24 hours. ` : ""}${n.why === "early" ? `Not comparable yet: a whole week before is needed, and that is there from ${until(n.ready_at)}.` : n.why ? `Not known yet: ${WHY[n.why]}.` : "Only the owner sees this figure."}`}</p>}</li>)}</ul>}
    </section>
  );
}

// ---- The plans, the tools, and which model does which work ----
type Plan = { id: string; title: string; tool: string; price_usd?: number; count?: number; month_usd?: number; paid_usd?: number; earned?: number; earned_at_least?: boolean; times?: number; at_least?: boolean; worth_usd?: number; used_pct?: number; open_usd?: number; accounts?: number };
const fold = (v: number) => (v < 10 ? String(Math.round(v * 10) / 10) : plenty(v));
const amount = (v: string) => (v.trim() ? Number(v.replace(",", ".")) : NaN);

/** What the plans cost and gave in the last seven days. How many there are and what one costs is asked where nothing says it, and can be put right. */
function Plans({ all, tools, hide, blind }: { all: Plan[]; tools: string[]; hide: boolean; blind: boolean }) {
  const [more, setMore] = useState(false), [asks, setAsks] = useState<string | null>(null), [many, setMany] = useState(""), [price, setPrice] = useState("");
  const sorted = [...all].sort((a, b) => (b.earned ?? -1) - (a.earned ?? -1)), most = Math.max(1, ...all.map((p) => p.earned ?? 0)), names = (of: Plan[]) => list(of.map((p) => p.title));
  const countOf = (p: Plan) => p.count ?? p.accounts, oneOf = (p: Plan) => p.month_usd ?? (p.price_usd === undefined ? undefined : (p.price_usd * 52) / 12);
  // An admin is given no prices, so what is missing there is not said to be missing.
  const unpriced = blind ? [] : all.filter((p) => oneOf(p) === undefined), uncounted = all.filter((p) => countOf(p) === undefined && !unpriced.includes(p)), below = hide ? "" : " Say it below, and it is counted.";
  const idle = all.filter((p) => p.earned === 0), poor = all.filter((p) => p.earned! > 0 && p.earned! < 1 && !p.earned_at_least), good = all.filter((p) => p.earned! >= 1), room = all.filter((p) => (blind ? p.used_pct! < 100 : p.open_usd! >= 1)), full = all.filter((p) => p.times !== undefined && p.accounts);
  const free = tools.filter((t) => !all.some((p) => p.tool === t));
  const answer = idle.length ? `${names(idle)} stood unused for seven days.` : poor.length ? `Not ${names(poor)}: it gave less than it costs.` : !good.length ? "Not known yet." : good.length === all.length ? (all.length === 1 ? "Yes." : "Yes, every one of them.") : `Yes for ${names(good)}.`;
  const right = Number.isInteger(amount(many)) && amount(many) >= 1 && amount(price) >= 0;
  const save = (p: Plan) => { if (right) { act("price", { id: p.id, count: amount(many), month_usd: amount(price) }); setAsks(null); } };
  const ask = (p: Plan) => { setAsks(asks === p.id ? null : p.id); setMany(String(countOf(p) ?? "")); setPrice(oneOf(p) === undefined ? "" : String(Math.round(oneOf(p)!))); };
  const field = (p: Plan, what: string, value: string, set: (v: string) => void) => <label>{what}<input type="text" inputMode="decimal" value={value} onInput={(e: any) => set(e.target.value)} onKeyDown={(e: any) => { if (e.key === "Enter") save(p); }} /></label>;
  return (
    <section className="plans" aria-label="What the plans are worth">
      <h2>Are my AI plans worth their price?</h2>
      <p className="answer">{answer}</p>
      {!blind && room.map((p) => <p key={p.id} className="what">{`${p.title} still has ${hide ? "room" : `room for ${money(p.open_usd!)} of work`} this week. Give it the next long job.`}</p>)}
      {uncounted.length > 0 && <p className="what">{`How many plans of ${names(uncounted)} you pay for is not known, so nothing is said about what they gave.${below}`}</p>}
      {unpriced.length > 0 && <p className="what">{`The price of ${names(unpriced)} is not known.${below}`}</p>}
      <ul>{sorted.map((p) => (
        <li key={p.id}>
          <span className="name">{p.title}{countOf(p)! > 1 && <small>{` ${countOf(p)} plans`}</small>}</span>
          <div className="worth" aria-hidden="true">{p.earned !== undefined && <><i style={{ width: `${(p.earned / most) * 100}%` }} /><b style={{ width: `${100 / most}%` }} /></>}</div>
          <b>{p.earned === undefined ? "not known yet" : p.earned ? `${p.earned_at_least ? "at least " : ""}${fold(p.earned)} times ${countOf(p)! > 1 ? "their" : "its"} price` : "not used"}</b>
          {!hide && <button className="link" aria-expanded={asks === p.id} onClick={() => ask(p)}>{p.paid_usd !== undefined ? `${money((p.paid_usd * 52) / 12)} a month` : oneOf(p) === undefined ? "Which price?" : "How many?"}</button>}
          {asks === p.id && !hide && <div className="ask">{field(p, `How many plans of ${p.title} you pay for`, many, setMany)}{field(p, "What one costs in a month, in dollars", price, setPrice)}<button className="yes" disabled={!right} onClick={() => save(p)}>Save</button>{p.count !== undefined && <button className="no" onClick={() => { act("price", { id: p.id, count: null, month_usd: null }); setAsks(null); }}>Forget this</button>}</div>}
          {more && full.includes(p) && <p className="how">{`Used to its limit, a week of one plan gives ${p.at_least ? "at least " : ""}${fold(p.times!)} times its list price${hide || p.worth_usd === undefined ? "" : `, ${money(p.worth_usd)} of work for ${money(p.price_usd ?? null)}`}. ${p.used_pct} % was used in the weeks that ended.`}</p>}
        </li>))}</ul>
      <p className="how">{`The work of the last seven days at list prices, by what the plans cost in seven days.${free.length ? ` No plan is known for ${list(free)}.` : ""}`}{full.length > 0 && <> <button className="link" aria-expanded={more} onClick={() => setMore(!more)}>{more ? "Less" : "What a full week would give"}</button></>}</p>
    </section>
  );
}

function Tools({ used, hide }: { used: Used[]; hide: boolean }) {
  const list = grouped(used, (u) => u.tool).sort((a, b) => b.written - a.written), most = Math.max(1, ...list.map((g) => g.written));
  return (
    <section className="tools" aria-label="By tool"><h2>Which tools did it?</h2>
      {list.map((g) => <article key={g.name}><h3>{g.name}</h3><div className="track"><i style={{ width: `${Math.max(0.6, (g.written / most) * 100)}%` }} /></div><b>{`${tokens(g.written)} tokens written`}</b><span>{hide ? "" : priced(g)}</span>
        <p className="how">{list_(grouped(g.its, (u) => modelName(u.model)).sort((a, b) => b.written - a.written).map((m) => `${m.name} ${share(m.written / (g.written || 1))}`), 4)}</p></article>)}
    </section>
  );
}
const list_ = (all: string[], n: number) => (all.length > n ? `${all.slice(0, n).join(", ")} and ${all.length - n} more` : list(all));

const kindName = (k: string) => (k === TALK ? "Talking with you" : k === "agent" ? "Agents without a name for their work" : `${k[0]!.toUpperCase()}${k.slice(1).replace(/[-_:]/g, " ")}`);
function Kinds({ kinds, hide }: { kinds: Kind[]; hide: boolean }) {
  const list = grouped(kinds, (k) => k.kind), shown = list.slice(0, 5), size = (g: { cost: number; ms: number }) => (hide ? g.ms : g.cost), rows = shown.map((g) => ({ g, its: grouped(g.its, (k) => modelName(k.model)).slice(0, 3) })), most = Math.max(1e-9, ...rows.flatMap((r) => r.its.map(size)));
  return (
    <section className="kinds" aria-label="Which model does which work"><h2>Which model does which kind of work?</h2>
      {rows.map(({ g, its }) => <article key={g.name}><h3>{kindName(g.name)}</h3><ul>{its.map((m) => <li key={m.name}><span>{m.name}</span><div className="track"><i style={{ width: `${Math.max(0.6, (size(m) / most) * 100)}%` }} /></div><b>{hide ? `${hours(m.ms)} h` : priced(m)}</b><small>{hide ? "" : m.ms > HOUR / 4 && !m.unknown ? `${money(m.cost / (m.ms / HOUR))} an hour` : ""}</small></li>)}</ul></article>)}
      <p className="how">{`Claude Code alone.${list.length > shown.length ? ` ${count(list.length - shown.length, "smaller kind")} not shown.` : ""} Whether one model did it as well as another is not known yet: nothing says which work led to which result.`}</p>
    </section>
  );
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
  const step = [1, 2, 5, 10, 20, 50].find((v) => v * 3 >= most) ?? 100, grid = small ? [] : Array.from({ length: Math.floor(most / step) }, (_, i) => (i + 1) * step).filter((v) => v < most * 0.9 || most <= 1.5); // the highest is said at its place
  const days = Math.round(wide / DAY), ticks = s.days === 1 ? Array.from({ length: 24 }, (_, i) => s.since + i * HOUR).filter((_, i) => i % (w > 640 ? 3 : 6) === 0) : Array.from({ length: days }, (_, i) => midnight(s.since, i)).filter((_, i) => (days - 1 - i) % (days > 14 ? (w < 420 ? 10 : 5) : days > 7 || w < 420 ? 2 : 1) === 0);
  const px = mid(peak), side = px < 60 ? "start" : px > w - 60 ? "end" : "middle";
  const nameOf = (t: number) => (s.days === 1 ? clock(t) : t >= midnight(s.until - 1) ? "Today" : date(t, days > 7 ? { day: "numeric", month: "short" } : { weekday: "short", day: "numeric" }));
  const go = (by: number) => setAsked((i) => Math.max(0, Math.min(n - 1, (i ?? (by > 0 ? -1 : n)) + by)));
  const i = asked === null ? null : Math.min(asked, n - 1), from = i === null ? 0 : s.since + i * s.every, there = i === null ? [] : [...stack].reverse().filter((p) => p.at[i]! >= 0.05);
  return (
    <div className="stream" style={{ height: h + BAND }}>
      <svg width={w} height={h + BAND} viewBox={`0 0 ${w} ${h + BAND}`} aria-hidden="true">
        {grid.map((v) => <g key={v} className="grid"><text x={0} y={y(v) - 7}>{v === grid.at(-1) ? `${v} at work` : v}</text></g>)}
        <g className={n > 100 ? "flow fine" : "flow"} key={`${s.days}`}>{bands.map(({ p, area, up }) => <g key={p.name} className={`t${p.tone} ${on && on !== p.name ? "dim" : ""}`}><path className="area" d={area} /><path className="crest" d={`M${up}`} /></g>)}</g>
        {!small && s.every < DAY && most > 1.5 && i === null && <g className="peak"><circle cx={px} cy={y(most)} r={4} /><text x={px} y={y(most) - 14} textAnchor={side}>{`${Math.round(most)} at once`}</text></g>}
        <rect className="floor" x={-2} y={h - 1} width={w + 4} height={4} />
        {ticks.filter((t) => x(t) < w - 44).map((t) => <text key={t} className="tick" x={x(t) + (s.days === 1 ? 0 : 1)} y={h + 24}>{nameOf(t)}</text>)}
        {i !== null && <rect className="here" x={x(from)} width={Math.max(3, x(Math.min(from + s.every, s.until)) - x(from))} y={0} height={h} />}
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
  const { me, world = [], view } = useThing() as { me: any; world: Thing[]; view: { w: number; day: boolean; still: boolean } };
  const kept = SPANS.some(([d]) => d === me.data.days) ? me.data.days : 1, [pressed, setPressed] = useState<number | null>(null), days = pressed ?? kept;
  useEffect(() => { if (pressed === kept) setPressed(null); }, [pressed, kept]);
  const [now, setNow] = useState(Date.now), [table, setTable] = useState(false), [open, setOpen] = useState<string | null>(null), [deeper, setDeeper] = useState<string | null>(null), [stage, setStage] = useState<"wait" | "come" | "">("wait"), seen = stage !== "wait";
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 30_000); return () => clearInterval(t); }, []);
  const month = midnight(now, -30), past = useHistory({ kind: "work", since: month, step: DAY, fields: ["day", "clock_ms", "projects", "used", "kinds"] }) as { points: any[]; loading: boolean; error?: string };
  const cards = useHistory({ kind: "task", since: month, step: HOUR, fields: ["project", "results"] }) as { points: any[] };
  const runs = useHistory({ kind: "run", since: month, step: DAY, fields: ["title", "who", "project", "started_at", "ended_at", "active_ms", "cost_usd"] }) as { points: any[] };

  const known = [...new Map(past.points.map((p) => [p.id, p.data as Day])).values()].sort((a, b) => a.day.localeCompare(b.day)), ready = known.length > 0;
  // An animation frame comes only while somebody sees this: so what arrives, arrives when it is looked at, and once.
  useEffect(() => { if (!ready || seen) return; let id = requestAnimationFrame(() => { id = requestAnimationFrame(() => setStage("come")); }); return () => cancelAnimationFrame(id); }, [ready, seen]);
  useEffect(() => { if (stage !== "come") return; const t = setTimeout(() => setStage(""), 6000); return () => clearTimeout(t); }, [stage]);

  const latest = past.points.reduce((t, p) => Math.max(t, p.at), 0), wanted = midnight(now, 1 - days), first = ready ? startOf(known[0]!.day) : wanted;
  const s: Span = { days, since: Math.max(wanted, first), until: Math.max(wanted + SLOT, Math.min(now, latest || now)), every: days === 1 ? SLOT : now - Math.max(wanted, first) < 8 * DAY ? HOUR : DAY };
  const hidden: string[] = Array.isArray(me.data.as_other) ? me.data.as_other : [], sum = sumUp(known, s, ticked(cards.points, s.since), hidden), { projects } = sum;
  // An admin's page is given no sum of money at all, so there is none to hide.
  const blind = known.some((d) => d.projects.some((p) => p.cost_usd === undefined)), hide = blind || me.data.hide_money === true;
  const within = known.filter((d) => startOf(d.day) >= s.since), used = within.flatMap((d) => d.used ?? []), kinds = within.flatMap((d) => d.kinds ?? []);
  const plans = world.filter((t) => t.kind === "plan").map((t) => ({ ...t.data, id: t.id }) as Plan), reading = world.find((t) => t.kind === "reading"), read = reading?.data ?? {}, free = grouped(used.filter((u) => u.tool !== CLAUDE && u.unknown), (u) => u.tool).map((g) => g.name);
  const tools = grouped(known.filter((d) => startOf(d.day) >= midnight(now, -6)).flatMap((d) => d.used ?? []), (u) => u.tool).map((g) => g.name);
  // What the plans cost in as many days as are shown.
  const shownDays = Math.round((midnight(now) - midnight(s.since)) / DAY) + 1, paidFor = plans.filter((p) => p.paid_usd !== undefined), paid = paidFor.reduce((n, p) => n + (p.paid_usd! / 7) * shownDays, 0), without = plans.filter((p) => p.paid_usd === undefined).map((p) => p.title);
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
        <div className="ways">{!blind && <button className="as" aria-pressed={hide} onClick={() => act("money", { hide: !hide })}>{hide ? "Show money" : "Hide money"}</button>}<button className="as" aria-pressed={table} onClick={() => setTable(!table)}>{table ? "As a picture" : "As a list"}</button></div>
      </header>
      <Today world={world} now={now} hide={hide} press={(id, name) => act(name, { id })} />
      {read.at || !reading ? plans.length > 0 && <Plans all={plans} tools={tools} hide={hide} blind={blind} /> : !blind && <section className="offer" aria-label="Your other AI tools">
        {read.state === "off" ? <><button className="yes" onClick={() => act("start", { id: reading.id })}>Read my other AI tools, too</button><p>Void fetches worthit, open source, once, and reads the records on this computer. Nothing leaves it.</p></>
          : <p>{read.state === "reading" ? "Your other AI tools are being read for the first time. That takes some minutes." : "Your other AI tools could not be read. Void tries it again every hour."}</p>}
      </section>}
      {!ready ? <p className="none">{past.loading ? "Looking back" : past.error ?? "Nothing yet. When Claude works, it shows here."}</p> : <>
        <section className="first">
          <p className="hours"><b><Rising key={days} value={sum.ms} say={(v) => plenty(v / HOUR, sum.ms < 99.95 * HOUR ? 1 : 0)} go={seen} still={view.still} /></b> <span>hours of work</span></p>
          <p className="within"><span>{`within ${hours(sum.together)} hours of clock time`}</span>{sum.together > 0 && sum.ms / sum.together >= 1.5 && <b>{`About ${Math.round(sum.ms / sum.together)} at work at any moment`}</b>}</p>
          {!hide && <p className="cost"><b><Rising key={days} value={sum.cost ?? 0} say={(v) => (sum.cost === null ? "Not known" : money(v))} go={seen} still={view.still} /></b><span>is what this work costs at list prices</span>{paidFor.length > 0 ? <><b className="paid">{money(paid)}</b><span>{`is what the plans cost for ${shownDays === 1 ? "one day" : `${shownDays} days`}${without.length ? `, without ${list(without)}` : ""}`}</span></> : <span>Not what was paid.</span>}</p>}
        </section>

        {table ? <Table projects={projects} proven={proven} days={within} hide={hide} /> : <>
          <section className="hoursplot" aria-label="How many worked at once"><Stream projects={projects} s={s} w={w} h={broad ? 300 : 200} on={showing} /></section>
          {first > wanted && <p className="from">{`Counted since ${date(first, { day: "numeric", month: "long" })}.`}</p>}

          <section className="projects" aria-label="By project">
            <p className="heads" aria-hidden="true"><span>By project</span><span>hours</span><span>{hide ? "" : "list price"}</span><span>delivered</span></p>
            {projects.map((p, i) => { const its = p.name === showing, d = proven(p); return (
              <div key={p.name} className={`row t${p.tone} ${showing && !its ? "quiet" : ""}`} style={at(1.4 + i * 0.16)}>
                <button aria-expanded={its} onClick={() => { setOpen(its ? null : p.name); setStage(""); }}>
                  <span className="name">{p.name}</span><span className="track"><i style={{ width: `${Math.max(0.6, (p.ms / most) * 100)}%` }} /></span>
                  <span className="time">{p.ms || !p.used.length ? hours(p.ms) : "–"}</span><span className="price">{hide ? "" : money(p.cost)}</span><span className={d ? "out" : "out unknown"}>{d || (p.tone < HUES ? "not known" : "")}</span>
                </button>
                {its && <More p={p} s={s} w={w} jobs={jobs.filter((j: any) => (hidden.includes(j.project) ? OTHER : j.project ?? OTHER) === p.name)} share={p.ms / sum.ms} hide={hide} />}
              </div>); })}
          </section>

          {(landed.length > 0 || checked.length > 0) && <section className="proof" aria-label="What came out of it" style={at(2.8)}>
            {[{ of: landed, one: "change landed", more: "changes landed", how: "each with a signed receipt" }, { of: checked, one: "result checked", more: "results checked", how: "ticked only after a look at it" }].filter(({ of }) => of.length).map(({ of, one, more, how }) => (
              <div key={one}><p className="big"><b>{plenty(all(of))}</b> {all(of) === 1 ? one : more}</p><p className="how">{how}</p><Marks of={of} on={showing} /></div>))}
          </section>}
          {unproven.length > 0 && <p className="unproven" style={at(3.4)}>{`What came out of ${list(unproven)} is not known here. That does not mean nothing.`}</p>}
          {used.length > 0 && read.state !== "off" && (broad || deeper === "tools") && <Tools used={used} hide={hide} />}
          {kinds.length > 0 && (broad || deeper === "kinds") && <Kinds kinds={kinds} hide={hide} />}
          {!broad && <p className="deeper">{([["tools", read.state === "off" ? 0 : used.length, "Which tools did it?"], ["kinds", kinds.length, "Which model does which kind of work?"]] as const).filter(([id, n]) => n && id !== deeper).map(([id, , what]) => <button key={id} className="link" onClick={() => setDeeper(id)}>{what}</button>)}</p>}
        </>}
        <footer>
          <p>{`On this computer. The hours are Claude Code’s: those of all who worked side by side are added up, and waiting does not count.${hide ? "" : ` Cost is what the same work costs by the public price lists. It runs on subscriptions.${free.length ? ` Some of the work of ${list(free)} has no list price and is not in it.` : ""}`}`}</p>
          <p>{`Claude Code was read ${ago(now - (read.claude_at ?? latest))}. ${!reading || read.state === "off" ? "The other AI tools and the plans are not read here yet." : read.at ? `The other tools and the plans: ${ago(now - read.at)}.` : "The other tools and the plans were never read."}${read.state === "failed" ? " The last try to read them did not work." : ""} `}
            {reading && read.state !== "off" && !blind && (read.state === "reading" ? "They are being read now. That takes some minutes." : <button className="link" onClick={() => act("read", { id: reading.id })}>Read them now</button>)}{reading && read.state !== "off" && !blind && <> <button className="link" onClick={() => act("stop", { id: reading.id })}>Do not read them any more</button></>}</p>
        </footer>
      </>}
    </main>
  );
}

/** What a press on a project shows: its own hours, and the longest jobs Void knows of it. */
function More({ p, s, w, jobs, share, hide }: { p: Project; s: Span; w: number; jobs: any[]; share: number; hide: boolean }) {
  const longest = [...jobs].sort((a, b) => (b.active_ms ?? 0) - (a.active_ms ?? 0)).slice(0, 4);
  return (
    <div className="more">
      <p>{`${share < 0.01 ? "Less than 1" : Math.round(share * 100)} % of the time. ${count(p.runs, "agent or session", "agents and sessions")} began.`}{p.name === LEADS && " This is the copilot, who leads the others."}{p.name === OTHER && " Work in folders that belong to no project named here."}</p>
      {p.ms > 0 && <Stream projects={[p]} s={s} w={w} h={96} on={null} small />}
      {p.used.length > 0 && <><h3>With which models</h3><ol>{grouped(p.used, (u) => `${u.tool}, ${modelName(u.model)}`).slice(0, 6).map((g) => <li key={g.name}><span>{g.name}</span><b>{`${tokens(g.written)} tokens`}</b><small>{hide ? "" : priced(g)}</small></li>)}</ol></>}
      {longest.length > 0 ? <><h3>The longest jobs</h3><ol>{longest.map((j) => <li key={`${j.title}${j.started_at}`}><span>{j.title}</span><b>{hours(j.active_ms)} h</b><small>{hide ? "" : money(j.cost_usd ?? null)}</small></li>)}</ol></> : p.tone < HUES && <p className="how">Void does not know its single jobs, only their time{hide ? "" : " and cost"}.</p>}
    </div>
  );
}

function Table({ projects, proven, days, hide }: { projects: Project[]; proven: (p: Project) => string; days: Day[]; hide: boolean }) {
  const price = (v: number | null) => (hide ? [] : [money(v)]), head = hide ? null : <th>At list prices</th>, others = (d: Day) => (d.used ?? []).reduce((n, u) => n + (u.tool === CLAUDE ? 0 : u.cost_usd ?? 0), 0);
  const row = (name: string, cells: string[]) => <tr key={name}><th scope="row">{name}</th>{cells.map((c, i) => <td key={i}>{c}</td>)}</tr>;
  return (
    <div className="list" tabIndex={0} role="group" aria-label="All numbers">
      <table><thead><tr><th>Project</th><th>Hours</th>{head}<th>Began</th><th>Delivered</th></tr></thead><tbody>{projects.map((p) => row(p.name, [hours(p.ms), ...price(p.cost), plenty(p.runs), proven(p) || "not known"]))}</tbody></table>
      <table><thead><tr><th>Day</th><th>Hours</th>{head}<th>Began</th><th>Clock time</th></tr></thead><tbody>{[...days].reverse().map((d) => row(date(startOf(d.day), { weekday: "short", day: "numeric", month: "short" }), [hours(d.projects.reduce((n, p) => n + p.active_ms, 0)), ...price(d.projects.reduce<number | null>((n, p) => (n === null || p.cost_usd == null ? null : n + p.cost_usd), others(d))), plenty(d.projects.reduce((n, p) => n + p.runs, 0)), `${hours(d.clock_ms)} h`]))}</tbody></table>
    </div>
  );
}

const CSS = `
main { --c0: #257de0; --c1: #f47230; --c2: #00b894; --c3: #f2a600; --c4: #ee7fac; --c5: #008a17; --c6: #6a4ce2; --c7: #57506a; --c8: #b4b0bf; --gap: #fffefc; --crest: #fff; --soft: color-mix(in oklab, var(--ink) 6%, transparent); font-size: 17px; line-height: 1.35; color: var(--ink); background: var(--paper); border-radius: 18px; font-variant-numeric: tabular-nums; }
main.night { --c0: #338ced; --c1: #e76624; --c2: #00a888; --c3: #d28e05; --c4: #e24d8b; --c5: #0aac23; --c6: #9887ef; --c7: #cfc9dc; --c8: #6d6a80; --gap: #1c1929; --soft: color-mix(in oklab, var(--ink) 8%, transparent); }
p, h3, ol { margin: 0; padding: 0; } button { font: inherit; color: inherit; text-align: left; border: 0; background: none; padding: 0; cursor: pointer; } i, em { font-style: normal; } b { font-weight: inherit; }
${[0, 1, 2, 3, 4, 5, 6, 7, 8].map((t) => `.t${t} { --t: var(--c${t}) }`).join(" ")}
header { display: flex; justify-content: space-between; align-items: baseline; gap: 24px; } .spans { display: flex; gap: 26px; font-size: 21px; font-weight: 560; color: var(--muted); } .spans [aria-pressed=true] { color: var(--ink); font-weight: 680; }
.ways { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px 22px; } .as { color: var(--muted); } .narrow header { flex-wrap: wrap; } .narrow .spans { gap: 20px; }
h2 { margin: 0; font-size: 19px; font-weight: 500; color: var(--muted); } .answer { font-size: 46px; font-weight: 640; letter-spacing: -.035em; line-height: 1.06; margin-top: 8px; max-width: 19em; text-wrap: balance; } .narrow .answer { font-size: 32px; }
.today { margin-top: 44px; } article { margin-top: 30px; } article h3 { font-size: 23px; font-weight: 620; letter-spacing: -.015em; margin: 0; } article h3 small { font-size: 17px; font-weight: 400; letter-spacing: 0; color: var(--muted); } .what, .state { font-size: 19px; max-width: 36em; margin-top: 6px; } .answer + .what { margin-top: 16px; } .plans .what + .what { margin-top: 10px; } .why { margin-top: 18px; color: var(--muted); } .today .how { max-width: 40em; margin-top: 16px; }
.pair { display: grid; gap: 6px; margin-top: 8px; max-width: 720px; } .pair p { display: grid; grid-template-columns: 180px 1fr 116px; align-items: center; gap: 16px; } .pair span { color: var(--muted); } .pair i { display: block; } .pair u { display: block; height: 22px; border-radius: 6px; background: var(--c8); } .pair .is u { background: var(--c1); } .kept .pair .is u { background: var(--c2); } .pair b { font-size: 23px; font-weight: 620; letter-spacing: -.02em; white-space: nowrap; }
.narrow .pair p { grid-template-columns: 1fr max-content; gap: 3px 12px; } .narrow .pair i { grid-column: 1 / -1; grid-row: 2; }
.do { display: flex; flex-wrap: wrap; gap: 12px; margin-top: 20px; } .do button { min-height: 48px; padding: 0 26px; white-space: nowrap; border-radius: 24px; font-size: 19px; font-weight: 600; } .yes { background: var(--ink); color: var(--paper); } .no { background: var(--soft); } .do button:disabled { opacity: .45; cursor: default; } .link { color: var(--ink); font-weight: 600; min-height: 32px; } .next { margin-top: 26px; color: var(--muted); }
ul { list-style: none; margin: 0; padding: 0; } .numbers { display: grid; gap: 22px; margin-top: 18px; } .numbers > li > span { font-size: 19px; font-weight: 600; } .numbers > li > p { color: var(--muted); }
.reason { font-size: 24px; letter-spacing: -.01em; margin-top: 16px; max-width: 32em; } .narrow .reason { font-size: 20px; }
.tools, .kinds { margin-top: 76px; } .plans { margin-top: 60px; } .plans .answer { font-size: 34px; } .plans ul { margin-top: 22px; } .plans li { display: grid; grid-template-columns: 236px 1fr 230px 132px; align-items: center; gap: 0 20px; min-height: 48px; } .plans li > b { font-weight: 600; text-align: right; } .plans li > .link { font-weight: 400; color: var(--muted); text-align: right; min-height: 44px; } .plans li small { font-size: 15px; font-weight: 400; letter-spacing: 0; color: var(--muted); } .plans li .how { grid-column: 2 / -1; margin: 0 0 14px; } .plans > .how { margin-top: 12px; max-width: 46em; }
.offer { margin-top: 60px; } .offer button { min-height: 48px; padding: 0 26px; border-radius: 24px; font-size: 19px; font-weight: 600; } .offer p { font-size: 19px; color: var(--muted); max-width: 36em; margin-top: 14px; }
.ask { grid-column: 1 / -1; display: flex; flex-wrap: wrap; align-items: end; gap: 12px; padding: 6px 0 18px; } label { display: grid; gap: 8px; color: var(--muted); flex: 1 1 260px; } input { font: inherit; font-size: 21px; color: var(--ink); background: var(--soft); border: 0; border-radius: 12px; height: 48px; width: 100%; max-width: 220px; padding: 0 16px; box-sizing: border-box; } input:focus-visible { outline: 2px solid var(--ink); } .ask button:disabled { opacity: .45; } .ask button { min-height: 48px; padding: 0 24px; border-radius: 24px; font-weight: 600; }
.narrow .plans li { grid-template-columns: 1fr max-content; padding: 8px 0; } .narrow .plans li .name { grid-column: 1; } .narrow .plans li .link { grid-column: 2; grid-row: 1; } .narrow .worth { grid-column: 1 / -1; } .narrow .worth:empty { display: none; } .narrow .plans li > b { grid-column: 1 / -1; text-align: left; margin-top: 4px; } .narrow .plans li .how { grid-column: 1 / -1; margin-top: 4px; }
.worth { position: relative; height: 18px; } .worth i, .worth b { position: absolute; inset: 0 auto 0 0; border-radius: 6px; background: var(--c2); } .worth b { background: var(--ink); min-width: 4px; border-radius: 6px 0 0 6px; }
.deeper { display: grid; justify-items: start; gap: 4px; margin-top: 44px; } .deeper .link { min-height: 44px; text-align: left; }
.tools article { display: grid; grid-template-columns: 176px 1fr 250px 170px; align-items: center; gap: 2px 20px; margin-top: 22px; } .tools b { font-size: 19px; font-weight: 600; text-align: right; } .tools article > span { color: var(--muted); font-size: 19px; text-align: right; } .tools .how { grid-column: 2 / -1; margin: 0; } .tools .track i { background: var(--c0); }
.kinds article { display: grid; grid-template-columns: 236px 1fr; gap: 0 20px; } .kinds article h3 { font-size: 19px; line-height: 32px; } .kinds li { display: grid; grid-template-columns: 130px 1fr 130px 130px; align-items: center; gap: 0 18px; min-height: 32px; } .kinds .track i { background: var(--c6); } .kinds b { font-weight: 600; text-align: right; } .kinds small { font-size: 17px; color: var(--muted); text-align: right; } .kinds > .how { margin-top: 24px; max-width: 44em; }
.narrow .tools article { grid-template-columns: 1fr max-content; } .narrow .tools article h3 { grid-column: 1 / -1; } .narrow .tools .track, .narrow .tools .how { grid-column: 1 / -1; } .narrow .tools b { text-align: left; } .narrow .kinds article { grid-template-columns: 1fr; } .narrow .kinds li { grid-template-columns: 1fr max-content; padding: 5px 0; } .narrow .kinds .track { grid-column: 1 / -1; grid-row: 2; } .narrow .kinds small { grid-column: 1 / -1; text-align: left; } .narrow .plans .answer { font-size: 27px; } .narrow .do button { padding: 0 22px; }
.first { display: grid; grid-template-columns: minmax(max-content, 1fr) minmax(0, max-content); align-items: baseline; margin: 44px 0 40px; gap: 0 40px; } .hours { font-size: 40px; font-weight: 560; letter-spacing: -.025em; line-height: 1; white-space: nowrap; } .hours b { font-size: 168px; font-weight: 640; letter-spacing: -.055em; line-height: .92; margin-right: .02em; }
.within { grid-column: 1; font-size: 27px; letter-spacing: -.015em; line-height: 36px; margin-top: 24px; } .within span { display: block; color: var(--muted); } .within b { display: block; font-weight: 600; } .cost { grid-column: 2; grid-row: 1 / span 2; align-self: end; display: grid; justify-items: end; text-align: right; } .cost b { font-size: 46px; font-weight: 600; letter-spacing: -.035em; line-height: 1; } .cost span { color: var(--muted); margin-top: 4px; line-height: 24px; } .cost .paid { margin-top: 18px; }
.narrow .first { grid-template-columns: 1fr; } .hours span { white-space: nowrap; } .narrow .hours { font-size: 23px; white-space: normal; } .narrow .hours b { font-size: 80px; } .narrow .within { font-size: 19px; margin-top: 14px; } .narrow .cost { grid-column: 1; grid-row: auto; justify-items: start; text-align: left; margin-top: 26px; } .narrow .cost b { font-size: 36px; }
.stream { position: relative; } svg { display: block; overflow: visible; } svg text { font-size: 15px; fill: var(--muted); }
.area { fill: var(--t); stroke: var(--gap); stroke-width: 2; } .crest { fill: none; stroke: color-mix(in oklab, var(--t) 62%, var(--crest)); stroke-width: 1.5; } .fine .area { stroke-width: 1; } .fine .crest { stroke-width: 1; } .flow g, .row, .marks i { transition: opacity .3s; } .flow .dim { opacity: .16; } .marks .dim { opacity: .2; }
.peak circle { fill: var(--ink); } .peak text { fill: var(--ink); font-size: 17px; font-weight: 600; } .floor { fill: var(--paper); } .here { fill: var(--ink); opacity: .14; }
.over { position: absolute; inset: 0; outline: 0; border-radius: 6px; } .over:focus-visible, button:focus-visible, .list:focus-visible { outline: 2px solid var(--ink); outline-offset: 5px; border-radius: 6px; }
.tip { position: absolute; z-index: 2; top: 0; min-width: 190px; padding: 12px 16px; border-radius: 12px; background: var(--gap); box-shadow: 0 14px 40px -10px #0008; pointer-events: none; font-size: 15px; } .tip b { display: block; font-size: 20px; font-weight: 620; } .tip small { display: block; font-size: 15px; color: var(--muted); margin-bottom: 6px; } .tip span { display: flex; align-items: center; gap: 9px; line-height: 23px; } .tip em { margin-left: auto; padding-left: 20px; } .key { width: 10px; height: 10px; border-radius: 3px; background: var(--t); }
.from { color: var(--muted); margin-top: 10px; }
.projects { margin-top: 52px; } .heads, .row > button { display: grid; grid-template-columns: 176px 1fr 92px 108px 206px; align-items: center; gap: 0 20px; width: 100%; } .heads { color: var(--muted); padding-bottom: 8px; } .heads span:nth-child(1) { grid-column: 1 / 3; } .heads span:nth-child(2), .heads span:nth-child(3), .time, .price { text-align: right; } .heads span:nth-child(4), .out { padding-left: 14px; }
.row > button { min-height: 62px; } .row.quiet { opacity: .5; } .name { font-size: 21px; font-weight: 600; letter-spacing: -.012em; } .track i { display: block; height: 14px; border-radius: 0 4px 4px 0; background: var(--t); transform-origin: 0 50%; transition: width .8s; }
.time { font-size: 29px; font-weight: 620; letter-spacing: -.025em; } .price { color: var(--muted); font-size: 19px; } .out { font-size: 17px; } .unknown { color: var(--muted); }
.narrow .heads { display: none; } .narrow .row > button { grid-template-columns: 1fr max-content max-content; padding: 13px 0; gap: 6px 14px; } .narrow .track { grid-column: 1 / -1; grid-row: 2; } .narrow .out { grid-column: 1 / -1; padding: 0; }
.more { padding: 4px 0 34px; } .more > p { color: var(--muted); margin-bottom: 18px; } h3 { font-size: 17px; font-weight: 600; margin: 22px 0 4px; } ol { list-style: none; } .more li { display: grid; grid-template-columns: 1fr max-content 84px; gap: 20px; padding: 6px 0; } .more li b { font-weight: 600; } .more small { font-size: 17px; color: var(--muted); text-align: right; } .more .how { margin: 16px 0 0; }
.proof { display: grid; grid-template-columns: 1fr 1fr; gap: 40px 56px; margin-top: 64px; } .narrow .proof { grid-template-columns: 1fr; } .big { font-size: 25px; font-weight: 560; letter-spacing: -.015em; line-height: 1; } .big b { font-size: 72px; font-weight: 620; letter-spacing: -.045em; margin-right: .06em; } .how { color: var(--muted); margin-top: 10px; }
.marks { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 20px; } .marks i { width: 15px; height: 15px; border-radius: 4px; background: var(--t); } .unproven { margin-top: 34px; color: var(--muted); font-size: 19px; } footer { display: grid; gap: 8px; margin-top: 76px; font-size: 15px; color: var(--muted); }
.list { margin-top: 8px; user-select: text; } table { border-collapse: collapse; width: 100%; margin-bottom: 36px; } th, td { text-align: right; padding: 9px 0 9px 20px; font-weight: 400; } thead th { color: var(--muted); } tbody tr:nth-child(odd) { background: var(--soft); } th:first-child { text-align: left; padding-left: 0; } tbody th { font-weight: 600; }
.none { font-size: 27px; color: var(--muted); padding: 60px 0; }
.wait .flow { clip-path: inset(-20px 100% -2px 0); } .wait .peak, .wait .row, .wait .proof, .wait .unproven, .wait .marks i { opacity: 0; } .wait .track i { transform: scaleX(0); }
.come .flow { animation: pass 2.6s cubic-bezier(.33, 0, .2, 1) backwards; } .come .peak { animation: come .6s 2.3s backwards; } .come .row, .come .proof, .come .unproven { animation: come .7s var(--at) backwards; } .come .track i { animation: grow 1.1s var(--at) cubic-bezier(.2, .7, .2, 1) backwards; } .come .marks i { animation: come .35s calc(var(--at) + .2s + var(--i) * 22ms) backwards; }
@keyframes pass { from { clip-path: inset(-20px 100% -2px 0); } to { clip-path: inset(-20px -4px -2px 0); } } @keyframes come { from { opacity: 0; } } @keyframes grow { from { transform: scaleX(0); } }
@media (hover: hover) { .spans button:hover, .as:hover { color: var(--ink); } .row > button:hover .name { opacity: .7; } .link:hover { opacity: .7; } }
`;

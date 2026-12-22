/** Mission control: the machines of the person's Arca (bridge/fleet-watch.mjs), and the one picked among them. */
import { useRef, useState, useSyncExternalStore } from "react";
import { pack } from "./pack";

type Reading = { t: number; cpu: number | null; memory: number | null };
type Problem = { level: "warning" | "critical"; text: string; detail: string };
type Box = { name: string; project: string; busy: number | null };
type Machine = { id: string; name: string; here: boolean } & ({ ok: false } | {
  ok: true;
  cpu: { percent: number | null; at_least: boolean; threads: number | null; temp: number | null };
  memory: { used: number | null; total: number | null; percent: number | null };
  network: { down: number | null; up: number | null } | null;
  watts: number | null;
  pools: { name: string; free: number; total: number; percent: number }[];
  boxes: Box[]; stopped: number; problems: Problem[]; history: Reading[];
});
type Up = Extract<Machine, { ok: true }>;
type Fleet = { every: number; machines: Machine[] };
type Program = { name: string; project: string | null; count: number; cpu: number; memory: number };
type Server = { every: number; problems: { level: Problem["level"]; id: string; title: string; detail: string }[]; programs: Program[] | null; agents: { working: number; blocked: number; waiting: number } | null };

/** One reading per page for everyone who shows it, taken only while it is shown and the page is in sight. */
function live<T extends { every: number }>(url: (old: T | null) => string, join: (old: T | null, now: T) => T = (_, now) => now) {
  let view: { now: T | null; lost: boolean } = { now: null, lost: false };
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchers = new Set<() => void>();
  async function read() {
    clearTimeout(timer);
    if (!watchers.size || document.hidden) return;
    try {
      const got = (await (await fetch(url(view.now), { cache: "no-store" })).json()) as T & { ok?: boolean };
      if (!got.ok) throw new Error("no reading");
      view = { now: join(view.now, got), lost: false };
    } catch { view = { ...view, lost: true }; }
    watchers.forEach((f) => f());
    clearTimeout(timer);
    timer = setTimeout(read, view.now?.every ?? 5000);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void read(); });
  const subscribe = (f: () => void) => { watchers.add(f); if (watchers.size === 1) void read(); return () => { watchers.delete(f); }; };
  return () => useSyncExternalStore(subscribe, () => view);
}
const up = (m: Machine): m is Up => m.ok;
const lastOf = (f: Fleet | null) => Math.max(0, ...(f?.machines ?? []).filter(up).map((m) => m.history.at(-1)?.t ?? 0));
const useFleet = live<Fleet>((old) => `/api/fleet?since=${lastOf(old)}`, (old, now) => ({
  ...now,
  machines: now.machines.map((m) => {
    const was = old?.machines.find((o) => o.id === m.id);
    return m.ok ? { ...m, history: [...(was?.ok ? was.history : []), ...m.history].slice(-400) } : m;
  }),
}));
const useServer = live<Server>(() => `/api/server?since=${Date.now()}`);

// ---- Which machine is picked: both cards know ----
let picked: string | null = null;
const pickers = new Set<() => void>();
const pick = (id: string) => { picked = id; pickers.forEach((f) => f()); };
const usePicked = () => useSyncExternalStore((f) => { pickers.add(f); return () => { pickers.delete(f); }; }, () => picked);
const chosen = (machines: Machine[], id: string | null) => machines.find((m) => m.id === id) ?? machines.find((m) => m.here) ?? machines[0];

const GB = 1024 ** 3;
const gb = (n: number) => (n >= 10 * GB ? `${Math.round(n / GB)} GB` : n >= GB ? `${(n / GB).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);
const room = (n: number) => (n >= 1024 * GB ? `${(n / 1024 / GB).toFixed(1)} TB` : gb(n));
const threads = (n: number) => (n < 0.05 ? "idle" : `${n.toFixed(1)} ${n >= 0.95 && n < 1.05 ? "thread" : "threads"}`);
const cpuOf = (m: Up) => (m.cpu.percent === null ? "–" : `${Math.round(m.cpu.percent)}%${m.cpu.at_least ? "+" : ""}`);

// ---- The planets ----
const TAU = Math.PI * 2;
/** Part of a circle, from the top, with the clock. */
function Arc({ r, part, kind }: { r: number; part: number | null; kind: "cpu" | "memory" }) {
  const round = TAU * r;
  return (
    <g data-kind={kind} transform="rotate(-90)">
      <circle className="fl-track" r={r} />
      {part !== null && part > 0 && <circle className="fl-arc" r={r} strokeDasharray={`${Math.max(1, (round * Math.min(100, part)) / 100)} ${round}`} />}
    </g>
  );
}
/** How busy, in five steps, so that a planet changes only when something really changed. */
const STEPS = [0.05, 0.5, 2, 8];
const stepOf = (busy: number | null) => (busy === null ? 0 : STEPS.filter((s) => busy >= s).length);
const SIZES = [1, 1.35, 1.9, 2.8, 4.2];
const keyOf = (b: Box) => `${b.project}/${b.name}`;

function Planet({ m, x, y, r, on, tell }: { m: Machine; x: number; y: number; r: number; on: boolean; tell: (t: { x: number; y: number; name: string; say: string } | null) => void }) {
  // Colours follow every reading. Places and sizes change at most once a minute, so that a planet stays calm.
  const boxes = up(m) ? m.boxes : [];
  const plan = useRef({ who: "", at: 0, order: new Map<string, number>(), spots: [] as ReturnType<typeof pack> });
  const who = `${r.toFixed(0)} ${boxes.map(keyOf).sort().join(" ")}`;
  if (plan.current.who !== who || Date.now() - plan.current.at > 60_000) {
    const order = [...boxes].sort((a, b) => stepOf(b.busy) - stepOf(a.busy) || a.name.localeCompare(b.name));
    plan.current = { who, at: Date.now(), order: new Map(order.map((b, i) => [keyOf(b), i])), spots: pack(order.map((b) => SIZES[stepOf(b.busy)]!), r - 24, 15) };
  }
  const worst = up(m) ? m.problems[0] : undefined;
  const say = !up(m) ? "not answering" : `${cpuOf(m)} processor, ${m.memory.percent === null ? "memory unknown" : `${Math.round(m.memory.percent)}% memory`}, ${m.boxes.length} virtual machines${worst ? `, ${worst.text}` : ""}`;
  return (
    <g className="fl-planet" data-on={on || undefined} data-off={!m.ok || undefined} transform={`translate(${x} ${y})`} role="button" tabIndex={0} aria-pressed={on} aria-label={`${m.name}: ${say}`}
      onClick={() => pick(m.id)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(m.id); } }}>
      <circle className="fl-halo" r={r + 11} />
      <circle className="fl-body" r={r - 13} />
      {up(m) && <><Arc r={r} part={m.cpu.percent} kind="cpu" /><Arc r={r - 9} part={m.memory.percent} kind="memory" /></>}
      {boxes.map((b) => {
        const s = plan.current.spots[plan.current.order.get(keyOf(b))!]!;
        return (
          <g key={keyOf(b)} className="fl-box" data-step={b.busy === null ? "none" : stepOf(b.busy)} style={{ transform: `translate(${s.x}px, ${s.y}px)` }}
            onPointerEnter={() => tell({ x: x + s.x, y: y + s.y - s.r, name: b.name, say: b.busy === null ? "not measured" : threads(b.busy) })} onPointerLeave={() => tell(null)}>
            <circle r={s.r} />
            {s.r > 21 && <text y={4}>{b.name.length * 6.4 > s.r * 1.8 ? `${b.name.slice(0, Math.floor((s.r * 1.8) / 6.4) - 1)}…` : b.name}</text>}
          </g>
        );
      })}
      <g className="fl-words" transform={`translate(0 ${r + 34})`}>
        {m.here && <text className="fl-here" y={-2 * r - 54}>Void is here</text>}
        <text className="fl-name">{m.name}</text>
        <text className="fl-say" y={20}>{up(m) ? <><tspan className="fl-num">{cpuOf(m)}</tspan>{m.memory.total && m.memory.used !== null && <> · <tspan className="fl-num">{gb(m.memory.used).replace(" GB", "")}</tspan> of {gb(m.memory.total)}</>}</> : "not answering"}</text>
        {worst && <g className="fl-worst" data-level={worst.level} transform="translate(0 42)"><rect x={-worst.text.length * 3.6 - 20} y={-14} width={worst.text.length * 7.2 + 40} height={22} rx={11} /><text y={1}>{worst.level === "critical" ? "✕" : "!"}  {worst.text}</text></g>}
      </g>
    </g>
  );
}

export function FleetMap({ children }: { children?: React.ReactNode }) {
  const { now: fleet, lost } = useFleet();
  const id = usePicked();
  const [tip, tell] = useState<{ x: number; y: number; name: string; say: string } | null>(null);
  if (!fleet) return <div className="fl fl-wait">{lost ? "Void cannot reach Arca right now. It keeps trying." : "Asking every machine…"}</div>;
  if (!fleet.machines.length) return <div className="fl fl-wait">Void found no Arca on this computer.</div>;
  // As big as their memory, side by side, the biggest in the middle.
  const most = Math.max(1, ...fleet.machines.map((m) => (up(m) && m.memory.total) || 0));
  const bySize = fleet.machines.map((m) => ({ m, r: up(m) && m.memory.total ? 40 + 92 * Math.sqrt(m.memory.total / most) : 46 })).sort((a, b) => b.r - a.r || a.m.name.localeCompare(b.m.name));
  const row: typeof bySize = [];
  bySize.forEach((p, i) => { if (i % 2) row.push(p); else row.unshift(p); });
  const wide = row.reduce((a, p) => a + Math.max(150, 2 * p.r), 0), gap = Math.max(24, (1170 - wide) / row.length);
  let left = gap / 2;
  const at = row.map((p, i) => { const w = Math.max(150, 2 * p.r), x = left + w / 2; left += w + gap; return { ...p, x, y: 178 + (i % 2 ? 12 : -6) }; });
  const boxes = fleet.machines.filter(up).reduce((a, m) => a + m.boxes.length, 0);
  const on = chosen(fleet.machines, id)?.id;
  return (
    <div className="fl">
      <header>
        <h2>Mission control</h2>
        <p>{fleet.machines.filter(up).length} of {fleet.machines.length} machines answer · {boxes} virtual machines{lost && <b> · no new reading right now</b>}</p>
        <ul className="fl-legend"><li data-kind="cpu">Processor</li><li data-kind="memory">Memory</li><li data-kind="box">Virtual machine, bigger when busier</li></ul>
      </header>
      <svg viewBox={`0 0 ${Math.max(1170, left)} 394`} role="group" aria-label="The machines">
        {at.map((p) => <Planet key={p.m.id} {...p} on={p.m.id === on} tell={tell} />)}
        {tip && <g className="fl-tip" transform={`translate(${tip.x} ${tip.y - 12})`}><rect x={-(tip.name.length + tip.say.length + 2) * 3.7 - 10} y={-19} width={(tip.name.length + tip.say.length + 2) * 7.4 + 20} height={26} rx={8} /><text><tspan>{tip.name}</tspan>{"  "}{tip.say}</text></g>}
      </svg>
      {children}
    </div>
  );
}

// ---- The one picked ----
const LINES = [{ kind: "cpu", name: "Processor" }, { kind: "memory", name: "Memory" }] as const;
function Past({ history }: { history: Reading[] }) {
  const box = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<number | null>(null);
  if (history.length < 2) return <div className="md-past empty">Its line starts here</div>;
  const end = history.at(-1)!.t, start = Math.min(history[0]!.t, end - 120_000);
  const x = (t: number) => (100 * (t - start)) / (end - start), y = (n: number) => 100 - Math.min(100, n);
  const at = on === null ? null : history.reduce((a, h) => (Math.abs(x(h.t) - on) < Math.abs(x(a.t) - on) ? h : a));
  const minutes = Math.round((end - history[0]!.t) / 60_000);
  return (
    <div ref={box} className="md-past" onPointerMove={(e) => { const b = box.current!.getBoundingClientRect(); setOn((100 * (e.clientX - b.left)) / b.width); }} onPointerLeave={() => setOn(null)}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label={`Processor and memory over the last ${Math.max(1, minutes)} minutes`}>
        {[0, 50, 100].map((n) => <path key={n} className="md-grid" d={`M0 ${n}H100`} />)}
        {LINES.map(({ kind }) => {
          const seen = history.filter((h) => h[kind] !== null);
          if (seen.length < 2) return null;
          const d = seen.map((h, i) => `${i ? "L" : "M"}${x(h.t).toFixed(2)} ${y(h[kind]!).toFixed(2)}`).join("");
          return <g key={kind} data-kind={kind}>{kind === "cpu" && <path className="md-area" d={`${d}L100 100L${x(seen[0]!.t).toFixed(2)} 100Z`} />}<path className="md-line" d={d} /></g>;
        })}
        {at && <path className="md-cross" d={`M${x(at.t)} 0V100`} />}
      </svg>
      <span className="md-top">100%</span>
      <span className="md-when">{minutes < 1 ? "just started" : `${minutes} min ago`}</span><span className="md-now">now</span>
      {at && (
        <p className="md-tip" style={x(at.t) > 50 ? { right: `${101 - x(at.t)}%` } : { left: `${x(at.t) + 1}%` }}>
          <b>{new Date(at.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</b>
          {LINES.map(({ kind, name }) => at[kind] !== null && <span key={kind} data-kind={kind}>{name} {Math.round(at[kind]!)}%</span>)}
        </p>
      )}
    </div>
  );
}

type Row = { key: string; name: string; more?: string | null; size: number; say: string };
/** `full`: how much fills a bar, when that is not just the longest one. */
function Bars({ title, rows, none, full = 0.001, kind = "cpu" }: { title: string; rows: Row[]; none: string; full?: number; kind?: "cpu" | "memory" }) {
  const most = Math.max(full, ...rows.map((r) => r.size));
  return (
    <section>
      <h3>{title}</h3>
      {rows.length === 0 ? <p className="md-none">{none}</p> : (
        <ol className="md-bars" data-kind={kind}>{rows.map((r) => <li key={r.key}><i style={{ width: `${Math.max(0.6, (100 * r.size) / most)}%` }} /><b>{r.name}</b>{r.more && <span>{r.more}</span>}<em>{r.say}</em></li>)}</ol>
      )}
    </section>
  );
}

function Programs() {
  const { now } = useServer();
  const [by, setBy] = useState<"cpu" | "memory">("memory");
  const rows = [...(now?.programs ?? [])].sort((a, b) => b[by] - a[by]).slice(0, 6).map((p) => ({ key: `${p.name} ${p.project}`, name: p.name, more: p.project, size: p[by], say: by === "cpu" ? `${p.cpu.toFixed(1)}%` : gb(p.memory) }));
  return (
    <div className="md-programs">
      <div className="md-by" role="group" aria-label="Order programs by">{(["memory", "cpu"] as const).map((k) => <button key={k} type="button" aria-pressed={by === k} onClick={() => setBy(k)}>{k === "cpu" ? "Processor" : "Memory"}</button>)}</div>
      <Bars title="Programs" rows={rows} none="Measuring…" kind={by} />
    </div>
  );
}

function Problems({ m, more = [], ask }: { m: Up; more?: Problem[]; ask: (text: string) => Promise<void> }) {
  const [asked, setAsked] = useState("");
  const all = [...m.problems, ...more];
  if (!all.length) return null;
  return (
    <div className="md-problems">
      {all.map((p) => {
        const what = `${m.name}: ${p.text}. ${p.detail}`;
        return <p key={p.text} className="md-problem" data-level={p.level}><span aria-hidden="true">{p.level === "critical" ? "✕" : "!"}</span><b>{p.text[0]!.toUpperCase() + p.text.slice(1)}</b><small title={p.detail}>{p.detail}</small><button type="button" disabled={asked === what} onClick={() => { setAsked(what); void ask(`Look into this: ${what}`); }}>{asked === what ? "Asked" : "Look into it"}</button></p>;
      })}
    </div>
  );
}
/** Void sees more of the computer it runs on: the services that stopped. */
function ProblemsHere(props: { m: Up; ask: (text: string) => Promise<void> }) {
  const { now } = useServer();
  return <Problems {...props} more={(now?.problems ?? []).filter((p) => p.id.startsWith("service")).map((p) => ({ level: p.level, text: p.title, detail: p.detail }))} />;
}

export function MachineDetail({ ask }: { ask: (text: string) => Promise<void> }) {
  const { now: fleet } = useFleet();
  const id = usePicked();
  const m = fleet && chosen(fleet.machines, id);
  if (!m) return <div className="md md-none">Pick a machine above.</div>;
  if (!up(m)) return <div className="md"><header><h2>{m.name}</h2><p>It does not answer. It may be off, asleep or out of reach. Void keeps asking.</p></header></div>;
  const busiest = [...m.boxes].filter((b) => b.busy !== null).sort((a, b) => b.busy! - a.busy!).slice(0, 6).map((b) => ({ key: `${b.project}/${b.name}`, name: b.name, size: b.busy!, say: threads(b.busy!) }));
  const facts = [m.cpu.threads && `${m.cpu.threads} threads`, m.cpu.temp !== null && `${m.cpu.temp} °C`, m.watts !== null && `${m.watts} W`, `${m.boxes.length} virtual machines running${m.stopped ? `, ${m.stopped} stopped` : ""}`].filter(Boolean).join(" · ");
  return (
    <div className="md">
      <header>
        <h2>{m.name}</h2><p>{facts}</p>
        <dl><div data-kind="cpu"><dt>Processor</dt><dd>{cpuOf(m)}</dd></div><div data-kind="memory"><dt>Memory</dt><dd>{m.memory.percent === null ? "–" : `${Math.round(m.memory.percent)}%`}</dd></div></dl>
      </header>
      {m.here ? <ProblemsHere m={m} ask={ask} /> : <Problems key={m.id} m={m} ask={ask} />}
      <Past key={m.id} history={m.history} />
      <div className="md-halves">
        <Bars title="Busiest virtual machines" rows={busiest} full={1} none={m.boxes.length ? "Not measured in this reading." : "None are running."} />
        {m.here ? <Programs /> : <Bars title="Storage" full={100} rows={m.pools.map((p) => ({ key: p.name, name: p.name, more: `${p.percent}% used`, size: p.percent, say: `${room(p.free)} free` }))} none="Not measured." />}
      </div>
    </div>
  );
}

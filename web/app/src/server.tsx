/** The server that runs Void, live (bridge/server-watch.mjs). Every card of this kind shares one reading. */
import { useRef, useState, useSyncExternalStore } from "react";

type Reading = { t: number; cpu: number; memory: number; gpu: number | null; down: number; up: number };
type Program = { name: string; project: string | null; count: number; cpu: number; memory: number };
type Problem = { level: "warning" | "critical"; id: string; title: string; detail: string };
type Server = {
  host: string; at: number; every: number; uptime: number;
  cpu: { name: string; cores: number; percent: number; temp: number | null; load: number };
  memory: { total: number; used: number; swap_total: number; swap_used: number };
  gpu: { percent: number; temp: number | null; watts: number | null; used: number } | null;
  network: { down: number; up: number };
  drives: { id: string; name: string; model: string; size: number; read: number; write: number; busy: number; filesystems: { path: string; name: string; total: number; free: number; percent: number }[] }[];
  agents: { working: number; blocked: number; waiting: number } | null;
  boxes: { name: string; running: boolean; memory: number }[];
  programs: Program[] | null;
  problems: Problem[];
  history: Reading[];
};
type View = { server: Server | null; lost: boolean };

// ---- One reading for the page, taken only while a card is there and the page is in sight ----
let view: View = { server: null, lost: false };
const watchers = new Set<() => void>();
let timer: ReturnType<typeof setTimeout> | undefined;
async function read() {
  clearTimeout(timer);
  if (!watchers.size || document.hidden) return;
  try {
    const old = view.server?.history ?? [];
    const res = await fetch(`/api/server?since=${old.at(-1)?.t ?? 0}`, { cache: "no-store" });
    const now = (await res.json()) as Server & { ok?: boolean };
    if (!now.ok) throw new Error("no reading");
    view = { server: { ...now, history: [...old, ...now.history].slice(-600) }, lost: false };
  } catch { view = { ...view, lost: true }; }
  watchers.forEach((f) => f());
  clearTimeout(timer);
  timer = setTimeout(read, view.server?.every ?? 3000);
}
document.addEventListener("visibilitychange", () => { if (!document.hidden) void read(); });
const subscribe = (f: () => void) => {
  watchers.add(f);
  if (watchers.size === 1) void read();
  return () => { watchers.delete(f); };
};

// ---- Numbers as people say them ----
const size = (n: number) => (n >= 1024 ** 4 ? `${(n / 1024 ** 4).toFixed(1)} TB` : n >= 10 * 1024 ** 3 ? `${Math.round(n / 1024 ** 3)} GB` : n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`);
const speed = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(n >= 1e7 ? 0 : 1)} MB/s` : n >= 1000 ? `${Math.round(n / 1000)} kB/s` : "0 kB/s");
const lasting = (s: number) => (s >= 172_800 ? `${Math.floor(s / 86_400)} days` : s >= 7200 ? `${Math.floor(s / 3600)} hours` : `${Math.max(1, Math.floor(s / 60))} min`);
const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

type Line = { name: string; tone: 1 | 2; of: (r: Reading) => number };
/** The last half hour. Point at it to read a moment. */
function Trend({ label, history, lines, top, say }: { label: string; history: Reading[]; lines: Line[]; top?: number; say: (n: number) => string }) {
  const box = useRef<HTMLDivElement>(null);
  const [on, setOn] = useState<number | null>(null);
  if (history.length < 2) return <div className="sv-trend empty">Collecting readings</div>;
  const end = history.at(-1)!.t, start = Math.min(history[0]!.t, end - 60_000);
  const max = top ?? Math.max(1000, ...history.flatMap((r) => lines.map((l) => l.of(r)))) * 1.1;
  const x = (r: Reading) => (100 * (r.t - start)) / (end - start), y = (n: number) => 40 - (38 * Math.min(n, max)) / max;
  const path = (l: Line) => history.map((r, i) => `${i ? "L" : "M"}${x(r).toFixed(2)} ${y(l.of(r)).toFixed(2)}`).join("");
  const at = on === null ? null : history.reduce((a, r) => (Math.abs(x(r) - on) < Math.abs(x(a) - on) ? r : a));
  const move = (e: React.PointerEvent) => { const b = box.current!.getBoundingClientRect(); setOn((100 * (e.clientX - b.left)) / b.width); };
  return (
    <div ref={box} className="sv-trend" onPointerMove={move} onPointerLeave={() => setOn(null)}>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`${label}, last ${lasting((end - history[0]!.t) / 1000)}`}>
        <path className="sv-base" d="M0 40H100" />
        {lines.map((l) => (
          <g key={l.name} data-tone={l.tone}>
            {lines.length === 1 && <path className="sv-area" d={`${path(l)}L100 40L${x(history[0]!).toFixed(2)} 40Z`} />}
            <path className="sv-line" d={path(l)} />
          </g>
        ))}
        {at && <path className="sv-cross" d={`M${x(at)} 0V40`} />}
      </svg>
      {at && (
        <div className="sv-tip" style={x(at) > 50 ? { right: `${100 - x(at)}%` } : { left: `${x(at)}%` }}>
          <b>{lines.map((l) => (lines.length > 1 ? `${l.name} ` : "") + say(l.of(at))).join(" · ")}</b> {clock(at.t)}
        </div>
      )}
    </div>
  );
}

function Tile({ name, value, note, children }: { name: string; value: React.ReactNode; note: string; children: React.ReactNode }) {
  return <section className="sv-tile"><h3>{name}</h3><p className="sv-value">{value}</p>{children}<p className="sv-note">{note}</p></section>;
}

function Meter({ percent, level, label }: { percent: number; level: string; label: string }) {
  return <span className="sv-meter" data-level={level} role="meter" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label={label}><i style={{ width: `${Math.min(100, percent)}%` }} /></span>;
}

function Programs({ programs }: { programs: Program[] | null }) {
  const [by, setBy] = useState<"cpu" | "memory">("cpu");
  if (!programs) return <p className="sv-note">Measuring…</p>;
  const rows = [...programs].sort((a, b) => b[by] - a[by]).slice(0, 7);
  const most = Math.max(by === "cpu" ? 5 : 1, ...rows.map((p) => p[by]));
  const head = (key: "cpu" | "memory", text: string) => <th aria-sort={by === key ? "descending" : "none"}><button type="button" onClick={() => setBy(key)}>{text}</button></th>;
  return (
    <table className="sv-programs">
      <thead><tr><th>Program</th><th aria-hidden="true" />{head("cpu", "Processor")}{head("memory", "Memory")}</tr></thead>
      <tbody>
        {rows.map((p) => (
          <tr key={`${p.name} ${p.project}`}>
            <td title={p.count > 1 ? `${p.count} running` : undefined}><b>{p.name}</b>{p.project && <span>{p.project}</span>}</td>
            <td className="sv-bar" aria-hidden="true"><i style={{ width: `${(100 * p[by]) / most}%` }} /></td>
            <td>{p.cpu < 0.1 ? "0" : p.cpu.toFixed(1)}%</td>
            <td>{size(p.memory)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export function ServerMonitor({ ask }: { ask: (text: string) => Promise<void> }) {
  const { server: s, lost } = useSyncExternalStore(subscribe, () => view);
  const [asked, setAsked] = useState<Set<string>>(new Set());
  if (!s) return <div className="sv"><p className="sv-note">{lost ? "Void cannot read this server right now. It keeps trying." : "Reading the server…"}</p></div>;
  const m = s.memory, used = m.total ? (100 * m.used) / m.total : 0;
  const send = (p: Problem) => { setAsked(new Set(asked).add(p.id)); void ask(`Look into this on the server: ${p.title}. ${p.detail}`); };
  return (
    <div className="sv">
      <header>
        <h2>Mission control</h2>
        <p>{s.host} · up {lasting(s.uptime)}{lost && <b> · no new reading since {clock(s.at)}</b>}</p>
      </header>

      {s.problems.length === 0
        ? <p className="sv-fine"><span aria-hidden="true">✓</span> Nothing needs you</p>
        : (
          <ul className="sv-problems" aria-label="Needs attention">
            {s.problems.map((p) => (
              <li key={p.id} data-level={p.level}>
                <span className="sv-mark" role="img" aria-label={p.level === "critical" ? "Critical" : "Warning"}>{p.level === "critical" ? "✕" : "!"}</span>
                <div><b>{p.title}</b>{p.detail && <span>{p.detail}</span>}</div>
                <button type="button" disabled={asked.has(p.id)} onClick={() => send(p)}>{asked.has(p.id) ? "Asked" : "Look into it"}</button>
              </li>
            ))}
          </ul>
        )}

      <div className="sv-tiles">
        <Tile name="Processor" value={<>{Math.round(s.cpu.percent)}%</>} note={`${s.cpu.temp === null ? "" : `${s.cpu.temp} °C · `}${s.cpu.cores} threads`}>
          <Trend label="Processor" history={s.history} top={100} lines={[{ name: "Processor", tone: 1, of: (r) => r.cpu }]} say={(n) => `${Math.round(n)}%`} />
        </Tile>
        <Tile name="Memory" value={<>{Math.round(used)}%</>} note={`${size(m.used)} of ${size(m.total)}${m.swap_used > 1024 ** 3 ? ` · ${size(m.swap_used)} swapped` : ""}`}>
          <Trend label="Memory" history={s.history} top={100} lines={[{ name: "Memory", tone: 1, of: (r) => r.memory }]} say={(n) => `${Math.round(n)}%`} />
        </Tile>
        {s.gpu && (
          <Tile name="Graphics" value={<>{Math.round(s.gpu.percent)}%</>} note={[s.gpu.temp !== null && `${s.gpu.temp} °C`, s.gpu.watts !== null && `${s.gpu.watts} W`, `${size(s.gpu.used)} in use`].filter(Boolean).join(" · ")}>
            <Trend label="Graphics" history={s.history} top={100} lines={[{ name: "Graphics", tone: 1, of: (r) => r.gpu ?? 0 }]} say={(n) => `${Math.round(n)}%`} />
          </Tile>
        )}
        <Tile name="Network" value={<span className="sv-two"><span data-tone="1">↓ {speed(s.network.down)}</span><span data-tone="2">↑ {speed(s.network.up)}</span></span>} note="in and out of this server">
          <Trend label="Network" history={s.history} lines={[{ name: "↓", tone: 1, of: (r) => r.down }, { name: "↑", tone: 2, of: (r) => r.up }]} say={speed} />
        </Tile>
      </div>

      <div className="sv-halves">
        <section><h3>What is using it</h3><Programs programs={s.programs} /></section>
        <section>
          <h3>Drives</h3>
          {s.drives.map((d) => (
            <div key={d.id} className="sv-drive" title={d.model}>
              <p><b>{d.name}</b><span>{d.busy}% busy · reads {speed(d.read)} · writes {speed(d.write)}</span></p>
              {d.filesystems.map((f) => (
                <div key={f.path} className="sv-disk" title={f.path}>
                  <span>{f.name}</span>
                  <Meter percent={f.percent} level={f.percent >= 96 ? "critical" : f.percent >= 90 ? "warning" : "fine"} label={`${f.name} used`} />
                  <span>{f.percent}% · {size(f.free)} free</span>
                </div>
              ))}
            </div>
          ))}
          <h3>Running here</h3>
          <dl className="sv-here">
            {s.agents && <div><dt>Agents</dt><dd>{s.agents.working} working, {s.agents.waiting} waiting{s.agents.blocked > 0 && `, ${s.agents.blocked} stuck`}</dd></div>}
            {s.boxes.length > 0 && <div><dt>Virtual machines</dt><dd title={s.boxes.map((b) => `${b.name}: ${b.running ? size(b.memory) : "stopped"}`).join("\n")}>{count(s.boxes.filter((b) => b.running).length, "running", "running")} of {s.boxes.length}</dd></div>}
          </dl>
        </section>
      </div>
    </div>
  );
}

/** Rows as a chart. It chooses the form itself: columns, bars when the names are long, a line when there are many. */
import { useId, useRef, useState, useLayoutEffect } from "react";
import { chartOf, type Chart as Rows } from "./said";

const nice = (n: number) => { const p = 10 ** Math.floor(Math.log10(Math.abs(n) || 1)); return [1, 2, 2.5, 5, 10].map((m) => m * p).find((m) => m >= Math.abs(n)) ?? n; };
const color = (i: number) => ({ "--c": `var(--oc-${Math.min(i, 2)})` }) as React.CSSProperties;

export function Chart({ text }: { text: string }) {
  const rows = chartOf(text);
  if (!rows) return <pre className="ow-plain">{text}</pre>;
  const { names } = rows, many = rows.rows[0]!.at.length;
  if (many > 3) return <Table rows={rows} />; // more than three lines in one picture are told apart by nobody
  const long = Math.max(...rows.rows.map((r) => r.name.length)), n = rows.rows.length;
  const Form = n > 14 ? Lines : long > 9 || n * many > 16 ? Bars : Columns;
  return (
    <figure className="oc">
      {(many > 1 || names[0]) && <figcaption>{Array.from({ length: many }, (_, i) => <span key={i} style={color(i)}>{many > 1 && <i aria-hidden="true" />}{names[i] ?? `Row ${i + 1}`}</span>)}</figcaption>}
      <div aria-hidden="true"><Form rows={rows} /></div>
      <div className="ow-sr"><Table rows={rows} /></div>
    </figure>
  );
}

function Table({ rows: { names, rows } }: { rows: Rows }) {
  return <table className="oc-table">{names.length > 0 && <thead><tr><th />{names.map((n) => <th key={n} scope="col">{n}</th>)}</tr></thead>}<tbody>{rows.map((r, i) => <tr key={i}><th scope="row">{r.name}</th>{r.at.map((v, j) => <td key={j}>{v.said}</td>)}</tr>)}</tbody></table>;
}

const spanOf = ({ rows }: Rows) => { const all = rows.flatMap((r) => r.at.map((v) => v.n)), lo = Math.min(0, ...all), hi = Math.max(0, ...all); return { lo, size: hi - lo || 1 }; };

function Columns({ rows }: { rows: Rows }) {
  const { lo, size } = spanOf(rows), at = (n: number) => ((n - lo) / size) * 100;
  return (
    <div className="oc-cols" style={{ "--n": rows.rows.length } as React.CSSProperties}>
      {rows.rows.map((r, i) => (
        <div key={i}>
          <div className="oc-up">{r.at.map((v, j) => (
            <span key={j} data-below={v.n < 0 || undefined} style={{ ...color(j), bottom: `${at(Math.min(0, v.n))}%`, height: `${at(Math.abs(v.n) + lo)}%`, left: `calc(${((j + 0.5) / r.at.length) * 100}%)` }}><b>{v.said}</b></span>
          ))}</div>
          <small>{r.name}</small>
        </div>
      ))}
    </div>
  );
}

function Bars({ rows }: { rows: Rows }) {
  const { lo, size } = spanOf(rows), at = (n: number) => ((n - lo) / size) * 100;
  return (
    <div className="oc-bars">
      {rows.rows.map((r, i) => (
        <div key={i}><span>{r.name}</span><div>{r.at.map((v, j) => <p key={j}><i style={{ ...color(j), marginLeft: `${at(Math.min(0, v.n)) * 0.82}%`, width: `${at(Math.abs(v.n) + lo) * 0.82}%` }} /><b>{v.said}</b></p>)}</div></div>
      ))}
    </div>
  );
}

function Lines({ rows: { rows, names } }: { rows: Rows }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(560), [on, setOn] = useState<number | null>(null), id = useId();
  useLayoutEffect(() => { const s = new ResizeObserver(([e]) => setW(Math.max(200, e!.contentRect.width))); s.observe(box.current!); return () => s.disconnect(); }, []);
  const all = rows.flatMap((r) => r.at.map((v) => v.n)), top = nice(Math.max(...all, 0)), low = Math.min(0, ...all) && -nice(Math.min(...all)), H = 180, L = 44, R = 12, T = 12;
  const x = (i: number) => L + (i / (rows.length - 1)) * (w - L - R), y = (n: number) => T + (1 - (n - low) / (top - low || 1)) * (H - T);
  const ticks = [low, (low + top) / 2, top], few = [0, Math.floor((rows.length - 1) / 2), rows.length - 1];
  return (
    <div ref={box} className="oc-lines" onPointerLeave={() => setOn(null)} onPointerMove={(e) => { const r = box.current!.getBoundingClientRect(); setOn(Math.max(0, Math.min(rows.length - 1, Math.round(((e.clientX - r.left - L) / (w - L - R)) * (rows.length - 1))))); }}>
      <svg width={w} height={H + 24} aria-labelledby={id}>
        {ticks.map((t) => <g key={t}><path className="oc-grid" d={`M${L} ${y(t)}H${w - R}`} /><text x={L - 8} y={y(t) + 4} textAnchor="end">{t.toLocaleString("en")}</text></g>)}
        {few.map((i, n) => <text key={i} x={x(i)} y={H + 20} textAnchor={(["start", "middle", "end"] as const)[n]}>{rows[i]!.name}</text>)}
        {on !== null && <path className="oc-on" d={`M${x(on)} ${T}V${H}`} />}
        {rows[0]!.at.map((_, j) => <g key={j} style={color(j)}><path className="oc-line" d={rows.map((r, i) => `${i ? "L" : "M"}${x(i).toFixed(1)} ${y(r.at[j]!.n).toFixed(1)}`).join("")} /><circle cx={x(on ?? rows.length - 1)} cy={y(rows[on ?? rows.length - 1]!.at[j]!.n)} r="4.5" /></g>)}
      </svg>
      {on !== null && <p style={{ left: Math.min(Math.max(x(on), 70), w - 70) }}><b>{rows[on]!.name}</b>{rows[on]!.at.map((v, j) => <span key={j} style={color(j)}><i />{v.said}{names[j] && !v.said.endsWith(names[j]!) ? ` ${names[j]}` : ""}</span>)}</p>}
    </div>
  );
}

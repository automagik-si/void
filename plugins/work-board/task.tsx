import { useThing } from "void";

// What is this, what will you get, what happens now. The title and the results are the copilot's promise; everything else is
// what the agent really did or said. When there is nothing to say, nothing is said.
const mins = (ms: number) => { const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };

export default function Face() {
  const { me, view, live } = useThing();
  const d = me.data as any, a = (live as any)?.agents?.[0];
  const results: any[] = d.results ?? [];
  const checked = results.filter((r) => r.state === "checked").length;
  const over = Boolean(a?.ended_at), fell = a?.state === "failed" || a?.state === "stopped", done = results.length > 0 && checked === results.length;
  // A card Void made by itself (cards.mjs) has nobody checking it: it says how its agent ended, with a sentence of its report.
  const state = done ? "Done" : !a ? (d.auto ? "Not running any more" : "No agent on this") : fell ? "Stopped" : over ? (d.auto ? "Finished" : "Agent finished, Claude is checking") : a.state === "quiet" ? "Quiet for a while" : "Working";
  const words = over ? (d.auto ? d.note ?? "" : "") : a?.now ?? "";
  const left = !a || over ? "" : /longer/i.test(a.estimate?.words ?? "") ? "longer than usual" : (a.estimate?.words ?? "").replace(/ more$/, " left");
  const line = [a?.started_at && mins(Date.parse(a.last_at ?? a.started_at) - Date.parse(a.started_at)), left, a?.cost_usd != null && `$${a.cost_usd.toFixed(2)}`].filter(Boolean).join(" · ");
  const go = view.day ? "#177a4b" : "#6fdca4", wait = view.day ? "#b4531a" : "#ffb07a";
  return (
    <main>
      <style>{`main { padding: 20px 24px 20px; border-radius: 18px; background: var(--paper); color: var(--ink); font-family: var(--sans) }
        .top { display: flex; justify-content: space-between; gap: 16px; font-size: 14px; color: var(--muted) } .top b { font-weight: 600; color: ${fell ? "#c23a4d" : over && !done ? wait : go} }
        h1 { margin: 8px 0 14px; font-size: 26px; line-height: 1.2; font-weight: 600; letter-spacing: -.015em }
        h2 { margin: 0 0 4px; font-size: 14px; font-weight: 600; color: var(--muted) }
        ul { list-style: none; margin: 0; padding: 0 } li { display: grid; grid-template-columns: 26px 1fr; padding: 5px 0; font-size: 17px; line-height: 1.35 }
        li i { width: 13px; height: 13px; margin-top: 5px; border-radius: 50%; box-sizing: border-box; border: 2px solid var(--muted) }
        li.shown i { border-color: ${wait}; background: linear-gradient(90deg, ${wait} 50%, transparent 50%) } li.checked i { border-color: ${go}; background: ${go} }
        li small { display: block; font-size: 13px; color: ${wait} } li.checked small { color: ${go} }
        .say { margin: 14px 0 0; padding-top: 12px; border-top: 1px solid var(--edge); font-size: 15px; line-height: 1.45 } .say span { display: block; font-size: 13px; color: var(--muted) }`}</style>
      <div className="top"><b>{state}</b><span>{line}</span></div>
      <h1>{String(d.title ?? "")}</h1>
      {results.length > 0 && <h2>What you will get</h2>}
      <ul>{results.map((r, i) => <li key={i} className={r.state}><i /><span>{r.text}{(r.note || r.state !== "open") && <small>{r.note || (r.state === "shown" ? "Ready, Claude is checking it" : "Checked")}</small>}</span></li>)}</ul>
      {words && <p className="say"><span>The agent says</span>{words}</p>}
    </main>
  );
}

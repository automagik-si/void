/**
 * The crew card: the copilot's own subagents (GET /api/crew, bridge/crew.mjs) and the purposes purposes.js holds,
 * each as a small ship. A press on one opens a large panel: what it builds, live, and what it says about it.
 */
import { useEffect, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { createPortal } from "react-dom";
import { createRoot } from "react-dom/client";
import { LivePage } from "./live-page";
import { PlainMarkdown } from "./markdown";

type Step = { title: string; state: string };
type Estimate = { low_ms: number; high_ms: number; words: string; why: string };
export type Agent = {
  id: string; title: string; type: string | null; model: string | null; state: string; started_at: string; ended_at: string | null; last_at: string;
  doing: string; tool_calls: number; steps: Step[]; preview_url: string | null; estimate: Estimate | null; report: string | null;
  checks?: { run: number; failed: number; last_failed: boolean };
  talk?: Exchange[];
};
/** What reached an agent by message, or is on its way, and what it said after. */
export type Exchange = { at: string; words: string; said: string; from: "you" | "copilot"; delivered: boolean };
export type Purpose = {
  id: string; goal: string; title?: string; status: string; stage?: string; doing?: string; question?: string; result?: string;
  checks?: { done: number; total: number; failed: number } | null;
  agent?: { id?: string; name?: string; color?: string; model_name?: string };
  work?: { steps?: Step[] };
  created_at?: string; started_at?: string; ended_at?: string;
};
export type CrewHost = {
  read(): Purpose[];
  watch(tell: () => void): () => void;
  join(host: HTMLElement): () => void;
  controls(id: string, into: HTMLElement): () => void;
};

const WORDS: Record<string, string> = { idea: "Idea", starting: "Starting", working: "Working", quiet: "Quiet", waiting: "Needs your answer", checking: "Being checked", done: "Done", expired: "Time ran out", stopped: "Stopped", failed: "Failed" };
// Who needs the person comes first, then who is at work, then what waits to start; the ended are last.
const RANK: Record<string, number> = { waiting: 0, starting: 1, working: 1, checking: 1, quiet: 1.5, idea: 2 };
const rank = (state: string) => RANK[state] ?? 3;
const RUNNING = new Set(["starting", "working", "quiet", "waiting"]);

function duration(ms: number) {
  const min = Math.round(ms / 60_000);
  if (!(min >= 1)) return "under a minute";
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h${min % 60 ? ` ${min % 60} min` : ""}`;
}

/** "claude-sonnet-5-6" reads as "Sonnet 5.6"; any other name stays as it is. */
const modelName = (id: string) => {
  const [, family, major, minor] = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?/.exec(id) ?? [];
  return family ? `${family[0]!.toUpperCase()}${family.slice(1)} ${major}${minor ? `.${minor}` : ""}` : id;
};

type Source = {
  key: string; id: string; purpose: boolean; state: string; name: string; on: string; steps: Step[]; model: string; kind: string; color: string | null;
  program: string; started: string | undefined; ended: string | null | undefined; url: string | null; estimate: Estimate | null; report: string; question: string;
  checks: Purpose["checks"]; talk: Exchange[];
};
const ofAgent = (a: Agent): Source => ({
  key: `agent:${a.id}`, id: a.id, purpose: false, state: a.state, name: a.title, on: a.doing, steps: a.steps, model: modelName(a.model || ""), kind: a.type || "",
  color: null, // the copilot's own crew wears its colours
  program: "claude", started: a.started_at, ended: a.ended_at, url: a.preview_url, estimate: a.estimate, report: a.report || "", question: "", checks: null, talk: a.talk ?? [],
});
function ofPurpose(p: Purpose): Source {
  const state = p.stage === "checking" && !RUNNING.has(p.status) ? "checking" : p.status;
  const steps = p.work?.steps ?? [];
  const step = (steps.find((s) => s.state === "active") ?? steps.find((s) => s.state !== "done"))?.title;
  const on = state === "waiting" ? p.question
    : state === "working" || state === "starting" ? step ?? p.doing ?? (state === "starting" ? "Getting ready" : "")
    : state === "idea" ? "Not started" : state === "checking" && p.checks?.failed ? `${p.checks.failed} failed` : "";
  return {
    key: `purpose:${p.id}`, id: p.id, purpose: true, state, name: p.title || p.goal, on: on || "", steps, model: modelName(p.agent?.model_name || ""), kind: "purpose",
    color: /^#[0-9a-f]{3,8}$/i.test(p.agent?.color ?? "") ? p.agent!.color! : "#8a8f9e",
    program: p.agent?.id === "codex" ? "codex" : "claude",
    started: state === "idea" ? undefined : p.started_at || p.created_at, ended: p.ended_at, url: null, estimate: null,
    report: p.result || "", question: state === "waiting" ? p.question || "" : "", checks: state === "checking" ? p.checks : null, talk: [],
  };
}

export function crewOf(agents: Agent[], purposes: Purpose[], now = Date.now()) {
  // A purpose that is live in Void has nothing left to watch.
  return [...agents.map(ofAgent), ...purposes.filter((p) => p.stage !== "live").map(ofPurpose)].map((s) => {
    const far = s.checks ? { done: s.checks.done, total: s.checks.total, unit: "checks" }
      : s.steps.length ? { done: s.steps.filter((x) => x.state === "done").length, total: s.steps.length, unit: "steps" } : null;
    const word = WORDS[s.state] ?? s.state;
    const count = far ? `${far.done} of ${far.total} ${far.unit}` : "";
    const time = s.started ? `${RUNNING.has(s.state) ? "for" : "took"} ${duration((RUNNING.has(s.state) ? now : Date.parse(s.ended || "") || now) - Date.parse(s.started))}` : "";
    const guess = RUNNING.has(s.state) ? s.estimate?.words || "" : "";
    return {
      ...s, word, count, time, guess,
      part: far && far.total > 0 ? Math.min(1, far.done / far.total) : null,
      picture: `/matrix/ships/${s.program}.png`, // as purposes.js draws their arrows
      label: [`${word}: ${s.name}`, s.on, count, guess, s.model].filter(Boolean).join(", "),
    };
  }).sort((a, b) => rank(a.state) - rank(b.state));
}
export type Ship = ReturnType<typeof crewOf>[number];

/** One line that says how they stand. */
function tally(crew: Ship[]) {
  const by = [0, 0, 0, 0];
  for (const one of crew) by[Math.floor(rank(one.state))]!++;
  return [`${by[0]} ${by[0] === 1 ? "needs" : "need"} your answer`, `${by[1]} at work`, `${by[2]} ${by[2] === 1 ? "idea" : "ideas"}`, `${by[3]} ended`]
    .filter((_, i) => by[i]).join(" · ");
}

export function CrewView({ title, crew, note = "", open, onOpen, ref }: {
  title?: string; crew: Ship[]; note?: string; open: string | null; onOpen: (key: string) => void; ref?: Ref<HTMLDivElement>;
}) {
  return (
    <div ref={ref} className="cr">
      <header>
        <h2>{title || "Crew"}</h2>
        <p>{tally(crew)}</p>
      </header>
      {note && <p className="cr-none">{note}</p>}
      {!note && crew.length === 0 && <p className="cr-none">Nobody is working right now.</p>}
      <ul>
        {crew.map((one) => (
          <li key={one.key}>
            <button type="button" className="cr-one" data-state={one.state} aria-haspopup="dialog" aria-expanded={open === one.key} aria-label={one.label} onClick={() => onOpen(one.key)}>
              <span className="cr-ship" style={{ "--agent": one.color } as React.CSSProperties}>
                <img src={one.picture} alt="" draggable={false} />
                {one.color && <i style={{ maskImage: `url(${one.picture})` }} />}
              </span>
              <span className="cr-name">{one.name}</span>
              <span className="cr-state">{one.word}</span>
              {one.on && <span className="cr-on">{one.on}</span>}
              <span className="cr-far">
                {one.part !== null && <span className="cr-bar"><i style={{ width: `${Math.round(one.part * 100)}%` }} /></span>}
                <span>{one.count || one.time}</span>
                {one.guess && <span>{one.guess}</span>}
                {one.model && <span className="cr-model">{one.model}</span>}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** The conversation with one agent. The words go to the copilot, which passes them on. */
function Talk({ ship }: { ship: Ship }) {
  const [words, setWords] = useState("");
  const [sending, setSending] = useState(false);
  const [failed, setFailed] = useState("");
  const last = useRef<HTMLLIElement>(null);
  const news = JSON.stringify(ship.talk.at(-1) ?? null);
  const seen = useRef(news);
  useEffect(() => {
    if (seen.current !== news) last.current?.scrollIntoView({ block: "nearest" });
    seen.current = news;
  }, [news]);
  async function send(e: React.FormEvent) {
    e.preventDefault();
    const text = words.trim();
    if (!text || sending) return;
    setSending(true);
    setFailed("");
    try {
      const r = await fetch("/api/copilot/message", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text, agent: ship.id }) });
      const d = await r.json();
      if (!d.ok) throw new Error(d.message || (r.status === 403 ? "Only the owner can talk to agents." : "It was not sent."));
      setWords("");
      await readAgents();
    } catch (err) { setFailed(err instanceof Error && err.message ? err.message : "It was not sent."); }
    setSending(false);
  }
  return (
    <section className="cr-talk">
      {ship.talk.length > 0 && (
        <ol aria-live="polite">
          {ship.talk.map((t, i) => (
            <li key={`${t.at}:${i}`} ref={i === ship.talk.length - 1 ? last : null}>
              <p className="cr-about">{t.from === "you" ? "You" : "Your copilot"} · {t.delivered ? "delivered" : "on its way"}</p>
              <p className="cr-words">{t.words}</p>
              {t.said && <div className="vc cr-said"><PlainMarkdown text={t.said} /></div>}
            </li>
          ))}
        </ol>
      )}
      <form onSubmit={send}>
        <label>
          Talk to {ship.name}
          <input value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" />
        </label>
        <button type="submit" disabled={sending || !words.trim()}>Send</button>
      </form>
      {failed && <p className="cr-failed" role="alert">{failed}</p>}
    </section>
  );
}

const MARKS: Record<string, [string, string]> = { done: ["✓", "Done"], active: ["●", "In progress"], todo: ["○", "To do"] };

/** The panel's words and page. Everything an agent wrote goes in as text or markdown, never as HTML. */
export function PeekView({ ship, onClose, controls }: { ship: Ship; onClose: () => void; controls?: Ref<HTMLDivElement> }) {
  return (
    <div className={ship.url ? "cr-open" : "cr-open words"}>
      <aside data-state={ship.state}>
        <button type="button" className="cr-close" aria-label="Close" onClick={onClose}>×</button>
        <h2>{ship.name}</h2>
        <p className="cr-state">{ship.word}</p>
        <p className="cr-about">{[ship.kind, ship.model, ship.time].filter(Boolean).join(" · ")}</p>
        {ship.guess && <section><h3>Still to go</h3><p className="cr-guess">{ship.guess}</p><p className="cr-about">{ship.estimate!.why}</p></section>}
        {ship.question && <section><h3>It asks</h3><p className="cr-asks">{ship.question}</p></section>}
        {ship.purpose && <div ref={controls} className="cr-controls" />}
        {ship.steps.length > 0 && (
          <section>
            <h3>{ship.count}</h3>
            <ol className="cr-steps">{ship.steps.map((s, i) => {
              const [mark, say] = MARKS[s.state] ?? MARKS.todo!;
              return <li key={i} data-step={s.state}><span role="img" aria-label={say}>{mark}</span>{s.title}</li>;
            })}</ol>
          </section>
        )}
        {ship.on && !ship.question && <section><h3>Now</h3><p>{ship.on}</p></section>}
        {ship.report && !ship.talk.at(-1)?.said.includes(ship.report) && <section><h3>Its report</h3><div className="vc"><PlainMarkdown text={ship.report} /></div></section>}
        {!ship.purpose && <Talk key={ship.id} ship={ship} />}
      </aside>
      {ship.url && <div className="cr-stage"><LivePage url={ship.url} title={ship.name} /></div>}
    </div>
  );
}

function Peek({ ship, onClose }: { ship: Ship; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controls = useRef<HTMLDivElement>(null);
  useEffect(() => { if (!dialog.current!.open) dialog.current!.showModal(); }, []);
  // A purpose is answered and stopped with its own controls.
  useEffect(() => (ship.purpose ? window.VoidPurposes?.crew?.controls(ship.id, controls.current!) : undefined), [ship.key]);
  // Closed through the dialog itself, which gives the focus back to the ship.
  const close = () => dialog.current?.close();
  return createPortal(
    <dialog ref={dialog} className={ship.url ? "cr-peek" : "cr-peek words"} aria-label={`${ship.word}: ${ship.name}`} onClose={onClose}
      onKeyDown={(e) => e.stopPropagation() /* the page's ship flies on these keys */}
      onClick={(e) => {
        const terminal = document.getElementById("term-sheet");
        if (e.target === dialog.current || (terminal && !terminal.hidden)) close(); // beside the panel, or a terminal it opened
      }}>
      <PeekView ship={ship} onClose={close} controls={controls} />
    </dialog>,
    document.body);
}

// ---- The copilot's agents: read when somebody looks, and again when Void says they changed ----
type Feed = { agents: Agent[]; note: string };
let feed: Feed = { agents: [], note: "" };
const watchers = new Set<() => void>();
let reading = false, again = false;
async function readAgents() {
  if (reading) { again = true; return; }
  reading = true;
  try {
    const r = await fetch("/api/crew", { cache: "no-store" });
    const d = await r.json();
    feed = d.ok ? { agents: d.agents, note: "" } : { agents: [], note: r.status === 403 ? "Only the owner of this Void sees its agents." : "Void cannot read the agents right now." };
  } catch { feed = { ...feed, note: "Void does not answer. It tries again with the next news." }; }
  reading = false;
  watchers.forEach((f) => f());
  if (again) { again = false; void readAgents(); }
}
const heard = (e: Event) => { const type = (e as CustomEvent).detail?.type; if (type === "crew" || type === "init") void readAgents(); };
function subscribe(f: () => void) {
  watchers.add(f);
  if (watchers.size === 1) { addEventListener("void-sse-event", heard); void readAgents(); }
  return () => { watchers.delete(f); if (!watchers.size) removeEventListener("void-sse-event", heard); };
}
const none: Purpose[] = [];

export function Crew({ title }: { title?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const host = window.VoidPurposes?.crew;
  const purposes = useSyncExternalStore(host?.watch ?? (() => () => {}), host?.read ?? (() => none));
  const { agents, note } = useSyncExternalStore(subscribe, () => feed);
  useEffect(() => host?.join(el.current!), [host]);
  // How long they are at it moves on without news.
  const [, setTick] = useState(0);
  useEffect(() => { const t = setInterval(() => setTick((n) => n + 1), 30_000); return () => clearInterval(t); }, []);
  const crew = crewOf(agents, purposes);
  const [open, setOpen] = useState<string | null>(null);
  // An ended agent may leave the list while it is being read; a dismissed purpose closes its panel.
  const last = useRef<Ship | null>(null);
  const shown = crew.find((s) => s.key === open) ?? (last.current?.key === open && !last.current.purpose ? last.current : null);
  last.current = shown;
  useEffect(() => { if (open && !shown) setOpen(null); }, [open, shown]);
  return (
    <>
      <CrewView ref={el} title={title} crew={crew} note={note} open={open} onOpen={setOpen} />
      {shown && <Peek key={shown.key} ship={shown} onClose={() => setOpen(null)} />}
    </>
  );
}

/** The panel alone, for an agent that a face names by its id or its exact title, with or without a Crew card. */
function Looked({ agent, onClose }: { agent: string; onClose: () => void }) {
  const { agents, note } = useSyncExternalStore(subscribe, () => feed);
  const ship = crewOf(agents, []).find((s) => s.id === agent || s.name === agent);
  const last = useRef<Ship | null>(null);
  last.current = ship ?? last.current;
  const gone = !ship && !last.current && (agents.length > 0 || Boolean(note));
  useEffect(() => { if (gone) onClose(); }, [gone]);
  return last.current ? <Peek ship={last.current} onClose={onClose} /> : null;
}
let closeLooked: (() => void) | null = null;
if (typeof document !== "undefined") addEventListener("void-look", (e) => {
  closeLooked?.();
  const at = document.createElement("div"), root = createRoot(at);
  const close = () => { if (closeLooked !== close) return; closeLooked = null; setTimeout(() => root.unmount()); };
  closeLooked = close;
  root.render(<Looked agent={String((e as CustomEvent).detail.agent)} onClose={close} />);
});

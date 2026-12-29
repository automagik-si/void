/**
 * The face of the work board. The copilot keeps the board and its human only looks at it, so nothing here changes
 * anything: what waits for them, what is worked on, what is stuck, what comes next, what may come later, what got done.
 * A press on a name opens its details, where nothing important is hidden; one on an agent opens that agent in Void.
 */
import { useThing, act, Words } from "void";
import { useEffect, useRef, useState } from "react";

type Step = { title: string; state: string };
type Agent = {
  id: string; title: string; state: "working" | "quiet" | "done" | "failed" | "stopped" | "idle" | "closed"; as?: string; terminal?: boolean; model?: string; started_at?: string; ended_at?: string; last_at?: string; doing?: string;
  steps?: Step[]; estimate?: { low_ms: number | null; high_ms: number | null; words: string; why?: string } | null; report?: string | null; preview_url?: string | null;
  checks?: { run: number; failed: number; last_failed: boolean } | null;
}; // a subagent, or a terminal, of which only the first five are known
type Task = { id: string; title: string; state: string; order: number; project?: string; note?: string; ask?: { text: string; options?: string[]; recommend?: string; urgent?: boolean }; agent?: string | string[]; done_at?: string | number; crew: Agent[]; live?: Agent;
  idle?: { word: string; why: string; since?: string; when?: string }; waits?: { label: string; until: string; met: boolean }; cut?: number }; // as Void read it (plugins/facts)

// ---- Words ----
const MIN = 60_000;
const long = (ms: number) => { const m = Math.max(0, Math.round(ms / MIN)); return m < 1 ? "less than a minute" : m < 60 ? `${m} min` : m < 2880 ? `${Math.floor(m / 60)} h${m % 60 && m < 600 ? ` ${m % 60} min` : ""}` : `${Math.round(m / 1440)} days`; };
const since = (at?: string | number) => long(Date.now() - new Date(at ?? Date.now()).getTime());
const ago = (at?: string | number) => (at ? ` ${since(at)} ago` : "");
const clock = (at: string | number) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const model = (m?: string | null) => (m ?? "").replace(/^claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?!\d))?.*$/, (_, name, a, b) => `${name[0].toUpperCase()}${name.slice(1)} ${a}${b ? `.${b}` : ""}`);
/** What is said after an agent's name. A terminal that ended its turn has not finished: it rests. */
const stands = (a: Agent) => (a.state === "working" ? "" : a.terminal ? (a.state === "closed" ? "closed" : "resting") : a.state === "done" ? "finished" : a.state);
const over = (a: Agent) => a.state !== "working" && a.state !== "quiet";
const broken = (t: Task) => Boolean(t.idle) || t.crew.length > 0 && t.crew.every((a) => a.state === "failed" || a.state === "stopped");

/** How long it still takes, only as exactly as it is known. */
function left(a: Agent) {
  if (a.terminal) return ""; // hc says nothing of how long
  if (a.state === "done") return `Its agent finished${ago(a.ended_at)}`;
  if (a.state === "quiet") return a.last_at ? `Quiet for ${since(a.last_at)}` : "";
  const e = a.estimate, slow = /^longer/i.test(e?.words ?? "");
  if (!e) return a.started_at ? `At it for ${since(a.started_at)}` : "";
  if (e.high_ms == null) return slow ? "Longer than usual" : "Too early to say how long";
  const low = (e.low_ms ?? 0) / MIN, high = e.high_ms / MIN, mid = (low + high) / 2;
  const time = !low ? `less than ${long(e.high_ms)} left` : high <= low * 2 ? `about ${long((mid > 12 ? Math.round(mid / 5) * 5 : Math.round(mid)) * MIN)} left` : `${high <= 60 ? low : long(low * MIN)} to ${long(e.high_ms)} left`;
  return slow ? `Longer than usual, ${time}` : time[0].toUpperCase() + time.slice(1);
}
const stepsOf = (a?: Agent) => (a?.steps?.length ? [a.steps.filter((s) => s.state === "done").length, a.steps.length] : null);
/** How much of a name is sharp: its steps, else its time. A name is soft only where one of them says so. */
function sharp(a?: Agent) {
  if (!a || a.state === "done") return 1;
  const steps = stepsOf(a), e = a.estimate;
  if (steps) return steps[0]! / steps[1]!;
  if (e?.high_ms == null || !a.started_at) return 1;
  const gone = Date.now() - new Date(a.started_at).getTime();
  return gone / (gone + ((e.low_ms ?? 0) + e.high_ms) / 2);
}

/** As large as its words allow: short names stand large, long ones still fit in three lines. */
function sizeOf(text: string, wide: number, most: number, least = 25) {
  const lines = text.length < 18 ? 1 : text.length < 44 ? 2 : 3, word = Math.max(...text.split(/\s+/).map((w) => w.length));
  return Math.round(Math.max(least, Math.min(most, (wide * lines) / (text.length * 0.56 + lines * 2), wide / (word * 0.58))));
}

/** Each project has its own light. The name of the project always stands beside it, so nobody has to learn a colour. */
const HUES = [250, 150, 350, 200, 55, 300, 110];
function huesOf(names: string[]) {
  const taken = new Map<string, number>();
  for (const name of [...new Set(names)].sort()) {
    let at = [...name].reduce((n, c) => (n * 31 + c.codePointAt(0)!) % 9973, 7) % HUES.length;
    for (let i = 0; i < HUES.length && [...taken.values()].includes(at); i++) at = (at + 1) % HUES.length;
    taken.set(name, at);
  }
  return (name?: string) => (name && taken.has(name) ? HUES[taken.get(name)!]! : null);
}

// ---- Parts ----
/** A name in light: sharp as far as the work is, soft beyond. One check that ran is one band of light across it. */
function Name({ text, size, done = 1, runs = 0 }: { text: string; size: number; done?: number; runs?: number }) {
  const had = useRef(runs), [band, setBand] = useState(0);
  useEffect(() => { if (runs > had.current) setBand(runs); had.current = runs; }, [runs]);
  const soft = done < 1;
  return (
    <span className="name" style={{ fontSize: size, "--to": `${Math.round(14 + Math.min(1, Math.max(0, done)) * 66)}%` } as object}>
      <span className={soft ? "sharp" : ""}><Words text={text} /></span>
      {soft && <span className="soft" aria-hidden="true"><Words text={text} /></span>}
      {band > 0 && <i className="band" key={band} onAnimationEnd={() => setBand(0)} />}
    </span>
  );
}

const plain = (text: string) => text.replace(/^```.*$/gm, "").replace(/^#{1,6}\s+/gm, "").replace(/\*\*(.+?)\*\*/gs, "$1").replace(/`([^`\n]+)`/g, "$1").trim();

/** Who works on it, and whether they still do. */
function Crew({ t, of = t.crew }: { t: Task; of?: Agent[] }) {
  return <>{of.map((a) => {
    const name = a.as || (a.title && a.title !== t.title ? a.title : model(a.model) || "its agent");
    return <button key={a.id} className={`agent ${a.state}`} aria-label={`${name}, ${stands(a) || "working"}`} onClick={() => act("look", { agent: a.id })}><u>{name}</u> {stands(a)}</button>;
  })}</>;
}

function Details({ t }: { t: Task }) {
  const known = t.crew.filter((a) => a.started_at || a.report);
  return (
    <div className="details">
      {t.note && <p><Words text={t.note} /></p>}
      {known.map((a) => (
        <section key={a.id}>
          <p className="quiet">{[a.as || a.title || t.title, model(a.model), a.started_at && (a.ended_at ? `worked for ${long(new Date(a.ended_at).getTime() - new Date(a.started_at).getTime())}` : `at it for ${since(a.started_at)}`), a.checks?.run ? `${a.checks.run} checks, ${a.checks.failed || "none"} failed` : ""].filter(Boolean).join(", ")}</p>
          {a.estimate?.why && !over(a) && <p className="quiet">{a.estimate.why}</p>}
          {Boolean(a.steps?.length) && <ol>{a.steps!.map((s, i) => <li key={i} className={s.state}>{s.title}</li>)}</ol>}
          {a.report && <p className="report">{plain(a.report)}</p>}
        </section>
      ))}
      {!t.note && !known.length && <p className="quiet">Nothing more is written down about it.</p>}
    </div>
  );
}

/** Why it does not go on: as Void read it, else as it was written down. */
function why({ state, note, live, idle, waits, cut }: Task) {
  if (cut) return `${waits ? `Waits until ${waits.label} ${waits.until}. ` : ""}Not known now: this page has had no line to Void for ${since(cut)}`;
  if (idle) return `${idle.why}${idle.since ? ` for ${since(idle.since)}` : ago(idle.when)}`;
  if (waits) return waits.met ? `${waits.label} ${waits.until}, so this can go on` : `Waits until ${waits.label} ${waits.until}`;
  if (state === "now") return note || `Its agent ${live!.state === "failed" ? "stopped with an error" : "stopped"}${ago(live!.ended_at)}`;
  return note ? `Waits for ${note.replace(/^(waits?|waiting) for /i, "")}` : "Waits, and nobody wrote down for what";
}

/** Its agents, those at work first. The first one speaks for the task. */
function crewOf(now?: Agent & { agents?: Agent[] }) {
  const crew = [...(now?.agents ?? (now?.state ? [now] : []))].sort((a, b) => Number(over(a)) - Number(over(b)));
  return { crew, live: crew[0] };
}

export default function Face() {
  const { me, world, live, view } = useThing() as { me: { data: { title?: string } }; world: { id: string; kind: string; data: Omit<Task, "id"> }[]; live: Record<string, any>; view: { w: number; day: boolean; still: boolean } };
  const [open, setOpen] = useState<string | null>(null), [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 20_000); return () => clearInterval(t); }, []); // times grow old; the same words draw nothing

  const all: Task[] = world.filter((o) => o.kind === "task").map((o) => ({ ...o.data, id: o.id, title: String(o.data.title ?? o.id), ...crewOf(live[o.id]), idle: o.data.ask ? undefined : live[o.id]?.idle, waits: live[o.id]?.waits, cut: live[o.id]?.cut })).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const free: Task[] = ((live.work?.agents ?? []) as Agent[]).map((a) => ({ id: a.id, title: a.title, state: "now", order: 0, ...crewOf(a) }));
  const of = (state: string) => all.filter((t) => t.state === state);
  const you = of("you"), hurry = you.some((t) => t.ask?.urgent), first = you.filter((t) => !hurry || t.ask?.urgent), calm = you.filter((t) => !first.includes(t));
  const going = [...of("now"), ...free], now = going.filter((t) => !broken(t)), stuck = [...going.filter(broken), ...of("waiting")], next = of("next"), later = of("later");
  const today = new Date().toDateString(), done = of("done").sort((a, b) => new Date(b.done_at ?? 0).getTime() - new Date(a.done_at ?? 0).getTime()), isToday = (t: Task) => Boolean(t.done_at) && new Date(t.done_at!).toDateString() === today;
  const fresh = done.filter(isToday), past = fresh.length ? fresh : done.slice(0, 3);
  const hue = huesOf(all.map((t) => t.project ?? "").filter(Boolean)), many = all.some((t) => t.project);
  const groups = [...Map.groupBy(later, (t) => t.project ?? "")], few = groups.length > 4 || now.length > 4 ? 2 : groups.length > 2 ? 3 : 5;

  const w = view.w, cols = w >= 1240 ? 3 : w >= 800 ? 2 : 1, pad = 28, gap = cols === 3 ? 60 : 48;
  const main = cols === 3 ? (w - pad * 2 - gap * 2) * 0.48 : cols === 2 ? (w - pad * 2 - gap) * 0.6 : w - pad * 2;
  // Much to show and a wide place: questions, work and the rest stand beside each other, so that all of it is seen at once.
  const wall = w >= 1440 && you.length > 0 && (you.length > 2 || now.length > 4), inner = w - pad * 2 - gap * 2;
  const pair = !wall && first.length > 1 && w >= 1000, askWide = wall ? inner * 0.355 : pair ? (w - pad * 2 - gap) / 2 : Math.min(w - pad * 2, 1080);

  // What comes later gives way: beside the rest there is room for so many lines, elsewhere the lists are just short.
  let lines = wall ? 32 - stuck.length * 3 : 40;
  const nexts = now.length ? Math.min(next.length, wall ? Math.max(3, Math.floor(lines * 0.28)) : 8) : 14;
  lines -= Math.min(nexts, next.length) * 1.6;
  const laterLines = groups.reduce((n, [, some]) => n + Math.min(few + 1, some.length) * 1.4, 0), brief = wall && laterLines > lines * 0.6;
  const dones = Math.max(2, Math.min(wall ? 8 : 6, Math.floor((lines - (brief ? 3 : laterLines)) / 1.6)));

  // Work that has no task of its own is its agent: there is nothing more to unfold, so its name opens that agent.
  const press = (t: Task) => (free.includes(t) ? { onClick: () => act("look", { agent: t.id }) } : { "aria-expanded": open === t.id, onClick: () => setOpen(open === t.id ? null : t.id) });
  const tint = (t: Task) => (hue(t.project) === null ? {} : { "--h": hue(t.project), "--glow": 0.16 }) as object;
  const project = (t: Task) => t.project && <b className="project">{t.project}</b>;
  const more = (n: number) => n > 0 && <p className="more">and {n} more</p>;

  /** One line of a list: what leads it, its project, its name. Under a line of the same project the word is not said again. */
  const row = (t: Task, { lead, above, under }: { lead?: string | number; above?: Task; under?: unknown } = {}) => (
    <li key={t.id} style={tint(t)}>
      <div className="row">
        {lead !== undefined && <span className={typeof lead === "string" ? "lead time" : "lead"}>{lead}</span>}
        {many && <b className={above && above.project === t.project ? "project same" : "project"}>{t.project}</b>}
        <div className="words">
          <button {...press(t)}><span className="title"><Words text={t.state === "you" ? t.ask?.text || t.title : t.title} /></span></button>
          {under as string}
          {(t.state !== "done" || !t.crew.every(over)) && t.crew.length > 0 && <p className="by"><Crew t={t} /></p>}
          {open === t.id && <Details t={t} />}
        </div>
      </div>
    </li>
  );

  // Many at once stand side by side over the whole width, with everything else below.
  const side = !wall && now.length > 4 && cols > 1 ? cols : 1, room = side > 1 ? (w - pad * 2 - gap * (side - 1)) / side : wall ? inner * 0.365 : main;
  const most = side > 1 || (wall && now.length > 4) ? (wall ? 27 : 30) : (you.length ? 44 : 62) * (now.length < 2 ? 1 : now.length < 4 ? 0.8 : 0.62);
  const work = (t: Task) => {
    const a = t.live, steps = stepsOf(a), c = a?.checks, time = a && left(a);
    const doing = a ? (a.state === "working" && a.doing) || (!time && t.note) : t.agent ? "No word from its agent yet" : t.note;
    return (
      <li key={t.id} className="big" style={tint(t)}>
        <p className="by">{project(t)}{a ? <Crew t={t} /> : !t.agent && "Your copilot"}</p>
        <button {...press(t)}>
          <Name text={t.title} size={sizeOf(t.title, room, most)} done={sharp(a)} runs={c?.run} />
        </button>
        {doing && <p className="doing"><Words text={doing} /></p>}
        {a && (time || steps || c?.run) && <p className="facts">{time && <b>{time}</b>}{steps && <span>{steps[0]} of {steps[1]} steps</span>}{Boolean(c?.run) && (c!.last_failed ? <span className="bad">Last check failed</span> : <span>Checks pass</span>)}</p>}
        {open === t.id && <Details t={t} />}
      </li>
    );
  };

  const nextList = (large: number) => next.length > 0 && (
    <section>
      <h2>Next</h2>
      {large > 0 && <ol className="list">{next.slice(0, large).map((t, i) => <li key={t.id} className="big" style={tint(t)}><p className="by">{project(t)}<Crew t={t} /></p><button {...press(t)}><Name text={t.title} size={sizeOf(t.title, main, [54, 40, 32][i]!)} /></button>{open === t.id && <Details t={t} />}</li>)}</ol>}
      <ol className="list">{next.slice(large, nexts).map((t, i) => row(t, { lead: i + 1 + large }))}</ol>
      {more(next.length - nexts)}
    </section>
  );
  const idle = now.length === 0;
  const working = !idle && <section className={side > 1 ? "wide" : ""}><h2>Being worked on</h2><ul className={side > 1 ? "list side" : "list"} style={{ "--side": side } as object}>{now.map(work)}</ul></section>;

  const asks = you.length > 0 && (
        <section className="you">
          <h2>{first.length === 1 ? "Waiting for you" : `Waiting for you, ${first.length}`}</h2>
          <ul className={pair ? "list pair" : "list"}>{first.map((t) => {
            const text = t.ask?.text || t.title, { recommend, options = [] } = t.ask ?? {}, others = options.filter((o) => o !== recommend);
            return (
              <li key={t.id} className="ask" style={tint(t)}>
                <p className="by">{project(t)}{text !== t.title && <span>{t.title}</span>}<Crew t={t} /></p>
                <button {...press(t)}><Name text={text} size={sizeOf(text, askWide, first.length === 1 ? (w >= 1240 ? 58 : 44) : first.length < 3 ? (wall ? 34 : 42) : wall ? 30 : 31, wall ? 24 : 26)} /></button>
                {recommend && <p className="advice"><span>I would say</span> {recommend}</p>}
                {others.length > 0 && <p className="others">{recommend ? "Or: " : ""}{others.join(" / ")}</p>}
                {open === t.id && <Details t={t} />}
              </li>
            );
          })}</ul>
          {calm.length > 0 && <><h2 className="calm">No hurry, {calm.length}</h2><ul className={!wall && w >= 1000 ? "list half" : "list"}>{calm.map((t) => row(t, { under: t.ask?.recommend && <em>I would say {t.ask.recommend}</em> }))}</ul></>}
        </section>
      );
  const held = stuck.length > 0 && <section><h2>Stuck</h2><ul className="list">{stuck.map((t) => row(t, { under: <em><Words text={why(t)} /></em> }))}</ul></section>;
  const laters = later.length > 0 && <section><h2>Later, {later.length}</h2>{brief ? <p className="brief">{groups.map(([name, some]) => <span key={name} style={{ "--h": hue(name) ?? undefined } as object}><b className="project">{name || "Others"}</b>{some.length}</span>)}</p> : groups.map(([name, some]) => <ul key={name} className="list small">{some.slice(0, few).map((t, i) => row(t, { above: some[i - 1] }))}{some.length > few && <li><span className="row"><b className="project same">{name}</b><span className="more">and {some.length - few} more</span></span></li>}</ul>)}</section>;
  const finished = past.length > 0 && <section><h2>{fresh.length ? `Done today, ${fresh.length}` : "Done before today"}</h2><ul className="list small done">{past.slice(0, dones).map((t, i, some) => row(t, { above: some[i - 1], lead: !t.done_at ? "" : isToday(t) ? clock(t.done_at) : new Date(t.done_at).toLocaleDateString([], { weekday: "short" }) }))}</ul>{more(past.length - dones)}</section>;

  // A column with nothing in it is left out, so that it takes no room.
  const lead = [
    side === 1 && working,
    idle && all.length > 0 && <p key="nobody" className="nobody">Nobody is working right now.</p>,
    !all.length && idle && <section key="empty"><Name text="Nothing on the board" size={sizeOf("Nothing on the board", main, 62)} /><p className="doing">Say in the chat what you want done, and it will stand here.</p></section>,
    idle && nextList(you.length ? 1 : 3),
    held,
    !idle && cols < 3 && nextList(0),
  ];
  const middle = !idle && cols === 3 && nextList(0), split = (idle || side > 1) && cols === 3;
  const [one, two, three] = side === 3 ? [1.15, 1.15, 2] : cols === 3 ? [48, 27, split ? 52 : 25] : [1.5, 1, 1];
  const columns = [
    { fr: one, column: lead.some(Boolean) && <div key="lead">{lead}</div> },
    { fr: two, column: middle && <div key="next">{middle}</div> },
    { fr: three, column: (laters || finished) && <div key="past" className={split ? "split" : ""}>{laters}{finished}</div> },
  ].filter((c) => c.column);

  return (
    <main className={`${view.day ? "day" : "night"}${view.still ? " still" : ""}`} style={{ "--gap": `${gap}px`, "--col": `${Math.min(6.5, Math.max(2, ...all.map((t) => (t.project ?? "").length * 0.56 + 0.2)))}em`, padding: `20px ${pad}px 28px` } as object} aria-label={me.data.title ?? "Work"}>
      <style>{CSS}</style>
      {!wall && asks}
      {wall && <div className="wall">{asks}{working || <p className="nobody">Nobody is working right now.</p>}<div>{held}{nextList(0)}{laters}{finished}</div></div>}
      {side > 1 && working}
      {!wall && <div className={`cols c${side === 3 ? "4" : cols}`} style={cols > 1 ? { gridTemplateColumns: columns.map((c) => `minmax(0, ${c.fr}fr)`).join(" ") } : undefined}>{columns.map((c) => c.column)}</div>}
    </main>
  );
}

const CSS = `
main { --warm: #ffb08a; --cold: #8fa2ff; --bad: #b3261e; --l: .47; --c: .13; --h: 285; --glow: .03; --lit: 40%; font-size: 19px; line-height: 1.35; }
main.night { --warm: #ff9a70; --cold: #7f94ff; --bad: #ff9d8f; --l: .82; --c: .1; --lit: 27%; }
h2 { margin: 0 0 12px; font-size: 17px; font-weight: 500; color: var(--muted); }
p { margin: 0; overflow-wrap: anywhere; }
.list + .list { margin-top: 8px; } .nobody + section { margin-top: 22px; } section + section { margin-top: 44px; }
button { display: block; width: 100%; margin: 0; padding: 0; border: 0; background: none; text-align: left; cursor: pointer; overflow-wrap: anywhere; }
button:focus-visible { outline: 2px solid var(--ink); outline-offset: 5px; border-radius: 4px; }
.list { list-style: none; margin: 0; padding: 0; }
.cols { display: grid; gap: 44px var(--gap); align-items: start; }
.cols > div { min-width: 0; }
.c4 { column-gap: 40px; } .c4 .row { font-size: 17px; }
.split { display: grid; grid-auto-flow: column; grid-auto-columns: minmax(0, 1fr); gap: 40px; } .split > section + section { margin: 0; }

.name { position: relative; display: grid; width: fit-content; max-width: 100%; font-weight: 640; line-height: 1.06; letter-spacing: -.026em; }
.name > span { grid-area: 1 / 1; padding: .12em .14em .16em; margin: -.12em -.14em -.08em; }
.sharp { mask-image: linear-gradient(97deg, #000 calc(var(--to) - 6%), transparent calc(var(--to) + 20%)); }
.soft { color: transparent; mask-image: linear-gradient(97deg, transparent calc(var(--to) - 6%), #000 calc(var(--to) + 20%)); text-shadow: 0 0 .05em color-mix(in oklab, var(--ink) 78%, transparent), .045em 0 .09em oklch(.7 var(--glow) var(--h) / .75), -.04em 0 .09em color-mix(in oklab, var(--cold) 70%, transparent); }
.band { position: absolute; inset: -.3em auto -.3em 0; width: 100%; pointer-events: none; opacity: 0; background: linear-gradient(97deg, transparent 38%, color-mix(in oklab, var(--warm) 55%, transparent) 47%, color-mix(in oklab, var(--cold) 55%, transparent) 53%, transparent 62%); animation: pass 1.5s cubic-bezier(.4,.1,.5,1) both; mask-image: linear-gradient(transparent, #000 30% 70%, transparent); }
@keyframes pass { from { transform: translateX(-55%); opacity: 0 } 15%, 85% { opacity: 1 } to { transform: translateX(55%); opacity: 0 } }
.still .band { display: none; }

.project { font-weight: 620; color: oklch(var(--l) var(--c) var(--h)); margin-right: .55em; }
.by { display: flex; flex-wrap: wrap; gap: 0 14px; font-size: 17px; color: var(--muted); margin-bottom: 5px; } .by .project { margin: 0; } .words .by { font-size: 16px; margin: 0; }
.agent { width: auto; } .agent u { text-decoration: none; } .agent.failed, .agent.stopped { color: var(--bad); }
.agent.working::before { content: ""; display: inline-block; width: .5em; height: .5em; margin-right: .4em; border-radius: 50%; background: oklch(.68 .17 155); box-shadow: 0 0 .5em oklch(.68 .17 155 / .7); vertical-align: .08em; }
.big + .big { margin-top: 34px; }
.wall { display: grid; grid-template-columns: 355fr 365fr 280fr; gap: var(--gap); align-items: start; } .wall > * { min-width: 0; margin: 0; } .wall .pair { display: block; } .wall .ask + .ask { margin-top: 24px; } .wall .big + .big { margin-top: 24px; } .wall .big .doing { font-size: 18px; margin-top: 2px; } .wall .big .facts { font-size: 17px; margin-top: 0; }
.wall > div > section + section { margin-top: 32px; } .wall h2 { margin-bottom: 8px; } .wall .row { font-size: 17px; padding: 3px 0; } .wall .you .title { font-size: 19px; } .wall .advice { font-size: 20px; margin-top: 4px; } .wall .others { font-size: 17px; margin-top: 0; } .brief { display: flex; flex-wrap: wrap; gap: 4px 22px; font-size: 17px; }
.wide { margin-bottom: 48px; } .side { display: grid; grid-template-columns: repeat(var(--side), 1fr); gap: 32px var(--gap); } .side > .big { margin: 0; min-width: 0; } .side .doing { font-size: 19px; margin-top: 4px; }
.doing { margin-top: 7px; font-size: 21px; }
.facts { margin-top: 3px; font-size: 18px; color: var(--muted); display: flex; flex-wrap: wrap; gap: 0 18px; } .facts b { font-weight: 560; color: var(--ink); } .facts .bad { font-weight: 560; color: var(--bad); }

.you { position: relative; margin-bottom: 52px; }
.you::before { content: ""; position: absolute; inset: -20px -28px -50px; pointer-events: none; background: radial-gradient(62% 50% at 34% 50%, color-mix(in oklab, var(--warm) var(--lit), transparent), color-mix(in oklab, var(--warm) calc(var(--lit) * .4), transparent) 50%, transparent); mask-image: linear-gradient(90deg, transparent, #000 14%); }
.you > * { position: relative; } .you h2 { font-weight: 620; color: var(--ink); }
.pair { display: grid; grid-template-columns: 1fr 1fr; gap: 28px var(--gap); } .ask + .ask { margin-top: 32px; } .pair > .ask + .ask { margin-top: 0; }
.advice { margin-top: 8px; font-size: 22px; font-weight: 560; line-height: 1.3; } .advice span { font-weight: 450; color: var(--muted); }
.others { margin-top: 4px; font-size: 19px; color: var(--muted); }

.row { display: flex; gap: 12px; padding: 5px 0; } .words { min-width: 0; } [aria-expanded=false] .title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; } .small [aria-expanded=false] .title { -webkit-line-clamp: 2; } .row .project { flex: none; width: var(--col); margin: 0; overflow-wrap: anywhere; } .project.same { visibility: hidden; }
.lead { flex: none; min-width: 1.1em; color: var(--muted); font-variant-numeric: tabular-nums; }
.time { width: 2.9em; } .small { font-size: 17px; } .done .words { color: var(--muted); } .done .project { font-weight: 540; }
.you .title { font-size: 21px; font-weight: 560; } .you [aria-expanded] .title { display: block; }
.you h2.calm { margin: 32px 0 6px; font-weight: 500; color: var(--muted); } .half { columns: 2; column-gap: var(--gap); } .half > li { break-inside: avoid; }
.row em { display: block; font-style: normal; color: var(--muted); }
.more, .nobody { color: var(--muted); font-size: 17px; }
.list:has(.big) + .list { margin-top: 26px; } .list:empty { display: none; }

.details { margin: 10px 0 20px; font-size: 18px; max-width: 70ch; user-select: text; } .details > * + *, .details section > * + * { margin-top: 9px; }
.quiet { color: var(--muted); font-size: 17px; } .report { white-space: pre-line; }
.details ol { margin-bottom: 0; padding-left: 1.4em; } .details li { padding: 2px 0; } .details li.done { color: var(--muted); } .details li.active { font-weight: 620; } .details li::marker { color: var(--muted); }
@media (hover: hover) { button:hover .title, .agent:hover u { text-decoration: underline; text-decoration-thickness: 1px; text-underline-offset: 4px; } button:hover .sharp { mask-image: none; } button:hover .soft { visibility: hidden; } }
`;

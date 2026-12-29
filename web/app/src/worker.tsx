/**
 * The card of a thing that somebody works on, for a person who does not code. It says what this is, how far it is and what
 * they can do: the state, the title and the problem it solves, the live page of what is being made, what they will get, and
 * what the agent said last. A press on it brings the chat there. All of it is what the crew really knows and the results the copilot keeps, drawn by the page outside any
 * face's frame. What is not known is left out.
 */
import { createContext, useContext, useEffect, useId, useRef, useState, type ReactNode, type RefObject } from "react";
import { onEnter } from "./enter";
import { agentsNow } from "./agent-log";
import { Answer, takeAnswer, useBegun } from "./answer";
import { CardShips } from "./card-ship";
import { duration } from "./crew";
import { stands } from "./stands";
import { Dash } from "./dash";
import { factFrom, named } from "./fact";
import { asItIs, cutLine, idleLine, inLine, readAt, realOf, saidOf, typedLine, waitsLine, type Fact, type Real } from "./facts";
import { Live } from "./live";
import { LivePage } from "./live-page";
import { begin, prepare, ready, undo } from "./poof";
import { Proof } from "./proof";
import { isDone, isFinished, waitsForYou, whyOf, type Form } from "./queue";
import { useRiver } from "./river";
import { drawnBare, notShown, isTerminal, liveOf, lookAt, press, previewOf, showWork, type ThingData, type Worker } from "./things";

/** How a card stands: in the queue whole, short or as one line, or by itself. `inTab`: at the top of its own tab, on a phone. main.tsx says it. */
export const Stand = createContext<{ form?: Form; inTab?: boolean; open?: () => void; close?: () => void; back?: () => void }>({});

type Result = { text: string; state: string; note?: string };
type Spent = { ms?: number; cost_usd?: number | null };
const isResult = (r: unknown): r is Result => Boolean(r && typeof (r as Result).text === "string" && (r as Result).text);
const RESULT: Record<string, string> = { shown: "Ready, not checked yet", checked: "Checked" };

const nameOf = (w: Worker) => w.as || w.now?.title || w.name;
const open = (w: Worker) => lookAt(w.now?.id ?? w.name);

/** What all of it took: as the bridge wrote it down (cards.mjs), else as far as the crew knows. */
function total(data: ThingData["data"], workers: Worker[]) {
  const ended = workers.flatMap((w) => (w.now?.ended_at && w.now.started_at ? [w.now] : [])), costs = ended.flatMap((a) => a.cost_usd ?? []);
  const { ms, cost_usd } = (data.spent as Spent | undefined) ?? (ended.length ? { ms: Math.max(...ended.map((a) => Date.parse(a.ended_at!))) - Math.min(...ended.map((a) => Date.parse(a.started_at!))), cost_usd: costs.length ? costs.reduce((a, b) => a + b) : null } : {});
  return [ms ? duration(ms) : "", cost_usd ? `$${cost_usd.toFixed(2)}` : ""].filter(Boolean).join(" · ");
}

/** How much of what was promised is there. It moves only when a result does. */
function Bar({ all }: { all: Result[] }) {
  const words = `${all.filter((r) => RESULT[r.state]).length} of ${all.length} ready`;
  return (
    <div className="vt-bar">
      <div role="img" aria-label={words}>{all.map((r, i) => <i key={i} data-state={r.state} />)}</div>
      <span aria-hidden="true">{words}</span>
    </div>
  );
}

const FEW = 3;
/** What they will get. Of many, only what comes next: the bar has the rest, and a press shows it. */
function Results({ all, onLook }: { all: Result[]; onLook?: () => void }) {
  const [open, setOpen] = useState(false);
  const next = all.filter((r) => r.state !== "checked"), folds = all.length > FEW && next.length > 0;
  return (
    <section>
      <h3>What you will get</h3>
      <ul>
        {(folds && !open ? next.slice(0, FEW) : all).map((r) => {
          const how = RESULT[r.state], note = (typeof r.note === "string" && r.note) || how;
          return (
            <li key={all.indexOf(r)} data-state={how ? r.state : "open"}>
              <i role="img" aria-label={how ?? "Not yet"} />
              <div>{r.state === "shown" && onLook ? <button type="button" onClick={onLook}><Live text={r.text} /></button> : <Live text={r.text} />}{note && <small><Live text={note} /></small>}</div>
            </li>
          );
        })}
      </ul>
      {folds && <button type="button" className="vt-more" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Show less" : `Show all ${all.length}`}</button>}
    </section>
  );
}

/** At most three, each to the web or to a page of this Void. */
function linksOf(links: unknown) {
  if (!Array.isArray(links)) return [];
  return links.flatMap((l) => {
    if (typeof l?.label !== "string" || !l.label || typeof l.url !== "string") return [];
    const url = URL.parse(l.url, location.origin);
    return url && (url.protocol === "https:" || url.origin === location.origin) ? [{ label: l.label as string, href: url.href }] : [];
  }).slice(0, 3);
}

/** The chat comes to the card that is pressed: whoever has it takes the event. Until somebody does, the agent opens. */
function attach(el: Element, thing: ThingData, worker?: Worker) {
  // Words reach a terminal another way, unless an overseer works in it.
  const agent = worker?.now && !worker.now.terminal ? worker.now.id : agentsNow().find((a) => a.hc && a.hc === worker?.name)?.id ?? null;
  const asked = new CustomEvent("void-attach", { cancelable: true, detail: { card: el.closest<HTMLElement>("[data-id]")?.dataset.id ?? thing.id, agent } });
  dispatchEvent(asked);
  if (!asked.defaultPrevented && worker) open(worker);
}

/** The real things it names, as they are now, followed while `at` is on the screen. */
function useFacts(data: ThingData["data"], at: RefObject<Element | null>): Fact[] {
  const all = (Array.isArray(data.facts) ? data.facts : []).map(named), now = useRiver([...new Set(all.flatMap((f) => f?.name ?? []))], at);
  return all.map((f) => factFrom(f, f ? now(f.name) : { known: false }));
}
function Facts({ data }: { data: ThingData["data"] }) {
  const at = useRef<HTMLElement>(null), facts = useFacts(data, at);
  return !facts.length ? null : (
    <section className="vt-facts" ref={at}>
      <h3>How it is now</h3>
      <ul>{facts.map((f, i) => <li key={i}><span>{f.label}</span><b data-tone={f.tone} data-unknown={f.state === "unknown" || undefined}>{saidOf(f)}</b> <small>{readAt(f)}</small></li>)}</ul>
    </section>
  );
}
/** Why nobody works on it, or what it waits for; and which typed words are older than what they speak of. */
function Standing({ typed, ...real }: Real) {
  return <><Stands {...real} />{typed?.map((x) => <p key={x.field} className="vt-now"><small>{typedLine(x)}.</small></p>)}</>;
}
function Stands({ waits, idle, cut }: Real) {
  return cut ? <p className="vt-now">{cutLine(cut)}.</p> : idle ? <p className="vt-now">{idleLine(idle)}.</p> : waits ? <p className="vt-now">{waitsLine(waits)}. <small>{readAt(waits)}</small></p> : null;
}

const wordsOf = (v: unknown) => (typeof v === "string" ? v : "");
/** What a person has now: `report` as the copilot wrote it, or how an agent without a task said it ended. */
export const reportOf = (data: ThingData["data"]) => wordsOf(data.report) || (data.auto ? wordsOf(data.note) : "");
export const totalOf = total;

/** Whether the person is happy with it. Yes: it goes back into the void. Not yet: one line says what is missing. */
function Happy({ id }: { id: string }) {
  const own = useId(); // the same card can also stand in its tab
  const [words, setWords] = useBegun(id, "missing"), [asks, setAsks] = useState(Boolean(words)), [busy, setBusy] = useState(false), [wrong, setWrong] = useState("");
  useEffect(() => { const soon = setTimeout(ready, 300); return () => clearTimeout(soon); }, []); // what a press plays is made before it
  const cardOf = (e: React.SyntheticEvent) => document.querySelector<HTMLElement>(`.va[data-id="${CSS.escape((e.currentTarget as Element).closest<HTMLElement>("[data-id]")!.dataset.id!)}"]`)!; // from its tab, too, it is the one on the canvas that goes
  const say = async (args: { happy: boolean; words?: string }, card?: HTMLElement) => {
    if (args.happy) takeAnswer(id); // nothing is missing any more
    if (card) begin(card); // the finger is answered before Void is asked
    setBusy(true); setWrong("");
    const d = await press(id, "verdict", args);
    if (d.ok) takeAnswer(id); else { if (card) undo(card); setBusy(false); setWrong(d.message ?? "That did not work."); }
  };
  return (
    <form className="vt-happy" onClick={(e) => e.stopPropagation()} onKeyDown={(e) => { e.stopPropagation(); if (e.key === "Escape") setAsks(false); else onEnter(e); }} onSubmit={(e) => { e.preventDefault(); if (!busy && words.trim()) void say({ happy: false, words: words.trim() }); }}>
      {asks
        ? <><label htmlFor={own}>What is missing?</label><textarea id={own} rows={1} enterKeyHint="enter" autoFocus maxLength={400} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" /><button type="submit" className="vt-yes" disabled={busy || !words.trim()}>Send</button></>
        : <><span id={own}>Are you happy with it?</span><button type="button" className="vt-yes vt-got" aria-describedby={own} disabled={busy} onPointerEnter={(e) => prepare(cardOf(e))} onPointerDown={(e) => prepare(cardOf(e))} onFocus={(e) => prepare(cardOf(e))} onClick={(e) => void say({ happy: true }, cardOf(e))}>Yes</button><button type="button" disabled={busy} onClick={() => setAsks(true)}>Not yet</button></>}
      {wrong && <p role="status">{wrong}</p>}
    </form>
  );
}

/** Out of the queue there is a way back, and one that was opened for a look closes again. */
function Ways() {
  const { back, close } = useContext(Stand);
  return back || close ? <p className="vt-end">{back && <button type="button" onClick={back}>Back to the queue</button>}{close && <button type="button" onClick={close}>Show less</button>}</p> : null;
}

/** The page that is made, itself, in a browser tab of its own. Nothing while there is none, or it does not answer. */
function Preview({ id, short = false }: { id: string; short?: boolean }) {
  const href = previewOf(id), way = href && <a href={href} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}>Open preview</a>;
  return !way ? null : short ? <span className="vt-peek">{way}</span> : <p className="vt-try"><span>The page itself, as it is now</span>{way}</p>;
}

/** The last thing a card says: what you have now, and what it took. */
function Report({ thing, workers }: { thing: ThingData; workers: Worker[] }) {
  const all = Array.isArray(thing.data.results) ? thing.data.results.filter(isResult) : [], words = reportOf(thing.data), ways = linksOf(thing.data.links);
  return (
    <div className="vt-card vt-report">
      <p className="vt-top"><b data-tone="good">Done</b><span className="vt-numbers">{total(thing.data, workers)}</span></p>
      <h2><Live text={String(thing.data.title ?? thing.id)} /></h2>
      {!thing.data.auto && <Proof thing={thing} />}
      {words && <p className="vt-words"><Live text={words} /></p>}
      {all.length > 0 && <section><h3>What you have now</h3><ul>{all.map((r, i) => <li key={i} data-state={r.state}><i role="img" aria-label={RESULT[r.state] ?? "Not there"} /><div><Live text={r.text} /></div></li>)}</ul></section>}
      <Facts data={thing.data} />
      {ways.length > 0 && <p className="vt-links">{ways.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</p>}
      <Preview id={thing.id} />
      {!thing.data.auto && <Happy id={thing.id} />}
      <Ways />
    </div>
  );
}

/** One of those behind: what it is, why it stands here, what goes on, and how far it is. */
function Behind({ thing, form, word, tone, now, workers, all, onOpen }: { thing: ThingData; form: Form; word: string; tone?: string; now: Worker["now"]; workers: Worker[]; all: Result[]; onOpen?: () => void }) {
  const real = realOf(thing.data, liveOf(thing.id)), data = asItIs(thing.data, real), done = isFinished(data), ask = wordsOf((data.ask as { text?: unknown } | undefined)?.text);
  const at = useRef<HTMLDivElement>(null), facts = useFacts(data, at);
  const doing = done ? reportOf(data) : ask || (real.cut ? cutLine(real.cut) : real.idle ? idleLine(real.idle) : real.waits ? waitsLine(real.waits) : "") || (now && !now.ended_at ? wordsOf(now.now) : "") || inLine(facts) || wordsOf(data.note) || wordsOf(data.problem); // what was read goes before what was typed
  return (
    <div className="vt-card vt-behind" data-form={form} onClick={onOpen} ref={at}>
      {!done && <CardShips workers={workers} asks={waitsForYou(data)} />}
      <h2><button type="button" aria-expanded={false}><Live text={String(data.title ?? thing.id)} /></button></h2>
      <b className="vt-why" data-tone={done ? "good" : waitsForYou(data) ? "wait" : tone === "bad" && !data.is ? "bad" : undefined}>{tone === "bad" && !data.is ? word : whyOf(data) || word}</b>
      <p className="vt-doing"><Live text={doing} /></p>
      {form === "short" && <Preview id={thing.id} short />}
      {!done && all.length > 0 && <Bar all={all} />}
    </div>
  );
}

export function WorkCard({ thing, workers, face }: { thing: ThingData; workers: Worker[]; face: ReactNode }) {
  const { title, problem, ask, state, results, links, note, auto } = thing.data as { title?: unknown; problem?: unknown; ask?: { text?: unknown }; state?: unknown; results?: unknown; links?: unknown; note?: unknown; auto?: unknown };
  const promised = Array.isArray(results) ? results.filter(isResult) : [];
  const lead = workers.find((w) => w.now && !w.now.ended_at) ?? workers.find((w) => w.now), now = lead?.now;
  const question = typeof ask?.text === "string" ? ask.text : "";
  const page = workers.find((w) => w.now?.preview_url && !w.now.ended_at)?.now, [answers, setAnswers] = useState(false), name = String(title ?? thing.id);
  const real = realOf(thing.data, liveOf(thing.id)), is = asItIs(thing.data, real).is as string | undefined;
  const [word, tone] = isDone(thing.data) && !isFinished(thing.data) ? ["No proof yet", "wait"] : is ? [is, real.waits?.met ? "good" : real.idle ? "wait" : undefined] : stands(now, promised, { state: question ? "you" : state, auto: Boolean(auto), unknown: workers.some((w) => isTerminal(w.name)) });
  const ways = linksOf(links);
  // How an automatic card says its agent ended, unless the dashboard has it already as its last words.
  const last = now?.now ?? "", ended = Boolean(auto && now?.ended_at && typeof note === "string" && note.length > last.length && !(last && note.endsWith(last)));
  const who = lead ?? workers.find((w) => isTerminal(w.name)), icon = who && (isTerminal(who.name) ? "Open its terminal" : "Watch it in a terminal");
  // The title is a button for the keyboard; the rest of the ground does the same.
  const attached = (e: React.MouseEvent) => {
    const at = e.target as Element;
    if (at.closest("h2 button") || (!at.closest("button, a, .vt-page") && getSelection()?.isCollapsed !== false)) attach(at, thing, lead);
  };
  const stand = useContext(Stand), why = stand.form ? whyOf(thing.data) : "";
  const faceless = Boolean(face) && ((stand.form !== undefined && stand.form !== "whole") || isFinished(thing.data));
  useEffect(() => (face ? (faceless ? notShown(thing) : undefined) : drawnBare(thing)), [thing.id, thing.version, Boolean(face), faceless]);
  if (stand.form && stand.form !== "whole") return <Behind thing={thing} form={stand.form} word={word} tone={tone} now={now} workers={workers} all={promised} onOpen={stand.open} />;
  if (isFinished(thing.data)) return <Report thing={thing} workers={workers} />;
  return (
    <div className="vt-card" onClick={stand.inTab ? undefined : attached}>
      <p className="vt-top">
        <CardShips workers={workers} asks={waitsForYou(thing.data)} />
        <b data-tone={tone}>{word}</b>{why && why !== word && <span className="vt-why">{why}</span>}
        {icon && <button type="button" className="vt-term" aria-label={icon} title={icon} onClick={(e) => showWork({ id: e.currentTarget.closest<HTMLElement>("[data-id]")?.dataset.id ?? thing.id, title: name }, who.now?.id ?? who.name)}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="3.5" width="16" height="13" rx="2.5" /><path d="M5.5 8l2.5 2-2.5 2M10 12.5h4" /></svg></button>}
      </p>
      <h2>{stand.inTab ? <Live text={name} /> : <button type="button"><Live text={name} /></button>}</h2>
      {typeof problem === "string" && problem && <p className="vt-problem"><Live text={problem} /></p>}
      {question && <p className="vt-ask"><Live text={question} /></p>}
      <Standing {...real} />
      <Answer thing={thing} />
      {ended && <p><Live text={String(note)} /></p>}
      {now?.started_at && <Dash key={now.id} agent={now} />}
      {promised.length > 0 && <Bar all={promised} />}
      <Preview id={thing.id} />
      {page && <div className="vt-page" data-silent={!answers || undefined} inert={!answers}><LivePage url={page.preview_url} title={name} bar={false} onAnswers={setAnswers} /><button type="button" className="vt-large" onClick={() => lookAt(page.id)}>Make it large</button></div>}
      {promised.length > 0 && <Results all={promised} onLook={page && answers ? () => lookAt(page.id) : undefined} />}
      <Facts data={thing.data} />
      {face}
      {workers.length > 1 && <p className="vt-doors">
        {workers.map((w) => (!w.now && !isTerminal(w.name)
          ? <span key={w.name}>{nameOf(w)} is not here now</span>
          : <button key={w.name} type="button" onClick={() => open(w)}>Watch {nameOf(w)} {w.now && <small>{stands(w.now, [])[0].toLowerCase()}</small>}</button>))}
      </p>}
      {ways.length > 0 && <p className="vt-links">{ways.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</p>}
      <Ways />
    </div>
  );
}

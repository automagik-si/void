/**
 * The card of a thing that somebody works on, for a person who does not code. It says what this is, how far it is and what
 * they can do: the state, the title and the problem it solves, the live page of what is being made, what they will get, and
 * what the agent said last. A press on it brings the chat there. All of it is what the crew really knows and the results the copilot keeps, drawn by the page outside any
 * face's frame. What is not known is left out.
 */
import { useEffect, useState, type ReactNode } from "react";
import { Dash } from "./dash";
import { LivePage } from "./live-page";
import { drawnBare, isTerminal, lookAt, showWork, type ThingData, type Worker } from "./things";

type Result = { text: string; state: string; note?: string };
const isResult = (r: unknown): r is Result => Boolean(r && typeof (r as Result).text === "string" && (r as Result).text);
const RESULT: Record<string, string> = { shown: "Ready, Claude is checking it", checked: "Checked" };

const nameOf = (w: Worker) => w.as || w.now?.title || w.name;
const open = (w: Worker) => lookAt(w.now?.id ?? w.name);

/** How the work stands, as a person would say it. `tone` colours it. `unknown`: somebody is there, but not
 * how they do. `auto`: Void made the card by itself, so nobody checks the work. */
function stands(now: Worker["now"], results: Result[], { state, auto = false, unknown = false }: { state?: unknown; auto?: boolean; unknown?: boolean } = {}): [words: string, tone?: string] {
  if ((state === "done" && !auto) || (results.length && results.every((r) => r.state === "checked"))) return ["Done", "good"];
  if (state === "you") return ["Waiting for you", "wait"];
  if (!now) return [unknown ? "" : auto ? "Not running any more" : "No agent on this"];
  if (now.state === "failed" || now.state === "stopped") return ["Stopped", "bad"];
  if (now.terminal && now.state === "done") return ["Resting"]; // it ended its turn, not its work
  if (now.ended_at) return !auto && results.length ? ["Agent finished, Claude is checking", "wait"] : ["Finished", "good"];
  return now.state === "quiet" ? ["Quiet for a while"] : ["Working", "good"];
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
              <div>{r.state === "shown" && onLook ? <button type="button" onClick={onLook}>{r.text}</button> : r.text}{note && <small>{note}</small>}</div>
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
  const agent = worker?.now && !worker.now.terminal ? worker.now.id : null; // words reach a terminal another way
  const asked = new CustomEvent("void-attach", { cancelable: true, detail: { card: el.closest<HTMLElement>(".va")?.dataset.id ?? thing.id, agent } });
  dispatchEvent(asked);
  if (!asked.defaultPrevented && worker) open(worker);
}

export function WorkCard({ thing, workers, face }: { thing: ThingData; workers: Worker[]; face: ReactNode }) {
  const { title, problem, ask, state, results, links, note, auto } = thing.data as { title?: unknown; problem?: unknown; ask?: { text?: unknown }; state?: unknown; results?: unknown; links?: unknown; note?: unknown; auto?: unknown };
  const promised = Array.isArray(results) ? results.filter(isResult) : [];
  const lead = workers.find((w) => w.now && !w.now.ended_at) ?? workers.find((w) => w.now), now = lead?.now;
  const question = typeof ask?.text === "string" ? ask.text : "";
  const page = workers.find((w) => w.now?.preview_url)?.now, name = String(title ?? thing.id);
  const [word, tone] = stands(now, promised, { state: question ? "you" : state, auto: Boolean(auto), unknown: workers.some((w) => isTerminal(w.name)) });
  const ways = linksOf(links);
  // How an automatic card says its agent ended, unless the dashboard has it already as its last words.
  const last = now?.now ?? "", ended = Boolean(auto && now?.ended_at && typeof note === "string" && note.length > last.length && !(last && note.endsWith(last)));
  const who = lead ?? workers.find((w) => isTerminal(w.name)), icon = who && (isTerminal(who.name) ? "Open its terminal" : "Watch what it does, like in a terminal");
  useEffect(() => (face ? undefined : drawnBare(thing)), [thing.id, thing.version, Boolean(face)]);
  // The title is a button for the keyboard; the rest of the ground does the same.
  const press = (e: React.MouseEvent) => {
    const at = e.target as Element;
    if (at.closest("h2 button") || (!at.closest("button, a, .vt-page") && getSelection()?.isCollapsed !== false)) attach(at, thing, lead);
  };
  return (
    <div className="vt-card" onClick={press}>
      <p className="vt-top">
        <b data-tone={tone}>{word}</b>        {icon && <button type="button" className="vt-term" aria-label={icon} title={icon} onClick={() => showWork(who.now?.id ?? who.name, nameOf(who))}><svg viewBox="0 0 20 20" aria-hidden="true"><rect x="2" y="3.5" width="16" height="13" rx="2.5" /><path d="M5.5 8l2.5 2-2.5 2M10 12.5h4" /></svg></button>}
      </p>
      <h2><button type="button">{name}</button></h2>
      {typeof problem === "string" && problem && <p className="vt-problem">{problem}</p>}
      {question && <p className="vt-ask">{question}</p>}
      {ended && <p>{String(note)}</p>}
      {now?.started_at && <Dash key={now.id} agent={now} />}
      {promised.length > 0 && <Bar all={promised} />}
      {page && <div className="vt-page"><LivePage url={page.preview_url} title={name} bar={false} /><button type="button" className="vt-large" onClick={() => lookAt(page.id)}>Make it large</button></div>}
      {promised.length > 0 && <Results all={promised} onLook={page ? () => lookAt(page.id) : undefined} />}
      {face}
      {workers.length > 1 && <p className="vt-doors">
        {workers.map((w) => (!w.now && !isTerminal(w.name)
          ? <span key={w.name}>{nameOf(w)} is not here now</span>
          : <button key={w.name} type="button" onClick={() => open(w)}>Watch {nameOf(w)} {w.now && <small>{stands(w.now, [])[0].toLowerCase()}</small>}</button>))}
      </p>}
      {ways.length > 0 && <p className="vt-links">{ways.map((l) => <a key={l.href} href={l.href} target="_blank" rel="noopener noreferrer">{l.label}</a>)}</p>}
    </div>
  );
}

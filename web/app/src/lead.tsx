/**
 * An overseer (bridge/overseers.mjs) on the page: its ship beside the name of its project, and its tab on the chat with what the owner wrote to it and whether it has read that, how its terminal is,
 * and a way to send it away. What it says itself stands in the Void chat, or on its cards.
 */
import { useEffect, useRef, useState } from "react";
import { Talk } from "./agent-chat";
import { readAgents, useLog, type Past } from "./agent-log";
import type { Agent } from "./crew";
import { PlainMarkdown } from "./markdown";

const day = (at?: string) => new Date(at ?? "").toLocaleDateString([], { day: "numeric", month: "long" });

const time = (at?: string) => new Date(at ?? "").toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const today = (at?: string) => new Date(at ?? "").toDateString() === new Date().toDateString();
const moment = (at?: string) => `${today(at) ? "" : `${day(at)}, `}${time(at)}`;
/** How long its session lasts already: "40 min", "5 h". */
export function ageOf(since: string, now = Date.now()) {
  const min = Math.max(0, Math.floor((now - Date.parse(since)) / 60_000));
  return min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`;
}
/** "230k", "1.2M". */
export const tokensOf = (n: number) => (n >= 999_500 ? `${(n / 1e6).toFixed(1)}M` : `${Math.round(n / 1000)}k`);

/** How its terminal is, and when it called Void last; of one that Void started, how old its session is and how far its renewal. */
function nowOf({ now, last_at, own, since, holds, late, day: renewal }: Agent) {
  if (own && since) return [now, `This session is ${ageOf(since)} old${holds ? ` and holds about ${tokensOf(holds)} tokens` : ""}${late && !renewal ? ", longer than it should be" : ""}.`, renewal].filter(Boolean).join(" ");
  return `${now} ${last_at ? `Its last call was ${today(last_at) ? "" : `on ${day(last_at)} `}at ${time(last_at)}.` : "It has not called yet."}`;
}

/** It stands there as it is: grey when its terminal is gone, whatever it asked. `asks`: a card of its project has a question of its.
 * Called in the Void chat it turns to that side until it has read it. While it is at a card fleet.js draws it, and here is only its name. A press opens its tab. */
export function LeadShip({ agent, asks }: { agent: Agent; asks: boolean }) {
  const pic = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(false), color = agent.color ?? "#8a8f9e";
  useEffect(() => { void window.VoidShips?.portrait(pic.current!, color, agent.called).then((ok) => setFlat(!ok)); }, [color, agent.called]);
  const mood = asks && agent.mood !== "gone" ? "asks" : agent.mood, says = mood === "asks" ? "It waits for your answer." : nowOf(agent);
  return (
    <button type="button" className="ld-ship" data-id={agent.id} data-called={agent.called || undefined} data-mood={mood} data-flat={flat || undefined} style={{ "--light": color } as React.CSSProperties} title={`${agent.title}: ${says}`} aria-label={`${agent.title}: ${says} Open it`}
      onClick={() => dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { agent: agent.id, card: null } }))}>
      <canvas ref={pic} /><span>{agent.word || agent.title}</span>
      {agent.own && agent.since && <small data-late={agent.late || undefined}>{agent.late ? "late, " : ""}{ageOf(agent.since)}</small>}
    </button>
  );
}

/** The sessions it had, the last one first: what each left to the next. */
function Before({ id, sessions }: { id: string; sessions: Past[] }) {
  return (
    <div className="ld-past">
      {[...sessions].reverse().map((s) => (
        <details key={`${s.n} ${s.since}`}>
          <summary>Session from {moment(s.since)} to {moment(s.until)}</summary>
          {s.words && <><p className="ac-quiet">Its successor said:</p><div className="vc"><PlainMarkdown text={s.words} /></div></>}
          <p className="ac-quiet">{s.handover ? "It handed over:" : "It ended without a handover."}</p>
          {s.handover && <div className="vc"><PlainMarkdown text={s.handover} /></div>}
          {s.screen && <a href={`/api/overseers/${id}/session/${s.n}`} target="_blank" rel="noreferrer">All that its terminal showed</a>}
        </details>
      ))}
    </div>
  );
}

export function LeadWords({ agent }: { agent: Agent }) {
  const owner = window.VoidViewer?.()?.role === "owner";
  const log = useLog(owner ? agent.id : "", agent.news ?? ""), [asks, setAsks] = useState(false), [wrong, setWrong] = useState("");
  const state = <p className="ac-quiet">Leads {agent.leads}. {agent.own && <>It is there for this: {agent.purpose} {agent.how} </>}{nowOf(agent)} {agent.own ? "" : agent.joined ? `It may keep its cards here until ${day(agent.ends_at)}.` : "It has not joined yet: what the owner writes waits until it does."}</p>;
  if (!owner) return <div className="ac un-talk un-lead">{state}<p className="ac-quiet">Only the owner writes to it here.</p></div>;
  async function end() {
    setWrong("");
    const d = await fetch("/api/overseers/end", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: agent.id }) }).then((r) => r.json()).catch(() => null);
    if (d?.ok) void readAgents(); else setWrong("That did not work. Try again.");
  }
  return (
    <div className="ac un-talk un-lead">
      {state}
      {Boolean(log.sessions?.length) && <Before id={agent.id} sessions={log.sessions!} />}
      <Talk log={log.entries.length || log.waiting.length || log.note ? log : { ...log, note: "What you write here goes to it as your own words. It answers in the Void chat." }} name={agent.title} color={agent.color} waits="waits until it is read" />
      <p className="un-away">{asks ? <><span>Its pass ends now. {agent.own ? "Its terminal closes as soon as it rests." : "Its terminal goes on."}</span><button type="button" onClick={() => void end()}>Send away</button><button type="button" onClick={() => setAsks(false)}>Keep</button></> : <button type="button" onClick={() => setAsks(true)}>Send {agent.title} away</button>}</p>
      {wrong && <p role="alert">{wrong}</p>}
    </div>
  );
}

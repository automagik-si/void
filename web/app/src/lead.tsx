/**
 * An overseer (bridge/overseers.mjs) on the page: its ship beside the name of its project, and its tab on the chat with what the owner wrote to it and whether it has read that, how its terminal is,
 * and a way to send it away. What it says itself stands in the Void chat, or on its cards.
 */
import { useEffect, useRef, useState } from "react";
import { Talk } from "./agent-chat";
import { readAgents, useLog } from "./agent-log";
import type { Agent } from "./crew";

const day = (at?: string) => new Date(at ?? "").toLocaleDateString([], { day: "numeric", month: "long" });

/** How its terminal is, and when it called Void last. */
function nowOf({ now, last_at }: Agent) {
  const at = new Date(last_at || ""), today = at.toDateString() === new Date().toDateString();
  return `${now} ${last_at ? `Its last call was ${today ? "" : `on ${day(last_at)} `}at ${at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.` : "It has not called yet."}`;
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
    </button>
  );
}

export function LeadWords({ agent }: { agent: Agent }) {
  const owner = window.VoidViewer?.()?.role === "owner";
  const log = useLog(owner ? agent.id : "", agent.news ?? ""), [asks, setAsks] = useState(false), [wrong, setWrong] = useState("");
  const state = <p className="ac-quiet">Leads {agent.leads}. {nowOf(agent)} {agent.joined ? `It may keep its cards here until ${day(agent.ends_at)}.` : "It has not joined yet: what the owner writes waits until it does."}</p>;
  if (!owner) return <div className="ac un-talk un-lead">{state}<p className="ac-quiet">Only the owner writes to it here.</p></div>;
  async function end() {
    setWrong("");
    const d = await fetch("/api/overseers/end", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: agent.id }) }).then((r) => r.json()).catch(() => null);
    if (d?.ok) void readAgents(); else setWrong("That did not work. Try again.");
  }
  return (
    <div className="ac un-talk un-lead">
      {state}
      <Talk log={log.entries.length || log.waiting.length || log.note ? log : { ...log, note: "What you write here goes to it as your own words. It answers in the Void chat." }} name={agent.title} color={agent.color} waits="waits until it is read" />
      <p className="un-away">{asks ? <><span>Its pass ends now. Its terminal goes on.</span><button type="button" onClick={() => void end()}>Send away</button><button type="button" onClick={() => setAsks(false)}>Keep</button></> : <button type="button" onClick={() => setAsks(true)}>Send {agent.title} away</button>}</p>
      {wrong && <p role="alert">{wrong}</p>}
    </div>
  );
}

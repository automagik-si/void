/** On a small screen the ships do not fly over the cards: there each agent's small one stands on the first line of the card it
 * works on, in its colour, with the mark of how it is (web/matrix/fleet.js). A press opens the talk with it. */
import { useEffect, useRef, useState } from "react";
import { useAgents } from "./agent-log";
import type { Agent } from "./crew";
import { agentNamed } from "./places";
import { useSmall } from "./small";
import type { Worker } from "./things";

type Kept = Agent & { asks: boolean };
type Core = { THINKS: number; moodOf(a: Kept, idle: number): string; saysOf(a: Kept, mood: string): string };
declare global { interface Window { VoidShipsCore?: Core } }

/** One picture for each colour, however often a card is drawn anew. Null: no 3D here. */
const pictures = new Map<string, Promise<HTMLCanvasElement | null>>();
export function pictureOf(color: string) {
  let one = pictures.get(color);
  if (!one) {
    const c = document.createElement("canvas");
    pictures.set(color, (one = window.VoidShips!.portrait(c, color).then((ok) => (ok ? c : null))));
  }
  return one;
}

function CardShip({ agent }: { agent: Kept }) {
  const pic = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(false), [, again] = useState(0);
  const color = /^#[0-9a-f]{6}$/i.test(agent.color ?? "") ? agent.color! : "#8a8f9e", core = window.VoidShipsCore!;
  useEffect(() => {
    let here = true;
    void pictureOf(color).then((from) => {
      const c = pic.current;
      if (!here || !c) return;
      setFlat(!from);
      if (from) { c.width = from.width; c.height = from.height; c.getContext("2d")!.drawImage(from, 0, 0); }
    });
    return () => { here = false; };
  }, [color]);
  const idle = Date.now() - (Date.parse(agent.last_at) || 0), mood = core.moodOf(agent, idle), says = `${agent.title}: ${core.saysOf(agent, mood)}`;
  useEffect(() => { // no news is news, too: after a while it thinks
    if (mood !== "works" || idle >= core.THINKS) return;
    const later = setTimeout(() => again((n) => n + 1), core.THINKS - idle + 50);
    return () => clearTimeout(later);
  }, [mood, agent.last_at]);
  return (
    <button type="button" className="cd-ship" data-mood={mood} data-flat={flat || undefined} style={{ "--light": color } as React.CSSProperties} aria-label={`${says} Open it`}
      onClick={(e) => { e.stopPropagation(); dispatchEvent(new CustomEvent("void-attach", { cancelable: true, detail: { agent: agent.id, card: e.currentTarget.closest<HTMLElement>("[data-id]")?.dataset.id ?? null } })); }}>
      <canvas ref={pic} /><i className="fl-mark" />
    </button>
  );
}

/** Those who are at it now. Who finished went home, and who leads the project stands at its name (lead.tsx). */
export function CardShips({ workers, asks }: { workers: Worker[]; asks: boolean }) {
  const { agents } = useAgents(), small = useSmall();
  if (!small || !window.VoidShips || !window.VoidShipsCore) return null;
  const here = [...new Set(workers.flatMap((w) => agentNamed(agents, w.name) ?? []))].filter((a) => !a.leads).map((a) => ({ ...a, asks: asks && !a.ended_at })).filter((a) => window.VoidShipsCore!.moodOf(a, 0) !== "done");
  return here.length ? <span className="cd-ships">{here.map((a) => <CardShip key={a.id} agent={a} />)}</span> : null;
}

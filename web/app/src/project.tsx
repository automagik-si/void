/** The place of a project on the canvas (queue.ts): a light of its own on the ground, and its name, which can be read from far away.
 * Beside the name is the home of the ships of whoever leads it (`.vq-ship`): nothing else stands there. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAgents } from "./agent-log";
import { LeadShip } from "./lead";
import { areaOf, countOf, needsYou, PLACE, QUEUE, same, type Place } from "./queue";

type Data = Record<string, unknown>;
const SHIPS = 200, WIDE = PLACE.w - 2 * QUEUE.aside - SHIPS;

export function Ground({ hue, x, y }: Place) {
  const { w, h, ...at } = areaOf({ x, y });
  return <i className="vq-ground" style={{ width: w, height: h, transform: `translate(${at.x}px, ${at.y}px)`, "--hue": hue } as React.CSSProperties} />;
}

/** `wide`: on a small screen, how wide the column is that it heads. */
export function Project({ name, x, y, wide = 0, all, onMove }: Place & { wide?: number; all: Data[]; onMove: (to: { x: number; y: number }) => Promise<unknown> }) {
  const el = useRef<HTMLElement>(null), head = useRef<HTMLDivElement>(null), dragged = useRef(false), [held, setHeld] = useState<{ x: number; y: number } | null>(null);
  const at = useRef({ x, y }); at.current = held ?? { x, y };
  const move = useRef(onMove); move.current = onMove;
  useEffect(() => { // a finger moves the canvas, not a project
    if (!matchMedia("(pointer: coarse)").matches) window.VoidField!.drag(el.current!, head.current!, () => at.current, (nx, ny) => { dragged.current = true; setHeld({ x: nx, y: ny }); }, () => void move.current(at.current).then(() => setHeld(null)));
  }, []);
  const enter = () => { if (!dragged.current) window.VoidField!.enter(wide ? { ...at.current, w: wide, h: QUEUE.title } : areaOf(at.current)); };
  // As large as its place lets it be, once somebody is far away.
  const leads = useAgents().agents.filter((a) => a.leads && same(a.leads, name)), asks = all.map((d) => (d.ask as { from?: unknown } | undefined)?.from);
  const words = countOf(all), fits = (text: string, each: number) => `${Math.floor(WIDE / (Math.max(4, text.length) * each))}px`;
  useLayoutEffect(() => { el.current!.style.setProperty("--name", fits(name, 0.54)); el.current!.style.setProperty("--words", fits(words, 0.5)); }, [name, words]);
  return (
    <header ref={el} className="vq" data-project={name} style={{ width: wide || undefined, height: wide ? QUEUE.title - 10 : QUEUE.name - 90, transform: `translate(${at.current.x}px, ${at.current.y}px)` }}>
      <div ref={head} className="vq-name" role="button" tabIndex={0} aria-label={`${name}. ${words}`} title="Press to go there, drag to put the project somewhere else. With the keyboard: Enter, and the arrow keys."
        onPointerDown={() => { dragged.current = false; }} onClick={enter} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); dragged.current = false; enter(); } }}>
        <h2>{name}</h2><p data-needs={all.some(needsYou) || undefined}>{words}</p>
      </div>
      <div className="vq-ship" style={{ width: SHIPS }}>{leads.map((a) => <LeadShip key={a.id} agent={a} asks={asks.includes(a.title)} />)}</div>
    </header>
  );
}

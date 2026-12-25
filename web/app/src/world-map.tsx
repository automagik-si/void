/** All projects from far away (world.tsx): each a light in its colour, as large as there is work in it, with the ships that are at it. A press dives in. */
import { useEffect, useRef, type ReactNode } from "react";
import { pictureOf } from "./card-ship";
import type { Room } from "./matter";
import type { Assigned } from "./places";
import { countOf, needsYou } from "./queue";

function Pet({ agent, turn }: { agent: Assigned; turn: number }) {
  const pic = useRef<HTMLCanvasElement>(null), color = /^#[0-9a-f]{6}$/i.test(agent.color ?? "") ? agent.color! : "#8a8f9e";
  useEffect(() => { void pictureOf(color).then((from) => { const c = pic.current; if (c && from) { c.width = from.width; c.height = from.height; c.getContext("2d")!.drawImage(from, 0, 0); } }); }, [color]);
  return <canvas ref={pic} style={{ "--turn": `${turn}deg`, "--light": color } as React.CSSProperties} />;
}

/** As many beside each other as leave room for a name, and every second row a little aside, so that it is a sky and no table. */
const wideFor = (n: number) => (n < 4 ? 1 : n < 9 ? 2 : 3);
const SHIPS = 5;

export function WorldMap({ rooms, at, shipsOf, open, onEnter, foot }: { rooms: Room[]; at: string; shipsOf: (room: Room) => Assigned[]; open: boolean; onEnter: (name: string) => void; foot: ReactNode }) {
  const wide = wideFor(rooms.length), most = Math.max(1, ...rooms.map((r) => r.cards.length));
  return (
    <nav className="pw-map" aria-label="All projects" inert={!open} data-wide={wide} style={{ "--rows": Math.ceil(rooms.length / wide) } as React.CSSProperties}>
      <ol>
        {rooms.map((r) => {
          const all = r.cards.flatMap((c) => (c.data ? [c.data] : [])), ships = shipsOf(r).slice(0, SHIPS), told = countOf(all), words = wide > 2 ? told.split(", ")[0] : told; // of many only what counts most
          return (
            <li key={r.name}>
              <button type="button" data-to={r.name} data-bare={r.hue === undefined || undefined} aria-current={r.name === at || undefined} style={{ "--hue": r.hue, "--much": Math.sqrt(r.cards.length / most) } as React.CSSProperties} onClick={() => onEnter(r.name)}>
                <span className="pw-sun" aria-hidden="true">{ships.map((a, i) => <Pet key={a.id} agent={a} turn={(i - (ships.length - 1) / 2) * 46} />)}</span>
                <b>{r.name}</b>{words && <small data-needs={all.some(needsYou) || undefined}>{words}</small>}
              </button>
            </li>
          );
        })}
      </ol>
      {foot}
    </nav>
  );
}

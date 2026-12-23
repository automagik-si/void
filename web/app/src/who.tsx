import { useEffect, useRef, useState } from "react";
import type { Here } from "./here";
import { small } from "./small";
import { go, showRoom } from "./unit";

/** A ship in this colour. Where nothing can be drawn in 3D it is a point in that colour. */
function Ship({ color }: { color: string }) {
  const pic = useRef<HTMLCanvasElement>(null), [flat, setFlat] = useState(false);
  useEffect(() => { void window.VoidShips?.portrait(pic.current!, color).then((ok) => setFlat(!ok)); }, [color]);
  return <canvas ref={pic} data-flat={flat || undefined} aria-hidden="true" />;
}

/** Opens the talk with somebody. A phone has room for one of the two. */
export const talk = (aim: Here["aim"]) => { if (small.matches) showRoom(false); go(aim!); };

/** Who is here, and the overseers that are not. A press on one opens the talk with them, and on its @ calls it here. */
export function WhoIsHere({ who, calls, onCall }: { who: Here[]; calls: Here[]; onCall(w: Here): void }) {
  return (
    <ul className="rm-who" aria-label="Who is here">
      {who.map((w) => {
        const inside = (
          <>
            {w.ship ? <Ship color={w.color || "#8a8f9e"} /> : <i aria-hidden="true">{w.name.match(/(?<![\p{L}\p{N}])[\p{L}\p{N}]/gu)?.slice(0, 2).join("")}</i>}
            <span>{w.name}</span><small>{w.word}</small>
          </>
        );
        return (
          <li key={w.key} data-away={!w.here || undefined} style={{ "--who": w.color } as React.CSSProperties}>
            {w.aim ? <button type="button" title={w.says || undefined} aria-label={`Talk to ${w.name}, ${[w.word, w.says].filter(Boolean).join(", ")}`} onClick={() => talk(w.aim)}>{inside}</button> : <div>{inside}</div>}
            {calls.some((c) => c.key === w.key) && <button type="button" className="rm-at" title={`Call ${w.name} here`} aria-label={`Call ${w.name} here`} onClick={() => onCall(w)}>@</button>}
          </li>
        );
      })}
    </ul>
  );
}

/** Who somebody is, in small: a person's face or an AI's own ship. The same one in the list, in every log and at @. */
import { useEffect, useRef, useState } from "react";

export type Face = { name: string; color?: string | null; ship?: boolean; picture?: string };

const drawn = new Map<string, string | null>(); // what is known already stands there at once
/** The ship in this color, drawn once (web/matrix/fleet.js). Where nothing can be drawn in 3D it is a point in that color. */
function Ship({ color }: { color: string }) {
  const [, again] = useState(0), pic = drawn.get(color);
  useEffect(() => { if (!drawn.has(color)) void window.VoidShips?.picture(color).then((url) => { drawn.set(color, url); again((n) => n + 1); }); }, [color]);
  return pic ? <img src={pic} alt="" /> : <s />;
}
function Letters({ name, picture }: Face) {
  const at = useRef<HTMLElement>(null);
  useEffect(() => window.VoidFace?.(at.current!, { name, picture }), [name, picture]);
  return <b ref={at} />;
}
/** `works`: it is at work, or writes, right now, and only then it moves. */
export function Avatar({ works, ...face }: Face & { works?: boolean }) {
  return <i className="av" data-works={works || undefined} style={{ "--who": face.color ?? undefined } as React.CSSProperties} aria-hidden="true">{face.ship ? <Ship color={face.color || "#8a8f9e"} /> : <Letters {...face} />}</i>;
}
/** At the end of a log: somebody writes, or works on an answer. */
export const Busy = ({ face, says, still }: { face: Face; says: string; still?: boolean }) => <p className="av-line av-busy"><Avatar {...face} works={!still} />{says}</p>;

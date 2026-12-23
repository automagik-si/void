/** "Draw thing X here." The one component Void has for what stands on the canvas: everything else is a face. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useAgents } from "./agent-log";
import { Door } from "./door";
import { FRAME_URL, hasFace, isWork, mount, thingOf, type ThingData, watchThings, workersOf } from "./things";
import { WorkCard } from "./worker";

export function Thing({ id }: { id: string }) {
  const [, again] = useState(0);
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  const thing = thingOf(id);
  if (!thing) return <p className="vt-none">There is nothing called {id} here.</p>;
  if (thing.kind === "door") return <Door key={id} thing={thing} />;
  return workersOf(thing).length || isWork(thing) ? <Worked thing={thing} /> : <Frame key={id} thing={thing} />;
}

/** A thing that somebody works on, or of a kind made for that: Void's own card, with the thing's face in it if it has one. */
function Worked({ thing }: { thing: ThingData }) {
  const { agents, note } = useAgents();
  const workers = workersOf(thing, agents).filter((w) => w.now || !note); // a guest is told nothing of them
  const face = <Frame key={thing.id} thing={thing} />;
  return workers.length || (isWork(thing) && !note) ? <WorkCard thing={thing} workers={workers} face={hasFace(thing) && face} /> : face;
}

function Frame({ thing }: { thing: ThingData }) {
  const el = useRef<HTMLIFrameElement>(null);
  const [h, setH] = useState(0);
  useLayoutEffect(() => mount(el.current!, thing.id, setH), []);
  return <iframe ref={el} className="vt" aria-label={String(thing.data.title ?? thing.id)} sandbox="allow-scripts" src={FRAME_URL} style={{ height: h }} />;
}

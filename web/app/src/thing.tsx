/** "Draw thing X here." The one component Void has for what stands on the canvas: everything else is a face. */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { FRAME_URL, mount, thingOf, watchThings } from "./things";

export function Thing({ id }: { id: string }) {
  const el = useRef<HTMLIFrameElement>(null);
  const [, again] = useState(0);
  const [h, setH] = useState(0);
  const there = Boolean(thingOf(id));
  useEffect(() => watchThings(() => again((n) => n + 1)), []);
  useLayoutEffect(() => (there ? mount(el.current!, id, setH) : undefined), [id, there]);
  if (!there) return <p className="vt-none">There is nothing called {id} here.</p>;
  return <iframe key={id} ref={el} className="vt" aria-label={String(thingOf(id)!.data.title ?? id)} sandbox="allow-scripts" src={FRAME_URL} style={{ height: h }} />;
}

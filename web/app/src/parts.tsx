/**
 * What an answer is made of, one under the other: words, charts, drawings, pictures. All of it was written by Claude and
 * is only data here. Links open outside, nothing from the web loads by itself, and a drawing runs where faces run
 * (face/frame.ts), with less: no thing, no history, only `say`, from a press that the browser itself saw.
 */
import { memo, useEffect, useRef, useState } from "react";
import type { Components } from "streamdown";
import { Markdown } from "./markdown";
import { read, saysOf, type Part } from "./said";

export type Say = (text: string) => void;

/** made.tsx, once something needs it. */
let there: typeof import("./made").default | undefined, coming: Promise<unknown> | undefined;
const bring = () => (coming ??= import("./made").then((m) => { there = m.default; }).catch((e) => { coming = undefined; throw e; }));
function Piece(all: { part: Exclude<Part, { t: "words" }>; say: Say }) {
  const [is, set] = useState(there ? "here" : "");
  useEffect(() => { let on = true; if (!there) bring().then(() => "here", () => "lost").then((now) => { if (on) set(now); }); return () => { on = false; }; }, []);
  if (there) { const Here = there; return <Here {...all} />; }
  return is === "lost" ? <div className="ow-trouble"><pre className="ow-plain">{"text" in all.part ? all.part.text : all.part.label}</pre><small>This is shown when the page is loaded again.</small></div> : <p className="ow-wait">Drawing…</p>;
}

const componentsFor = (say: { current: Say }): Components => ({
  a: ({ href, children }) => {
    const words = saysOf(href);
    if (words !== null) return <button type="button" className="ow-say" onClick={() => say.current(words)}>{children}</button>;
    return href && /^(https?:|mailto:)/i.test(href) ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <>{children}</>;
  },
  img: ({ src, alt }) => (typeof src === "string" && /^https:/i.test(src) ? <a href={src} target="_blank" rel="noopener noreferrer">{alt || src}</a> : <>{alt}</>),
}) as Components;

/** `writing`: the last piece is still being written. */
export const Parts = memo(function Parts({ parts, writing = false, say }: { parts: Part[]; writing?: boolean; say: Say }) {
  const now = useRef(say); now.current = say;
  const [components] = useState(() => componentsFor(now));
  return <>{parts.map((p, i) => {
    const last = writing && i === parts.length - 1;
    if (p.t === "words") return <Markdown key={i} text={p.text} streaming={last} soft components={components} />;
    return <Piece key={i} part={p} say={say} />;
  })}</>;
});

/** An answer that stays: what a card on the canvas holds. */
export function Answer({ text, writing = false, say }: { text: string; writing?: boolean; say: Say }) {
  return <div className="ow-body"><Parts parts={read(text, writing).parts} writing={writing} say={say} /></div>;
}

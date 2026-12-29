/** Words an agent wrote, with live names in them: `{name}` and `{name | part}` say how it is now, or that nobody knows, and since when (docs/RIVER.md). */
import { useRef } from "react";
import { isPlain, namesIn, piecesOf, spoken, unknownWords, type Seen } from "./lease";
import { useRiver } from "./river";
import { timeOf } from "./when";

export function Live({ text }: { text: string }) { return namesIn(text).length ? <Said text={text} /> : <>{text}</>; }
const hint = (s: Seen) => (s.known ? s.at && `Read ${timeOf(s.at)}` : s.why);
function Said({ text }: { text: string }) {
  const at = useRef<HTMLSpanElement>(null), pieces = piecesOf(text), now = useRiver(namesIn(text), at);
  return (
    <span ref={at}>
      {pieces.map((p, i) => {
        if (typeof p === "string") return p;
        const s = now(p.name);
        if (isPlain(p.name, s)) return `{${p.name}}`;
        return <span key={i} className="rv" data-name={p.name} data-unknown={!s.known || undefined} title={hint(s) || undefined}>{s.known ? spoken(s, p.part) : unknownWords(s)}</span>;
      })}
    </span>
  );
}

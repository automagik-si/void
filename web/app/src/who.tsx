/** The list of who is here, at the top of the Void chat. */
import { Avatar } from "./avatar";
import type { Here } from "./here";
import { go } from "./unit";

/** Opens the talk with somebody. On a phone that leaves this place. */
export const talk = (aim: Here["aim"]) => go(aim!);

/** Who is here, and the overseers that are not. A press on one opens the talk with them, and on its @ calls it here. */
export function WhoIsHere({ who, calls, onCall }: { who: Here[]; calls: Here[]; onCall(w: Here): void }) {
  return (
    <ul className="rm-who" aria-label="Who is here">
      {who.map((w) => {
        const inside = <><Avatar {...w} /><span>{w.name}</span><small>{w.word}</small></>;
        return (
          <li key={w.key} data-away={!w.here || undefined}>
            {w.aim ? <button type="button" title={w.says || undefined} aria-label={`Talk to ${w.name}, ${[w.word, w.says].filter(Boolean).join(", ")}`} onClick={() => talk(w.aim)}>{inside}</button> : <div>{inside}</div>}
            {calls.some((c) => c.key === w.key) && <button type="button" className="rm-at" title={`Call ${w.name} here`} aria-label={`Call ${w.name} here`} onClick={() => onCall(w)}>@</button>}
          </li>
        );
      })}
    </ul>
  );
}

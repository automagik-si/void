/**
 * `terminal/<address>` as hc tells it, the moment it happens; `terminal` lists them. hc says something every 15 seconds, and while it does all
 * it told still holds. Who only listens there is not at work: Void knows who holds an `op wait`, and tells it as `void/listening`.
 */
import { createHcLive } from "../bridge/hc-live.mjs";
import { hcTerminalStates } from "../bridge/terminal-states.mjs";

const HOLDS = 45_000, looking = new Set();
let hc = null, away = false, soon = null;
/** Many of them change at once: all are looked at together, at most every 50 ms. */
const each = () => { soon ??= setTimeout(() => { soon = null; for (const say of looking) say(); }, 50); };
const SAYS = { working: ["working", "At work", "good"], blocked: ["asks", "Waiting for an answer", "wait"], error: ["error", "Stopped with an error", "bad"],
  listens: ["resting", "Not at work, it only listens"], background: ["background", "Not at work, something still runs in the background"], unsaid: ["unsaid", "It listens, and does not say whether it works"] };

/** `rows`: all terminals as hc has them; `waits`: address -> what Void knows of a listening there. */
export function told(rows, address, waits = {}) {
  const all = hcTerminalStates({ terminals: rows.map((t) => ({ ...t, where: t.labels?.where })) }, (a) => waits[a] ?? null);
  if (!address) return { words: `${all.filter((t) => t.state === "working").length} of ${all.length} at work`, terminals: all.map(({ id, title, state }) => ({ id, title, state })) };
  const t = all.find((x) => x.id === address);
  if (!t) return { state: "closed", also: ["resting"], words: "Closed" };
  const [state, words, tone] = SAYS[t.stands ?? t.state] ?? ["resting", "Not at work"];
  return { state, words, title: t.title, ...(tone && { tone }), ...(t.since && { since: new Date(t.since).toISOString() }) };
}

export default function ({ ask, tell, lost, live }) {
  let waits = null;
  const say = () => {
    if (ask && !/^(?:[\w.-]+\/)?t[0-9a-z]+$/.test(ask)) return lost("That is no address of a terminal");
    const rows = hc?.all();
    if (rows && waits) tell(told(rows, ask, waits), { for: HOLDS }); else if (away) lost("The terminals do not answer");
  };
  looking.add(say);
  hc ??= createHcLive({ onAll: () => { away = false; each(); }, onChange: each, onBeat: each, onAway: () => { away = true; each(); } });
  live("void/listening", (now) => { waits = now; say(); });
  return () => { looking.delete(say); if (!looking.size) { hc.close(); hc = null; away = false; } };
}

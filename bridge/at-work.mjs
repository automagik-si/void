/**
 * Whether the agent in a terminal is at work, for its card, its ship and the copilot alike.
 *
 * `hc` tells when its own turn is over and what still runs beneath it, but of each such thing only the name that the agent gave it. A
 * listening looks the same as a test. What Void itself knows is who holds an `op wait` open (overseers.mjs): when only one thing runs in
 * that terminal, it is the listening, and nobody works there. Whatever else runs is work that goes on.
 */
const STILL = /^(\d+) shells? still running$/; // Claude Code's own words after its turn. It goes on saying "working" with them, or says "done".
const NAMES = new Set(["claude-code"]); // whoever gives a record to each thing that runs beneath it. Others say "working" also when only their listening runs.

const wordOf = (t) => t?.status?.state ?? t?.status ?? null; // `hc ls` gives the word alone, its events the whole status
const running = (t) => Object.values(t?.records ?? {}).filter((r) => r?.state === "working").length;

/** How many shells it says still run after its turn, while its word is "working"; 0 when it does not say that. Then `status_ms` is not when its turn ended. */
export const shellsAfter = (t) => (wordOf(t) === "working" ? Number(STILL.exec(t.status.msg ?? "")?.[1] ?? 0) : 0);

/**
 * `waits`: what is known of a listening there, "open", "unclear" or null (`listening` of overseers.mjs).
 *   working     it is in a turn, or something of its own goes on
 *   listens     its turn is over, and it only listens
 *   background  its turn is over and one thing runs, and nobody can say yet whether that is the listening
 *   unsaid      it listens, and its program does not say whether it is in a turn too
 *   null        nothing of this: its own word says how it is
 */
export function workOf(t, waits = null) {
  const word = wordOf(t), shells = shellsAfter(t);
  if (word === "working" && !shells) return waits === "open" && !(NAMES.has(t.status.app)) ? "unsaid" : "working";
  if (!shells && !["done", "idle"].includes(word)) return null;
  const all = Math.max(shells, running(t));
  if (!all) return null;
  return all > 1 || !waits ? "working" : waits === "open" ? "listens" : "background";
}

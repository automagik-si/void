import type { Worker } from "./things";

/** How the work stands, as a person would say it. `tone` colours it. `unknown`: somebody is there, but not
 * how they do. `auto`: Void made the card by itself, so nobody checks the work. */
export function stands(now: Worker["now"], results: { state: string }[], { state, auto = false, unknown = false }: { state?: unknown; auto?: boolean; unknown?: boolean } = {}): [words: string, tone?: string] {
  if ((state === "done" && !auto) || (results.length && results.every((r) => r.state === "checked"))) return ["Done", "good"];
  if (state === "you") return ["Waiting for you", "wait"];
  if (!now) return [unknown ? "" : auto ? "Not running any more" : "No agent on this"];
  if (now.state === "failed" || now.state === "stopped") return ["Stopped", "bad"];
  if (now.terminal && now.state !== "working") { // what its terminal says of itself
    if (now.stands === "blocked") return ["Waiting for you", "wait"];
    if (now.stands === "unsaid") return ["Not known"]; // it listens, and may work too (bridge/at-work.mjs)
    if (now.stands === "error" || now.state === "closed") return ["Stopped", "bad"];
    return [results.some((r) => r.state === "open") ? "Stopped" : "Resting"]; // it ended its turn, not its work
  }
  if (now.ended_at) return !auto && results.length ? ["Agent finished", "wait"] : ["Finished", "good"];
  return now.state === "quiet" ? ["Quiet for a while"] : ["Working", "good"];
}

import path from "node:path";
import { workOf } from "./at-work.mjs";

/** For Void's own reading, never for a page: each running terminal's address, name, place and whether it is at work. `waits(address)`: what is known of a listening there (at-work.mjs). */
export function hcTerminalStates(data, waits = () => null) {
  const rows = data?.terminals ?? data;
  return (Array.isArray(rows) ? rows : []).filter((t) => !t?.state || t.state === "live").map((t) => {
    const id = String(t?.address || t?.id || "");
    const title = [t?.name, t?.labels?.purpose, t?.label, t?.where].find((v) => typeof v === "string" && v.trim()) || id;
    const said = t?.status?.state ?? t?.status, work = workOf(t, waits(id)), stands = work && work !== "working" ? work : ["blocked", "error"].includes(said) ? said : null;
    // While it says "working" after its turn, or does not say whether it is in one, `status_ms` is when it began to work.
    const since = !work || work === "working" || said !== "working" ? t.status_ms : work === "unsaid" ? null : t.over_ms;
    return { id, title, state: work === "working" ? work : said === "done" || work === "listens" || work === "background" ? "done" : "idle", ...(stands && { stands }), ...(since && { since }), where: String(t?.where || ""), project: path.basename(String(t?.cwd || "")) };
  }).filter((t) => t.id);
}

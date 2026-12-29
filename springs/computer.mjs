/** `computer/<name>` as hc calls it, and `computer` for all of them. One question for all who look. */
import { askHc } from "../bridge/computers.mjs";

const EVERY = 20_000, looking = new Set();
let all = null, timer = null;
async function round() {
  timer = null;
  const out = await askHc(["machine", "ls", "--json"]);
  let list = null;
  try { list = out.ok ? JSON.parse(out.out).machines : null; } catch { /* said below */ }
  all = Array.isArray(list) ? list : null;
  for (const say of looking) say();
  if (looking.size) timer = setTimeout(round, EVERY);
}

export function told(list, name) {
  if (!name) return { words: `${list.filter((m) => m.state === "connected").length} of ${list.length} online`, computers: list.map(({ name, state, since_ms }) => ({ name, online: state === "connected", ...(since_ms && { since_ms }) })) };
  const m = list.find((c) => c.name === name);
  if (!m) throw "This Void has no computer with that name";
  return m.state === "connected" ? { state: "online", words: "Online", tone: "good" } : { state: "offline", words: "Offline", tone: "bad", ...(m.since_ms && { since: new Date(m.since_ms).toISOString() }) };
}

export default function ({ ask, tell, lost }) {
  const say = () => { if (!all) return lost("The other computers cannot be asked now"); try { tell(told(all, ask), { for: EVERY * 2 + 10_000 }); } catch (why) { lost(why); } };
  looking.add(say);
  if (all && timer) say(); else if (!timer) timer = setTimeout(round, 0);
  return () => { looking.delete(say); if (!looking.size) { clearTimeout(timer); timer = null; all = null; } };
}

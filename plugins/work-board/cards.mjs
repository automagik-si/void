/**
 * Which cards stand on the canvas: one for every agent, made by itself. A pure function; bridge/plugins.mjs makes the
 * world so. An automatic card is a `task` with `auto: true`. A task somebody wrote that names the agent takes its place.
 *
 * In: `things` (kind => [{ id, data, updated_at_ms, card: { id, x, y, since } | null, dropped: "self" | "person" | null,
 * placed: whether its writer said where it stands }]),
 * `agents` (the crew), `now`, `since` (when the bridge started), `shown(kind)` (something on the canvas shows these) and `setting(name)`.
 * Out, one for each thing to act on: { id, remove: true }, or { id, kind, data?, show?, title?, near?, at? }. `data` is
 * laid over what is there, `show` says whether it has a card, and `at` is the card whose place it takes.
 */
import { humanSentence } from "../../bridge/crew.mjs";
import { settingOf } from "../../bridge/settings.mjs";

const AT_WORK = new Set(["working", "quiet"]);

const namesOf = (data) => [data.agent].flat().map((n) => (typeof n === "string" ? n : n?.id)).filter((n) => typeof n === "string" && n);
const doneAt = (task) => Math.max(Date.parse(task.data.done_at) || task.updated_at_ms || 0, Date.parse(task.card?.since) || 0);

export function cards({ things, agents, now, since, shown = () => false, setting = (name) => settingOf(null, name) }) {
  const leavesAfter = setting("finished_card_minutes") * 60_000;
  const tasks = things("task"), written = tasks.filter((t) => !t.data.auto), own = tasks.filter((t) => t.data.auto);
  const boardUp = shown("task"); // the board lists the agents itself, so no card is added beside it
  const names = (task, a) => namesOf(task.data).some((n) => n === a.id || n === a.title);
  // A task finished before this agent started is about an earlier one of the same name.
  const covering = (a) => written.find((t) => names(t, a) && (t.data.state !== "done" || doneAt(t) >= Date.parse(a.started_at)));
  const beside = tasks.filter((t) => t.card && namesOf(t.data).length).sort((a, b) => String(b.card.since).localeCompare(String(a.card.since)))[0]?.card.id;
  const out = [], place = new Map(); // written task id -> the automatic card it takes over from

  for (const task of own) {
    const [name] = namesOf(task.data);
    const a = agents.find((one) => one.id === name);
    const other = a ? covering(a) : written.find((t) => namesOf(t.data).includes(name));
    if (other) {
      if (task.card && !other.placed) place.set(other.id, task.card);
      out.push({ id: task.id, remove: true });
      continue;
    }
    let data;
    if (!a) {
      // The crew is empty while the bridge does not know the session yet: nothing is said then.
      if (agents.length && task.data.state === "now") data = { state: "waiting", note: "It is no longer running." };
    } else if (AT_WORK.has(a.state)) data = { state: "now", done_at: null, note: null };
    else if (a.state === "done") data = { state: "done", done_at: a.ended_at, note: humanSentence(a.report) || "It is done." };
    else data = { state: "waiting", done_at: null, note: ["It stopped before it was done.", humanSentence(a.report)].filter(Boolean).join(" ") };
    const next = { ...task.data, ...data };
    if (next.state === "done" && now - (Date.parse(next.done_at) || task.updated_at_ms) >= leavesAfter) out.push({ id: task.id, remove: true });
    else out.push({ id: task.id, kind: "task", data, show: !boardUp || undefined, title: next.title, near: beside });
  }

  for (const a of agents) {
    const id = `agent-${a.id}`.slice(0, 64);
    if (covering(a) || own.some((t) => t.id === id) || boardUp) continue;
    // Only one that is at work, or that ended while the bridge was there to see it.
    const ended = Date.parse(a.ended_at);
    if (!AT_WORK.has(a.state) && !(ended >= since && (a.state !== "done" || now - ended < leavesAfter))) continue;
    const data = { title: a.title, state: "now", agent: a.id, auto: true };
    if (a.state === "done") Object.assign(data, { state: "done", done_at: a.ended_at, note: humanSentence(a.report) || "It is done." });
    else if (!AT_WORK.has(a.state)) Object.assign(data, { state: "waiting", note: ["It stopped before it was done.", humanSentence(a.report)].filter(Boolean).join(" ") });
    out.push({ id, kind: "task", data, show: true, title: a.title, near: beside });
  }

  for (const task of written) {
    const working = agents.some((a) => AT_WORK.has(a.state) && names(task, a));
    const at = place.get(task.id);
    if (task.data.state === "done" && !working && now - doneAt(task) >= leavesAfter) {
      if (task.card) out.push({ id: task.id, show: false });
    } else if (at || (!task.card && (task.dropped === "self" || (working && !boardUp)))) {
      out.push({ id: task.id, show: at && !task.card && boardUp ? undefined : true, title: task.data.title, near: beside, at });
    }
  }
  return out;
}

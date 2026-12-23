/**
 * Which cards stand on the canvas, and in what order: one for every agent, made by itself, and one queue of all of them.
 * A pure function; bridge/plugins.mjs makes the world so. An automatic card is a `task` with `auto: true`. A task somebody
 * wrote that names the agent takes its place. A finished task stays with its report until the person said whether they are
 * happy with it. For an automatic card nobody promised anything: it asks nothing and leaves by itself.
 *
 * In: `things` (kind => [{ id, data, updated_at_ms, card: { id, x, y, loose, queue, since } | null, dropped: "self" | "person" | null,
 * placed: whether its writer said where it stands }]),
 * `agents` (the crew), `now`, `since` (when the bridge started) and `shown(kind)` (something on the canvas shows these).
 * Out, one for each thing to act on: { id, remove: true }, or { id, kind, data?, show?, title?, at? }. `data` is laid
 * over what is there, `show` says whether it has a card, and `at` is a place somebody chose for the card it takes over
 * from. Last { line: ids, projects: id => name }, all queues (web/app/src/queue.ts) as one, front first.
 */
import { humanSentence } from "../../bridge/crew.mjs";
import { finishedAt, inOrder, isDone, isRead, projectOf } from "../../web/app/src/queue.ts";

const LEAVES_AFTER = 10 * 60_000; // how long an automatic card stands when its agent is done
const AT_WORK = new Set(["working", "quiet"]);

const namesOf = (data) => [data.agent].flat().map((n) => (typeof n === "string" ? n : n?.id)).filter((n) => typeof n === "string" && n);
const doneAt = (task) => finishedAt(task.data) || task.updated_at_ms || 0;
/** What an agent's card says of it, from how it stands. */
function told(a) {
  if (AT_WORK.has(a.state)) return { state: "now", started_at: a.started_at, done_at: null, note: null };
  if (a.state === "done") return { state: "done", started_at: a.started_at, done_at: a.ended_at, note: humanSentence(a.report) || "It is done." };
  return { state: "waiting", started_at: a.started_at, done_at: null, note: ["It stopped before it was done.", humanSentence(a.report)].filter(Boolean).join(" ") };
}
/** What all of it took, written down because the crew forgets its agents. */
function spent(its) {
  if (!its.length || its.some((a) => !a.ended_at)) return {};
  const cost = its.reduce((all, a) => all + (a.cost_usd ?? 0), 0);
  return { spent: { ms: Math.max(...its.map((a) => Date.parse(a.ended_at))) - Math.min(...its.map((a) => Date.parse(a.started_at))), ...(cost && { cost_usd: Math.round(cost * 1e4) / 1e4 }) } };
}

export function cards({ things, agents, now, since, shown = () => false }) {
  const tasks = things("task"), written = tasks.filter((t) => !t.data.auto), own = tasks.filter((t) => t.data.auto);
  const boardUp = shown("task"); // the board lists the agents itself, so no card is added beside it
  const names = (task, a) => namesOf(task.data).some((n) => n === a.id || n === a.title);
  // A task finished before this agent started is about an earlier one of the same name.
  const covering = (a) => written.find((t) => names(t, a) && (!isDone(t.data) || doneAt(t) >= Date.parse(a.started_at)));
  const out = [], taken = new Map(); // written task id -> the automatic card it takes over from

  for (const task of own) {
    const [name] = namesOf(task.data);
    const a = agents.find((one) => one.id === name);
    const other = a ? covering(a) : written.find((t) => namesOf(t.data).includes(name));
    if (other) {
      if (task.card) taken.set(other.id, task.card);
      out.push({ id: task.id, remove: true });
      continue;
    }
    // The crew is empty while the bridge does not know the session yet: nothing is said then.
    const data = a ? told(a) : agents.length && task.data.state === "now" ? { state: "waiting", note: "It is no longer running." } : undefined;
    const next = { ...task.data, ...data };
    if (next.state === "done" && now - (Date.parse(next.done_at) || task.updated_at_ms) >= LEAVES_AFTER) out.push({ id: task.id, remove: true });
    else out.push({ id: task.id, kind: "task", data, show: !boardUp || undefined, title: next.title, project: projectOf(next) });
  }

  for (const a of agents) {
    const id = `agent-${a.id}`.slice(0, 64);
    if (covering(a) || own.some((t) => t.id === id) || boardUp) continue;
    // Only one that is at work, or that ended while the bridge was there to see it.
    const ended = Date.parse(a.ended_at);
    if (!AT_WORK.has(a.state) && !(ended >= since && (a.state !== "done" || now - ended < LEAVES_AFTER))) continue;
    const data = Object.fromEntries(Object.entries({ title: a.title, agent: a.id, auto: true, ...told(a) }).filter(([, v]) => v !== null));
    out.push({ id, kind: "task", data, show: true, title: a.title, project: projectOf(data) });
  }

  for (const task of written) {
    const its = agents.filter((a) => names(task, a)), working = its.some((a) => AT_WORK.has(a.state)), finished = isDone(task.data);
    const over = taken.get(task.id), own = task.placed && task.card?.queue === undefined; // out of the queue: its writer said where it stands
    const at = !task.card?.loose && (own ? task.card && { ...task.card, loose: true } : over?.loose && over) || undefined;
    const data = finished && !working && !isRead(task.data) ? spent(its) : {}, more = Object.keys(data).length ? { kind: "task", data } : {};
    if (isRead(task.data)) { if (task.card) out.push({ id: task.id, show: false }); }
    else if (at || (over && (!own || task.card)) || (!task.card && ((task.dropped === "self" && !finished) || (working && !boardUp)))) out.push({ id: task.id, ...more, show: at || !boardUp || task.card ? true : undefined, title: task.data.title, project: projectOf(task.data), at });
    else if (more.data) out.push({ id: task.id, ...more });
  }

  const gone = new Set([...out.filter((o) => o.remove || o.show === false), ...tasks.filter((t) => t.placed && t.card?.queue === undefined)].map((o) => o.id)), said = new Map(out.map((o) => [o.id, o.data]));
  const queue = [...tasks, ...out.filter((o) => o.kind && !tasks.some((t) => t.id === o.id)).map((o) => ({ id: o.id, data: {} }))].filter((t) => !gone.has(t.id));
  const all = queue.map((t) => ({ id: t.id, since: t.card?.since, data: { ...t.data, ...said.get(t.id) } }));
  out.push({ line: inOrder(all), projects: Object.fromEntries(all.map((t) => [t.id, projectOf(t.data)])) });
  return out;
}

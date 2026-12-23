/**
 * What Void remembers of the work: a `run` for each agent and for each session of the copilot. Every change of a run
 * stays in the world's log, so each is one point of a chart (`useHistory` in a face). Titles and figures only, never
 * what somebody said.
 *
 * A run begins with a point at its true start and, when it is over, has one at its true end, also when both are written
 * later: `as_of` says since when a point is true. A day after its end a run leaves the world; the log keeps it.
 *
 * And a `work` for each day: what Claude did in every project on this computer, also where no agent of Void's was (work.mjs).
 */
import os from "node:os";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { COPILOT, OTHER, createWork } from "./work.mjs";

const MINUTE = 60_000, DAY = 86_400_000;
const PAUSE = 5000; // no run is written more often, whatever seems to have changed
const PAST_AGAIN = 60 * MINUTE; // who ended while nobody looked

const runOf = (id) => `run-${id}`.slice(0, 64);
const namesOf = (task) => [task.data.agent].flat().map((n) => n?.id ?? n);
const doneAt = (task) => (task.data.state === "done" ? Date.parse(task.data.done_at) || task.updated_at_ms : Infinity);

/** The task it worked on: one still open before one that is done, and none that was done before it began. */
function taskOf(tasks, a) {
  return tasks
    .filter((t) => !t.data.auto && namesOf(t).some((n) => n === a.id || n === a.title) && doneAt(t) >= Date.parse(a.started_at))
    .sort((x, y) => doneAt(y) - doneAt(x) || y.updated_at_ms - x.updated_at_ms)[0];
}

const projectsOf = (things) => things.list("task").map((t) => t.data.project);
const drop = (data) => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

/** The project of the task it worked on, or of the folder it worked in. */
const projectOf = (a, task, old) => (a.who === "copilot" ? COPILOT : task?.data.project ?? (old?.project === OTHER ? undefined : old?.project));

export function dataOf(a, tasks, old, place = OTHER) {
  const task = a.who === "copilot" ? undefined : taskOf(tasks, a);
  const results = task?.data.results;
  return drop({
    title: a.title,
    who: a.who ?? "agent",
    type: a.type ?? undefined,
    task: task?.id ?? old?.task,
    project: projectOf(a, task, old) ?? place,
    state: a.state,
    started_at: a.started_at,
    ended_at: a.ended_at ?? undefined,
    active_ms: a.active_ms,
    cost_usd: a.tokens ? a.cost_usd : 0, // null: a price is not known
    numbers: a.numbers?.length ? Object.fromEntries(a.numbers.map(({ label, value }) => [label, value])) : undefined,
    verdicts: task?.data.verdicts?.map(({ happy, at }) => ({ happy, at })) ?? old?.verdicts,
    results: results?.length ? { ready: results.filter((r) => r.state !== "open").length, of: results.length } : old?.results,
  });
}

/** What changes at once; time and cost move all the while. */
const steady = ({ active_ms, cost_usd, as_of, ...rest }) => rest;

export function createKeep({ now = Date.now, work = () => null } = {}) {
  const over = new Map(); // run -> the end the log has of it
  const wroteAt = new Map();
  let session, readAt = -Infinity, reading = null;

  /** It ended before what the person wants remembered. */
  const forgotten = (things, end) => { const days = things.setting("history_days"); return days !== null && end < now() - days * DAY; };

  /** A run from before Void knew projects is read again once: its project comes to it, and its time without the waiting. */
  const whole = (data) => Boolean(data?.ended_at && data.project);

  async function write(things, a) {
    const id = runOf(a.id);
    if (now() - wroteAt.get(id) < PAUSE) return;
    const here = things.get(id);
    if (!here && forgotten(things, Date.parse(a.ended_at))) return;
    if (!here && a.ended_at && over.get(id) === a.ended_at) return;
    const old = here?.data ?? (await things.last(id));
    if (!here && whole(old) && old.ended_at === a.ended_at) return void over.set(id, a.ended_at);
    const put = async (data) => { const out = await things.put({ id, kind: "run", data }); if (!out.ok) throw new Error(`${id} was not kept: ${out.message}`); };
    const next = dataOf(a, things.list("task"), old, await work()?.place(a.folder, { names: projectsOf(things), more: things.setting("projects") }));
    if (!old) {
      const { title, who, type, task, project, started_at } = next;
      await put(drop({ title, who, type, task, project, state: "working", started_at, active_ms: 0, cost_usd: 0, as_of: Date.parse(started_at) }));
    } else if (isDeepStrictEqual(steady(old), steady(next))) {
      const moved = old.cost_usd !== next.cost_usd || old.active_ms !== next.active_ms;
      if (!moved || (here && now() - here.updated_at_ms < things.setting("run_every_minutes") * MINUTE)) return;
    }
    wroteAt.set(id, now());
    await put(next.ended_at && (next.ended_at !== old?.ended_at || !old.project) ? { ...next, as_of: Date.parse(next.ended_at) } : next);
  }
  let writing = Promise.resolve();
  /** One at a time: what is read from the past may be about an agent that is at work again. */
  const inTurn = (things, a) => { const done = writing.then(() => write(things, a)); writing = done.catch(() => {}); return done; };

  async function past(things, crew) {
    const known = async (agent, written) => {
      if (forgotten(things, written)) return true;
      const id = runOf(agent);
      const kept = things.get(id)?.data ?? (over.has(id) ? { ended_at: over.get(id), project: true } : await things.last(id)), end = whole(kept) && kept.ended_at;
      if (end) over.set(id, end);
      return Boolean(end) && written - Date.parse(end) < MINUTE;
    };
    for await (const a of crew.past(known)) await inTurn(things, a);
  }

  return async function keep({ things, crew, agents }) {
    if (!things.kind("run")) return;
    const own = await crew.copilot();
    for (const a of own ? [...agents, own] : agents) await inTurn(things, a);
    for (const { id, data } of things.list("run")) {
      if (now() - Date.parse(data.ended_at) > DAY && !agents.some((a) => runOf(a.id) === id)) await things.remove(id);
    }
    if (reading || (session === own?.id && now() - readAt < PAST_AGAIN)) return;
    session = own?.id;
    readAt = now();
    reading = past(things, crew).catch((err) => { readAt = now() - PAST_AGAIN + MINUTE; console.error(`[history] ${err.message}`); }).finally(() => { reading = null; });
    return { reading };
  };
}

/** A day of work is written while it goes on, and again when more is known of it; a day after it, it leaves the world. */
export function createDays({ work, now = Date.now }) {
  const wrote = new Map(), projects = new Map(); // day -> what the log has of it; run -> its project
  let readAt = -Infinity;
  const end = (day) => new Date(`${day}T23:59:59.999`).getTime();
  return async function keep({ things, crew }) {
    if (!work() || !things.kind("work") || now() - readAt < things.setting("run_every_minutes") * MINUTE) return;
    readAt = now();
    await work().read(crew.root);
    const projectOf = async (id) => {
      const here = things.get(runOf(id))?.data;
      if (here || !projects.has(id)) projects.set(id, (here ?? (await things.last(runOf(id))))?.project ?? null);
      return projects.get(id) === OTHER ? null : projects.get(id); // its folder may have a project by now
    };
    for (const data of await work().days({ names: projectsOf(things), more: things.setting("projects"), projectOf })) {
      const id = `work-${data.day}`, old = wrote.get(id) ?? (await things.last(id)), { as_of: _, ...before } = old ?? {};
      wrote.set(id, data);
      if (isDeepStrictEqual(before, data)) continue;
      const out = await things.put({ id, kind: "work", data: { ...data, as_of: Math.min(now(), end(data.day)) } });
      if (!out.ok) { wrote.delete(id); throw new Error(`${id} was not kept: ${out.message}`); }
    }
    for (const { id, data } of things.list("work")) if (now() - end(data.day) > DAY) await things.remove(id);
  };
}

const text = { type: "string" };
let work = null;
const keepRuns = createKeep({ work: () => work }), keepDays = createDays({ work: () => work });

export default {
  id: "history",
  name: "History",
  description: "Remembers the time, cost and numbers of every agent, and how much was done in each project.",
  connect({ stateDir }) { work = createWork({ file: path.join(stateDir, "work.json"), ledgers: path.join(os.homedir(), ".local/state/arca-git/repos") }); },
  kinds: {
    work: {
      label: "Work of a day",
      private: true,
      schema: {
        type: "object",
        required: ["day", "clock_ms", "projects"],
        properties: {
          day: text, as_of: { type: "integer" }, clock_ms: { type: "integer", description: "How long somebody was at work, whoever it was." },
          projects: { type: "array", items: { type: "object", required: ["name", "active_ms", "cost_usd", "runs", "slots"], properties: {
            name: text, tone: { type: "integer", description: "Its place among the colours, which it keeps. Missing for what is no project." }, active_ms: { type: "integer" }, cost_usd: { description: "At the API's list price; null when a price is not known." }, runs: { type: "integer", description: "Agents and sessions that began on this day." },
            slots: { type: "array", description: "Minutes of work in each half hour of the day." }, landed: { type: "integer", description: "Changes with a signed receipt. Missing when the project has no ledger." },
          } } },
        },
      },
    },
    run: {
      label: "Run",
      private: true,
      schema: {
        type: "object",
        required: ["title", "who", "state", "started_at"],
        properties: {
          title: text, who: { enum: ["agent", "copilot"] }, type: text, task: text, project: text, state: { enum: ["working", "quiet", "done", "failed"] },
          started_at: text, ended_at: text, as_of: { type: "integer", description: "In ms: since when this was true, when it was written later." }, active_ms: { type: "number" }, cost_usd: { description: "At the API's list price; null when a price is not known." },
          numbers: { type: "object" }, results: { type: "object", required: ["ready", "of"] },
          verdicts: { type: "array", description: "What the person said of it when it was finished, oldest first.", items: { type: "object", required: ["happy", "at"], properties: { happy: { type: "boolean" }, at: text } } },
        },
      },
    },
  },
  async keep(ctx) {
    const out = await keepRuns(ctx);
    await keepDays(ctx);
    return out;
  },
};
